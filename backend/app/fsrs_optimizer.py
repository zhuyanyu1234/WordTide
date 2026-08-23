"""FSRS 两级参数自动优化 — 个人权重 → 全局混合权重 → 官方默认。

阈值策略（对齐 py-fsrs 优化器真实生效下限）：
- 优化器内部要求 ≥512 条「隔天」有效复习，低于即原样返回默认参数；
  750 条原始日志约折算 512+ 有效复习（首次训练下限）
- 个人：≥750 条首次训练，每 +300 条重训
- 全局（user_id=0 哨兵行，汇总所有非游客日志）：≥2000 条首次，每 +2000 重训，
  训练间隔 1 小时防抖（新用户即刻吃到全局回退权重）
- 训练后校验产出与默认参数的偏差，偏差≈0 → status=insufficient（如实降级，
  不把默认参数伪装成个人权重）
- 游客（user_id=1）日志每日清零，不参与两级训练
- torch 为同步 CPU 计算，一律经 run_in_executor 执行；进程内训练锁防并发重训

依赖可选：未安装 fsrs[optimizer]（pandas/torch/tqdm）时所有入口安全降级。
"""

from __future__ import annotations

import asyncio
import logging
import math

from fsrs import Rating
from fsrs.review_log import ReviewLog
from fsrs.scheduler import DEFAULT_PARAMETERS
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import GUEST_USER_ID
from app.models import FsrsParams, ReviewLog as DbReviewLog

log = logging.getLogger("wordtide.fsrs_optimizer")

GLOBAL_USER_ID = 0  # 全局混合权重的哨兵行（无真实用户使用 0）

MIN_REVIEWS = 750  # 个人首次训练（≈512 条隔天有效复习）
RETRAIN_EVERY = 300  # 个人重训增量
GLOBAL_MIN_REVIEWS = 2000  # 全局首次训练
GLOBAL_RETRAIN_EVERY = 2000  # 全局重训增量
GLOBAL_TRAIN_DEBOUNCE = 3600.0  # 全局训练最小间隔（秒）
RETRY_BACKOFF = 25  # failed/insufficient 后至少再攒 N 条新日志才重试（防空转）
PARAM_COUNT = 21  # FSRS-6 权重维度
_INSUFFICIENT_EPS = 1e-9  # 产出与默认参数偏差小于此值 → 判定优化器未真正训练

# 进程内训练锁：正在训练的 user_id（含 GLOBAL_USER_ID）
_training: set[int] = set()


def optimizer_available() -> bool:
    try:
        from fsrs.optimizer import Optimizer  # noqa: F401

        return True
    except ImportError:
        return False


async def count_reviews(session: AsyncSession, user_id: int) -> int:
    where = (
        DbReviewLog.user_id != GUEST_USER_ID
        if user_id == GLOBAL_USER_ID
        else DbReviewLog.user_id == user_id
    )
    return (
        await session.scalar(select(func.count(DbReviewLog.id)).where(where)) or 0
    )


async def collect_logs(session: AsyncSession, user_id: int) -> list[ReviewLog]:
    """复习日志 → py-fsrs ReviewLog（个人=单用户；全局=所有非游客混合，
    card_id 天然全局唯一，优化器按 card_id 分组不受影响）。"""
    where = (
        DbReviewLog.user_id != GUEST_USER_ID
        if user_id == GLOBAL_USER_ID
        else DbReviewLog.user_id == user_id
    )
    rows = (
        await session.execute(
            select(
                DbReviewLog.card_id,
                DbReviewLog.rating,
                DbReviewLog.review_datetime,
                DbReviewLog.duration_ms,
            )
            .where(where)
            .order_by(DbReviewLog.card_id, DbReviewLog.review_datetime)
        )
    ).all()
    return [
        ReviewLog(
            card_id=cid,
            rating=Rating(rating),
            review_datetime=dt,
            review_duration=int(dur) if dur is not None else None,
        )
        for cid, rating, dt, dur in rows
    ]


def _train_sync(logs: list[ReviewLog]) -> list[float]:
    from fsrs.optimizer import Optimizer

    optimizer = Optimizer(logs)
    return list(optimizer.compute_optimal_parameters(verbose=False))


