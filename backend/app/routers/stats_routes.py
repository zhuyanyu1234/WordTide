"""学习统计路由 — 主页数据面板（F-STATS/F-REMIND）+ 侧边栏「历史 / 我」数据源。

多用户：所有统计按当前请求者（登录用户/游客）的 user_id 核算；
当前词书从 settings.current_book_id 读取（共享词书下按用户隔离）。
"""

from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import Date, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import Card, ReviewLog, Sentence, Word, Wordbook
from app.security import Requester, get_requester
from app.user_context import get_or_create_settings

router = APIRouter(prefix="/api/stats", tags=["stats"])

RECENT_LIMIT = 20
STREAK_LOOKBACK_DAYS = 366


class StatsOut(BaseModel):
    total_reviews: int
    successful_reviews: int
    today_reviews: int
    sentence_count: int
    perfect_sentences: int


class RecentItem(BaseModel):
    headword: str
    rating: int
    created_at: datetime
    has_sentence: bool


class RecentOut(BaseModel):
    items: list[RecentItem]


@router.get("", response_model=StatsOut)
async def get_stats(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    uid = requester.user_id
    total = (
        await session.scalar(
            select(func.count(ReviewLog.id)).where(ReviewLog.user_id == uid)
        )
        or 0
    )
    successful = (
        await session.scalar(
            select(func.count(ReviewLog.id)).where(
                ReviewLog.user_id == uid, ReviewLog.rating >= 2
            )
        )
        or 0
    )
    now_local = datetime.now().astimezone()
    today_start = datetime.combine(
        now_local.date(), time.min, tzinfo=now_local.tzinfo
    )
    today = (
        await session.scalar(
            select(func.count(ReviewLog.id)).where(
                ReviewLog.user_id == uid,
                ReviewLog.review_datetime >= today_start,
            )
        )
        or 0
    )
    sentence_count = (
        await session.scalar(
            select(func.count(Sentence.id)).where(Sentence.user_id == uid)
        )
        or 0
    )
    perfect = (
        await session.scalar(
            select(func.count(Sentence.id)).where(
                Sentence.user_id == uid, Sentence.grade == 2
            )
        )
        or 0
    )
    return StatsOut(
        total_reviews=total,
        successful_reviews=successful,
        today_reviews=today,
        sentence_count=sentence_count,
        perfect_sentences=perfect,
    )


class TodayStatsOut(BaseModel):
    """F-STATS 四宫格 + F-REMIND 任务条数据源。

    今日边界按服务器本地时区（Asia/Shanghai）核算，避免 UTC 跨日导致
    晚上 8 点后"今日"清零的问题；review_datetime 为 timestamptz，比较安全。
    """

    book_id: int | None
    book_name: str | None
    today_new: int  # 今日新学（首次见到该卡）
    today_reviews: int  # 今日复习（非首次评分）
    due_now: int  # 当前待复习：已学过且到期的卡（红点数据源）
    streak_days: int  # 连续打卡天数（当日有任意 1 次评分即算打卡）
    total_words: int  # 当前词书总词数
    learned_words: int  # 已进入学习周期的词（reps > 0）


async def _distinct_local_dates(
    session: AsyncSession, since: datetime, tz_offset: timedelta, user_id: int
) -> set[date]:
    """有评分记录的本地日期集合（tz_offset 由本地时区推出，asyncpg 以 interval 绑参）。"""
    local_date = cast(ReviewLog.review_datetime + tz_offset, Date)
    rows = (
        await session.execute(
            select(local_date.distinct()).where(
                ReviewLog.user_id == user_id,
                ReviewLog.review_datetime >= since,
            )
        )
    ).scalars().all()
    return set(rows)


@router.get("/today", response_model=TodayStatsOut)
async def get_today_stats(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    uid = requester.user_id
    now_local = datetime.now().astimezone()
    tz_offset = now_local.utcoffset() or timedelta(0)
    today_start = datetime.combine(
        now_local.date(), time.min, tzinfo=now_local.tzinfo
    )

    # 今日评分总数与新学数（新学 = 该卡的首条日志落在本日）
    today_total = (
        await session.scalar(
            select(func.count()).select_from(ReviewLog).where(
                ReviewLog.user_id == uid,
                ReviewLog.review_datetime >= today_start,
            )
        )
        or 0
    )
    first_log = (
        select(
            ReviewLog.card_id.label("card_id"),
            func.min(ReviewLog.review_datetime).label("first_at"),
        )
        .where(ReviewLog.user_id == uid)
        .group_by(ReviewLog.card_id)
        .subquery()
    )
    today_new = (
        await session.scalar(
            select(func.count()).select_from(first_log).where(
                first_log.c.first_at >= today_start
            )
        )
        or 0
    )

    # 连续打卡：今天没学不打断连击，从昨天起算
    since = today_start - timedelta(days=STREAK_LOOKBACK_DAYS)
    dates = await _distinct_local_dates(session, since, tz_offset, uid)
    streak = 0
    cursor = now_local.date()
    if cursor not in dates:
        cursor -= timedelta(days=1)
    while cursor in dates:
        streak += 1
        cursor -= timedelta(days=1)

    # 当前词书：待复习（红点）与进度
    settings = await get_or_create_settings(session, uid)
    book = (
        await session.get(Wordbook, settings.current_book_id)
        if settings.current_book_id
        else None
    )
    due_now = 0
    total_words = 0
    learned_words = 0
    if book:
        now_utc = datetime.now(timezone.utc)
        due_now = (
            await session.scalar(
                select(func.count()).select_from(Card)
                .join(Word, Card.word_id == Word.id)
                .where(
                    Word.wordbook_id == book.id,
                    Card.user_id == uid,
                    Card.suspended.is_(False),
                    Card.due <= now_utc,
                    Card.reps > 0,
                )
            )
            or 0
        )
        total_words = (
            await session.scalar(
                select(func.count()).select_from(Word).where(
                    Word.wordbook_id == book.id
                )
            )
            or 0
        )
        learned_words = (
            await session.scalar(
                select(func.count()).select_from(Card)
                .join(Word, Card.word_id == Word.id)
                .where(
                    Word.wordbook_id == book.id,
                    Card.user_id == uid,
                    Card.reps > 0,
                )
            )
            or 0
        )

    return TodayStatsOut(
        book_id=book.id if book else None,
        book_name=book.name if book else None,
        today_new=today_new,
        today_reviews=max(today_total - today_new, 0),
        due_now=due_now,
        streak_days=streak,
        total_words=total_words,
        learned_words=learned_words,
    )


@router.get("/recent", response_model=RecentOut)
async def get_recent(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    uid = requester.user_id
    # 每张卡（=每词，cards 按 (user_id, word_id) 唯一）取最新一条日志，
    # 再按日志时间倒序取前 20——即"最近学过的词"。DISTINCT ON + ORDER BY Word.id
    # 会退化成"Word.id 最小的 20 个词"，选样就是错的，重排救不回来。
    latest_per_card = (
        select(
            ReviewLog.card_id.label("card_id"),
            func.max(ReviewLog.review_datetime).label("last_at"),
        )
        .where(ReviewLog.user_id == uid)
        .group_by(ReviewLog.card_id)
        .subquery()
    )
    rows = (
        await session.execute(
            select(ReviewLog.rating, ReviewLog.review_datetime, Word.headword, Word.id)
            .join(
                latest_per_card,
                (ReviewLog.card_id == latest_per_card.c.card_id)
                & (ReviewLog.review_datetime == latest_per_card.c.last_at),
            )
            .join(Card, ReviewLog.card_id == Card.id)
            .join(Word, Card.word_id == Word.id)
            .where(ReviewLog.user_id == uid)
            .order_by(ReviewLog.review_datetime.desc())
            .limit(RECENT_LIMIT)
        )
    ).all()

    word_ids = [r[3] for r in rows]
    sentenced: set[int] = set()
    if word_ids:
        sids = (
            await session.execute(
                select(Sentence.word_id).where(
                    Sentence.user_id == uid,
                    Sentence.word_id.in_(word_ids),
                )
            )
        ).scalars().all()
        sentenced = set(sids)

    # SQL 已按最近学习时间倒序返回，直接组装
    items = [
        RecentItem(
            headword=r[2],
            rating=r[0],
            created_at=r[1],
            has_sentence=r[3] in sentenced,
        )
        for r in rows
    ]
    return RecentOut(items=items)
