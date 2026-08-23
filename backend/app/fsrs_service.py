"""py-fsrs 6.x 封装 — FSRS 调度核心。

多用户：每个用户可有独立优化权重（fsrs_params 表，由后台任务自动训练）。
get_scheduler 按用户加载并缓存；无权重用户回落到默认参数。
"""
from typing import TypedDict

from fsrs import Scheduler, Card as FsrsCard, Rating, State
from sqlalchemy.ext.asyncio import AsyncSession
from datetime import datetime, timezone

from app.models import Card as DbCard, FsrsParams

scheduler = Scheduler()  # 默认参数（未训练用户共用）

# 每用户 Scheduler 进程内缓存；训练完成后由 invalidate_scheduler 失效
_schedulers: dict[int, Scheduler] = {}


def invalidate_scheduler(user_id: int) -> None:
    _schedulers.pop(user_id, None)


async def get_scheduler(session: AsyncSession, user_id: int) -> Scheduler:
    cached = _schedulers.get(user_id)
    if cached is not None:
        return cached
    row = await session.get(FsrsParams, user_id)
    if row is not None and row.status == "ok" and row.parameters:
        try:
            sched = Scheduler(parameters=row.parameters)
        except Exception:
            sched = scheduler
    else:
        sched = scheduler
    _schedulers[user_id] = sched
    return sched


class CardFields(TypedDict):
    state: int
    step: int | None
    due: datetime
    stability: float | None
    difficulty: float | None
    elapsed_days: int
    scheduled_days: int
    reps: int
    lapses: int
    last_review: datetime


class LogFields(TypedDict):
    review_datetime: datetime
    elapsed_days: int
    scheduled_datetime: datetime


def db_card_to_fsrs(db_card: DbCard) -> FsrsCard:
    """DB Card → py-fsrs Card（FSRS-6 字段映射）。

    新卡以 State.Learning + step=0 + stability/difficulty=None（未初始化）表示；
    DB 中 0.0 即"未初始化"。step 已入库（f0a1b2c3d4e5 迁移起），
    存量旧行 step=NULL 视为 0，复习一次后写入真实值。
    """
    if db_card.reps == 0:
        # 新卡：让 fsrs 计算初始 stability/difficulty
        return FsrsCard(
            state=State.Learning,
            step=0,
            due=db_card.due,
            stability=None,
            difficulty=None,
            last_review=db_card.last_review,
        )
    state = State(db_card.state)
    return FsrsCard(
        state=state,
        step=(db_card.step if db_card.step is not None else 0)
        if state in (State.Learning, State.Relearning)
        else None,
        due=db_card.due,
        stability=db_card.stability,
        difficulty=db_card.difficulty,
        last_review=db_card.last_review,
    )


def review_card(
    db_card: DbCard, rating: int, now: datetime | None = None, sched: Scheduler | None = None
) -> tuple[CardFields, LogFields]:
    """执行一次复习，返回 (new_card_fields_dict, review_log_dict)"""
    sched = sched or scheduler
    now = now or datetime.now(timezone.utc)
    fsrs_card = db_card_to_fsrs(db_card)
    new_fsrs_card, _review_log = sched.review_card(fsrs_card, Rating(rating), now)
    elapsed = (now - db_card.last_review).days if db_card.last_review else 0
    # Return dicts for writing back to DB
    # 注意：state/rating 为 IntEnum，asyncpg 严格类型检查，需 int() 转换
    return {
        "state": int(new_fsrs_card.state),
        "step": new_fsrs_card.step,
        "due": new_fsrs_card.due,
        "stability": new_fsrs_card.stability,
        "difficulty": new_fsrs_card.difficulty,
        "elapsed_days": elapsed,
        "scheduled_days": (new_fsrs_card.due - now).days,
        "reps": db_card.reps + 1,
        # fsrs 6.x 无 state 0：lapse = Review 卡被评 Again（进入 Relearning）
        "lapses": db_card.lapses
        + (1 if rating == Rating.Again and db_card.state == State.Review else 0),
        "last_review": now,
    }, {
        # rating 由路由显式传入 ReviewLog（避免与 **log_fields 重复）
        "review_datetime": now,
        "elapsed_days": elapsed,
        "scheduled_datetime": new_fsrs_card.due,
    }


def get_retrievability(
    db_card: DbCard, now: datetime | None = None, sched: Scheduler | None = None
) -> float:
    """计算卡片当前的记忆保持率 (0.0 ~ 1.0)。

    防御：reps>0 但 stability 未初始化（0）的异常卡直接返回 0，
    避免 py-fsrs 内部除零把整个 feed 打挂。"""
    if db_card.reps > 0 and (db_card.stability or 0) <= 0:
        return 0.0
    sched = sched or scheduler
    now = now or datetime.now(timezone.utc)
    fsrs_card = db_card_to_fsrs(db_card)
    return sched.get_card_retrievability(fsrs_card, now)