def _recommended_retention_sync(logs: list[ReviewLog], params: list[float]) -> float | None:
    """compute_optimal_retention 要求全部日志带耗时且 ≥512 条，不满足返回 None。

    产出夹到产品允许区间 [0.80, 0.95]（原值可能低至 0.7，
    低于设置接口/滑杆下限，直接透出会让「应用建议」变成 422）。"""
    from fsrs.optimizer import Optimizer

    with_dur = [l for l in logs if l.review_duration is not None]
    if len(with_dur) < 512:
        return None
    try:
        raw = float(Optimizer(with_dur).compute_optimal_retention(params))
        clamped = min(max(raw, 0.80), 0.95)
        if clamped != raw:
            log.info("推荐记忆率 %s 超出滑杆范围，已夹到 %s", raw, clamped)
        return clamped
    except Exception:  # noqa: BLE001 — 推荐值是锦上添花，失败不阻塞训练
        log.exception("compute_optimal_retention 失败")
        return None


def _sanity_clamp(params: list[float]) -> list[float] | None:
    """校验维度与数值，并夹回 py-fsrs 官方上下界；异常返回 None（保留旧权重）。"""
    from fsrs.scheduler import LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS

    if len(params) != PARAM_COUNT or not all(math.isfinite(p) for p in params):
        return None
    return [
        float(min(max(p, lo), hi))
        for p, lo, hi in zip(params, LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS)
    ]


def _is_insufficient(params: list[float]) -> bool:
    """产出与默认参数完全一致 → 优化器因有效样本不足直接返回了默认值。"""
    return all(
        abs(p - d) < _INSUFFICIENT_EPS for p, d in zip(params, DEFAULT_PARAMETERS)
    )


async def _load_params_row(session: AsyncSession, user_id: int) -> FsrsParams | None:
    return await session.get(FsrsParams, user_id)


async def _record_failure(
    session_factory, user_id: int, n: int, error: str, insufficient: bool = False
) -> None:
    """记录训练失败/样本不足。已有可用权重时保留旧权重继续调度（status 不降级）。"""
    from datetime import datetime, timezone

    async with session_factory() as session:
        row = await session.get(FsrsParams, user_id)
        if row is None:
            row = FsrsParams(
                user_id=user_id,
                parameters=[0.0] * PARAM_COUNT,
                status="insufficient" if insufficient else "failed",
            )
            session.add(row)
        elif row.status == "ok" and row.parameters:
            kind = "样本不足" if insufficient else "失败"
            row.message = f"上次重训{kind}，继续沿用旧权重：{error[:180]}"
        else:
            row.status = "insufficient" if insufficient else "failed"
            row.message = error[:300]
        row.review_count = n  # 顺带作为重试退避基准
        row.updated_at = datetime.now(timezone.utc)
        await session.commit()


async def train_user(session_factory, user_id: int) -> dict:
    """训练一个用户的个人权重并落库（入口含并发锁）。"""
    if user_id in (GUEST_USER_ID, GLOBAL_USER_ID):
        return {"status": "skipped", "reason": "guest/global not allowed here"}
    return await _train(session_factory, user_id, MIN_REVIEWS)


async def train_global(session_factory, force: bool = False) -> dict:
    """训练全局混合权重（所有非游客日志）。受 1 小时防抖限制，force 可跳过。"""
    return await _train(
        session_factory, GLOBAL_USER_ID, GLOBAL_MIN_REVIEWS, debounce=not force
    )


