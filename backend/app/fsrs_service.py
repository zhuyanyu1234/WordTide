"""py-fsrs 6.x 封装 — FSRS 调度核心。"""
from typing import TypedDict
from fsrs import Scheduler, Card as FsrsCard, Rating, State
from datetime import datetime, timezone
from app.models import Card as DbCard

scheduler = Scheduler()


class CardFields(TypedDict):
    state: int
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

    py-fsrs 6.x 没有 New=0 状态：新卡以 State.Learning + step=0 +
    stability/difficulty=None（未初始化）表示；DB 中 0.0 即"未初始化"。
    DB 不存 step，Learning/Relearning 卡回退到 step=0（重新走学习步骤）。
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
        step=0 if state in (State.Learning, State.Relearning) else None,
        due=db_card.due,
        stability=db_card.stability,
        difficulty=db_card.difficulty,
        last_review=db_card.last_review,
    )


def review_card(
    db_card: DbCard, rating: int, now: datetime | None = None
) -> tuple[CardFields, LogFields]:
    """执行一次复习，返回 (new_card_fields_dict, review_log_dict)"""
    now = now or datetime.now(timezone.utc)
    fsrs_card = db_card_to_fsrs(db_card)
    new_fsrs_card, _review_log = scheduler.review_card(fsrs_card, Rating(rating), now)
    elapsed = (now - db_card.last_review).days if db_card.last_review else 0
    # Return dicts for writing back to DB
    # 注意：state/rating 为 IntEnum，asyncpg 严格类型检查，需 int() 转换
    return {
        "state": int(new_fsrs_card.state),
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


def get_retrievability(db_card: DbCard, now: datetime | None = None) -> float:
    """计算卡片当前的记忆保持率 (0.0 ~ 1.0)"""
    now = now or datetime.now(timezone.utc)
    fsrs_card = db_card_to_fsrs(db_card)
    return scheduler.get_card_retrievability(fsrs_card, now)