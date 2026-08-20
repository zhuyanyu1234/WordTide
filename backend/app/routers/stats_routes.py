"""学习统计路由 — 侧边栏「历史 / 我」数据源（一期单用户）。"""

from datetime import datetime, time, timezone

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import Card, ReviewLog, Sentence, Word

router = APIRouter(prefix="/api/stats", tags=["stats"])

RECENT_LIMIT = 20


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
async def get_stats(session: AsyncSession = Depends(get_session)):
    total = await session.scalar(select(func.count(ReviewLog.id))) or 0
    successful = (
        await session.scalar(
            select(func.count(ReviewLog.id)).where(ReviewLog.rating >= 2)
        )
        or 0
    )
    today_start = datetime.combine(
        datetime.now(timezone.utc).date(), time.min, tzinfo=timezone.utc
    )
    today = (
        await session.scalar(
            select(func.count(ReviewLog.id)).where(
                ReviewLog.review_datetime >= today_start
            )
        )
        or 0
    )
    sentence_count = await session.scalar(select(func.count(Sentence.id))) or 0
    perfect = (
        await session.scalar(
            select(func.count(Sentence.id)).where(Sentence.grade == 2)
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


@router.get("/recent", response_model=RecentOut)
async def get_recent(session: AsyncSession = Depends(get_session)):
    rows = (
        await session.execute(
            select(ReviewLog.rating, ReviewLog.review_datetime, Word.headword, Word.id)
            .join(Card, ReviewLog.card_id == Card.id)
            .join(Word, Card.word_id == Word.id)
            .distinct(Word.id)
            .order_by(Word.id, ReviewLog.review_datetime.desc())
            .limit(RECENT_LIMIT)
        )
    ).all()

    word_ids = [r[3] for r in rows]
    sentenced: set[int] = set()
    if word_ids:
        sids = (
            await session.execute(
                select(Sentence.word_id).where(Sentence.word_id.in_(word_ids))
            )
        ).scalars().all()
        sentenced = set(sids)

    # DISTINCT ON 保证词唯一，但排序按 Word.id 而非时间；按最近学习时间重排
    items = [
        RecentItem(
            headword=r[2],
            rating=r[0],
            created_at=r[1],
            has_sentence=r[3] in sentenced,
        )
        for r in rows
    ]
    items.sort(key=lambda i: i.created_at, reverse=True)
    return RecentOut(items=items)