async def _train(
    session_factory, user_id: int, min_reviews: int, debounce: bool = False
) -> dict:
    if not optimizer_available():
        return {"status": "skipped", "reason": "fsrs[optimizer] not installed"}
    if user_id in _training:
        return {"status": "skipped", "reason": "already training"}
    _training.add(user_id)
    try:
        from datetime import datetime, timezone

        async with session_factory() as session:
            n = await count_reviews(session, user_id)
            if n < min_reviews:
                return {"status": "skipped", "review_count": n, "reason": f"reviews < {min_reviews}"}
            if debounce:
                row = await _load_params_row(session, user_id)
                if row is not None:
                    since = (
                        datetime.now(timezone.utc) - row.updated_at
                    ).total_seconds()
                    if since < GLOBAL_TRAIN_DEBOUNCE:
                        return {
                            "status": "debounced",
                            "review_count": n,
                            "reason": f"last trained {since:.0f}s ago (<{GLOBAL_TRAIN_DEBOUNCE:.0f}s)",
                        }
            logs = await collect_logs(session, user_id)

        loop = asyncio.get_running_loop()
        try:
            raw = await loop.run_in_executor(None, _train_sync, logs)
        except Exception as e:  # noqa: BLE001 — 训练失败不影响学习主流程
            log.exception("FSRS 训练失败 user=%s", user_id)
            await _record_failure(session_factory, user_id, n, str(e))
            return {"status": "failed", "review_count": n, "error": str(e)[:200]}

        params = _sanity_clamp(raw)
        if params is None:
            await _record_failure(
                session_factory, user_id, n, "invalid parameters produced"
            )
            return {"status": "failed", "review_count": n, "error": "invalid parameters produced"}
        if _is_insufficient(params):
            # 优化器有效样本不足，原样返回了默认参数：如实降级，不冒充个人权重
            await _record_failure(
                session_factory,
                user_id,
                n,
                "有效复习 <512 条，优化器返回默认参数",
                insufficient=True,
            )
            return {"status": "insufficient", "review_count": n}

        loop = asyncio.get_running_loop()
        recommended = await loop.run_in_executor(
            None, _recommended_retention_sync, logs, params
        )

        async with session_factory() as session:
            row = await session.get(FsrsParams, user_id)
            if row is None:
                row = FsrsParams(user_id=user_id, parameters=params)
                session.add(row)
            row.parameters = params
            row.review_count = n
            row.train_loss = None  # compute_optimal_parameters 不回传 loss
            row.status = "ok"
            row.message = None
            row.recommended_retention = recommended
            row.updated_at = datetime.now(timezone.utc)
            await session.commit()

        # 训练完成 → 失效该用户的 Scheduler 缓存，下次请求加载新权重
        from app.fsrs_service import invalidate_all_schedulers, invalidate_scheduler

        invalidate_scheduler(user_id)
        if user_id == GLOBAL_USER_ID:
            invalidate_all_schedulers()  # 全局权重是所有无个人权重用户的回退
            log.info("FSRS 全局权重已更新 reviews=%s recommended=%s", n, recommended)
        else:
            log.info(
                "FSRS 个人权重已更新 user=%s reviews=%s recommended=%s",
                user_id, n, recommended,
            )
        return {"status": "ok", "review_count": n, "recommended_retention": recommended}
    finally:
        _training.discard(user_id)


async def user_due_for_training(session: AsyncSession, user_id: int) -> bool:
    """单个用户是否达到训练/重训阈值（游客/全局哨兵走专用入口）。"""
    if user_id in (GUEST_USER_ID, GLOBAL_USER_ID):
        return False
    n = await count_reviews(session, user_id)
    prev = await _load_params_row(session, user_id)
    if prev is None:
        return n >= MIN_REVIEWS
    if prev.status == "ok":
        return n - prev.review_count >= RETRAIN_EVERY
    return n - prev.review_count >= RETRY_BACKOFF  # failed/insufficient 退避重试


async def global_due_for_training(session: AsyncSession) -> bool:
    """全局混合层是否达到训练/重训阈值（含防抖）。"""
    from datetime import datetime, timezone

    row = await _load_params_row(session, GLOBAL_USER_ID)
    if row is not None:
        since = (datetime.now(timezone.utc) - row.updated_at).total_seconds()
        if since < GLOBAL_TRAIN_DEBOUNCE:
            return False
        if row.status == "ok":
            n = await count_reviews(session, GLOBAL_USER_ID)
            return n - row.review_count >= GLOBAL_RETRAIN_EVERY
    n = await count_reviews(session, GLOBAL_USER_ID)
    if row is None:
        return n >= GLOBAL_MIN_REVIEWS
    return n - row.review_count >= RETRY_BACKOFF


async def users_due_for_training(session: AsyncSession) -> list[tuple[int, int]]:
    """[(user_id, review_count)]：达到训练/重训阈值的非游客用户（6h 兜底循环用）。"""
    counts = (
        await session.execute(
            select(DbReviewLog.user_id, func.count())
            .where(
                DbReviewLog.user_id != GUEST_USER_ID,
                DbReviewLog.user_id != GLOBAL_USER_ID,
            )
            .group_by(DbReviewLog.user_id)
        )
    ).all()
    trained: dict[int, FsrsParams] = {
        row.user_id: row
        for row in (await session.execute(select(FsrsParams))).scalars()
    }

    due = []
    for user_id, n in counts:
        n = int(n)
        prev = trained.get(user_id)
        if prev is None:
            if n >= MIN_REVIEWS:
                due.append((user_id, n))
        elif prev.status == "ok":
            if n - prev.review_count >= RETRAIN_EVERY:
                due.append((user_id, n))
        else:
            if n - prev.review_count >= RETRY_BACKOFF:
                due.append((user_id, n))
    return due
