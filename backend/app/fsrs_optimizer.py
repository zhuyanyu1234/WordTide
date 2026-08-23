"""FSRS 参数自动优化 — 用用户自己的 review_logs 训练个人调度权重。

阈值策略（防小样本过拟合 + 控制 CPU 开销）：
- 复习数 ≥ MIN_REVIEWS 才首次训练（FSRS 官方建议的下限）
- 之后每新增 RETRAIN_EVERY 条自动重训
- 游客（user_id=1）日志每日清零，永不训练
- torch 为同步 CPU 计算，一律经 run_in_executor 执行

依赖可选：未安装 fsrs[optimizer]（pandas/torch/tqdm）时所有入口安全降级。
"""

from __future__ import annotations

import asyncio
import logging
import math

from fsrs import Rating
from fsrs.review_log import ReviewLog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import GUEST_USER_ID
from app.models import FsrsParams, ReviewLog as DbReviewLog

log = logging.getLogger("wordtide.fsrs_optimizer")

MIN_REVIEWS = 400
RETRAIN_EVERY = 1000
PARAM_COUNT = 21  # FSRS-6 权重维度


def optimizer_available() -> bool:
    try:
        from fsrs.optimizer import Optimizer  # noqa: F401

        return True
    except ImportError:
        return False


async def count_reviews(session: AsyncSession, user_id: int) -> int:
    return (
        await session.scalar(
            select(func.count(DbReviewLog.id)).where(DbReviewLog.user_id == user_id)
        )
        or 0
    )


async def collect_logs(session: AsyncSession, user_id: int) -> list[ReviewLog]:
    """DB 复习日志 → py-fsrs ReviewLog（按卡片、时间排序）。"""
    rows = (
        await session.execute(
            select(
                DbReviewLog.card_id, DbReviewLog.rating, DbReviewLog.review_datetime
            )
            .where(DbReviewLog.user_id == user_id)
            .order_by(DbReviewLog.card_id, DbReviewLog.review_datetime)
        )
    ).all()
    return [
        ReviewLog(card_id=cid, rating=Rating(rating), review_datetime=dt, review_duration=None)
        for cid, rating, dt in rows
    ]


def _train_sync(logs: list[ReviewLog]) -> list[float]:
    from fsrs.optimizer import Optimizer

    optimizer = Optimizer(logs)
    return list(optimizer.compute_optimal_parameters(verbose=False))


def _sanity_clamp(params: list[float]) -> list[float] | None:
    """校验维度与数值，并夹回 py-fsrs 官方上下界；异常返回 None（保留默认参数）。"""
    from fsrs.scheduler import LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS

    if len(params) != PARAM_COUNT or not all(math.isfinite(p) for p in params):
        return None
    return [
        float(min(max(p, lo), hi))
        for p, lo, hi in zip(params, LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS)
    ]


async def train_user(session_factory, user_id: int) -> dict:
    """训练一个用户的个人权重并落库。返回 {"status": ok/skipped/failed, ...}。"""
    if user_id == GUEST_USER_ID:
        return {"status": "skipped", "reason": "guest data resets daily"}
    if not optimizer_available():
        return {"status": "skipped", "reason": "fsrs[optimizer] not installed"}

    async with session_factory() as session:
        n = await count_reviews(session, user_id)
        if n < MIN_REVIEWS:
            return {"status": "skipped", "review_count": n, "reason": f"reviews < {MIN_REVIEWS}"}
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
        await _record_failure(session_factory, user_id, n, "invalid parameters produced")
        return {"status": "failed", "review_count": n, "error": "invalid parameters produced"}

    from datetime import datetime, timezone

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
        row.updated_at = datetime.now(timezone.utc)
        await session.commit()

    # 训练完成 → 失效该用户的 Scheduler 缓存，下次请求加载新权重
    from app.fsrs_service import invalidate_scheduler

    invalidate_scheduler(user_id)
    log.info("FSRS 个人权重已更新 user=%s reviews=%s", user_id, n)
    return {"status": "ok", "review_count": n}


async def _record_failure(session_factory, user_id: int, n: int, error: str) -> None:
    """记录训练失败。已有可用权重时保留旧权重继续调度（status 不降级）。"""
    from datetime import datetime, timezone

    async with session_factory() as session:
        row = await session.get(FsrsParams, user_id)
        if row is None:
            row = FsrsParams(
                user_id=user_id, parameters=[0.0] * PARAM_COUNT, status="failed"
            )
            session.add(row)
        elif row.status == "ok" and row.parameters:
            row.message = f"上次重训失败，继续沿用旧权重：{error[:200]}"
        else:
            row.status = "failed"
            row.message = error[:300]
        row.review_count = n  # 顺带作为重试退避基准（下次 +RETRAIN_EVERY 再试）
        row.updated_at = datetime.now(timezone.utc)
        await session.commit()


async def users_due_for_training(session: AsyncSession) -> list[tuple[int, int]]:
    """[(user_id, review_count)]：达到训练/重训阈值的非游客用户。"""
    counts = (
        await session.execute(
            select(DbReviewLog.user_id, func.count())
            .where(DbReviewLog.user_id != GUEST_USER_ID)
            .group_by(DbReviewLog.user_id)
        )
    ).all()
    trained: dict[int, FsrsParams] = {
        row.user_id: row
        for row in (
            await session.execute(select(FsrsParams))
        ).scalars()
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
        else:  # 从未成功训练过：有新复习数据就重试（不空转）
            if n > prev.review_count:
                due.append((user_id, n))
    return due
