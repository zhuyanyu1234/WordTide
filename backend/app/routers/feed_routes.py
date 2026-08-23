"""GET /api/feed + POST /api/review 路由。"""

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_session
from app.feed import next_cards
from app.fsrs_service import get_scheduler, review_card, get_retrievability
from app.models import Card, ReviewLog, Word
from app.schemas import (
    FeedResponse,
    FeedCardOut,
    FSRSInfo,
    QueueInfo,
    ReviewRequest,
    ReviewResponse,
)
from app.security import Requester, get_requester
from app.user_context import get_or_create_settings, get_visible_book

router = APIRouter(prefix="/api", tags=["feed"])


async def _last_rating_by_card(
    session: AsyncSession, card_ids: list[int]
) -> dict[int, int]:
    """每张卡最近一次评分（DISTINCT ON card_id）。"""
    if not card_ids:
        return {}
    stmt = (
        select(ReviewLog.card_id, ReviewLog.rating)
        .distinct(ReviewLog.card_id)
        .where(ReviewLog.card_id.in_(card_ids))
        .order_by(ReviewLog.card_id, ReviewLog.review_datetime.desc())
    )
    rows = (await session.execute(stmt)).all()
    return {cid: rating for cid, rating in rows}


@router.get("/feed", response_model=FeedResponse)
async def get_feed(
    requester: Annotated[Requester, Depends(get_requester)],
    book_id: int = Query(..., alias="book_id"),
    exclude_ids: str = Query("", description="逗号分隔的 card_id 列表"),
    size: int = Query(10, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
):
    await get_visible_book(session, book_id, requester.user_id)
    uid = requester.user_id
    sched = await get_scheduler(session, uid)
    exclude = {int(x) for x in exclude_ids.split(",") if x.strip().isdigit()} if exclude_ids else set()
    cards, early_ids = await next_cards(
        session, book_id, limit=size, exclude_ids=exclude, user_id=uid, sched=sched
    )

    # 推送拼写：开启且该卡上次评 Again（困难词回流）→ 以拼写题形式出
    settings = await get_or_create_settings(session, uid)
    push_spell = settings.push_spell
    last_ratings = (
        await _last_rating_by_card(session, [c.id for c in cards if c.reps > 0])
        if push_spell
        else {}
    )

    # Count queue info
    now = func.now()
    due_count = await session.scalar(
        select(func.count()).select_from(Card)
        .join(Word, Card.word_id == Word.id)
        .where(
            Word.wordbook_id == book_id,
            Card.user_id == uid,
            Card.suspended.is_(False),
            Card.due <= now,
        )
    )
    new_count = await session.scalar(
        select(func.count()).select_from(Card)
        .join(Word, Card.word_id == Word.id)
        .where(
            Word.wordbook_id == book_id,
            Card.user_id == uid,
            Card.state == 0,
            Card.suspended.is_(False),
        )
    )
    # 懒建卡：尚无卡片的词也属于"新词"库存（按用户匹配）
    no_card_count = await session.scalar(
        select(func.count()).select_from(Word)
        .outerjoin(Card, (Card.word_id == Word.id) & (Card.user_id == uid))
        .where(Word.wordbook_id == book_id, Card.id.is_(None))
    )

    feed_cards: list[FeedCardOut] = []
    for c in cards:
        w = c.word
        retrievability = get_retrievability(c, sched=sched) if c.reps > 0 else 0.0
        feed_cards.append(FeedCardOut(
            card_id=c.id,
            word_id=w.id,
            headword=w.headword,
            phonetic=w.phonetic,
            definition_cn=w.definition_cn,
            senses=w.senses,
            example_en=w.example_en,
            example_cn=w.example_cn,
            variants=w.variants,
            is_new=(c.reps == 0),
            early_review=c.id in early_ids,
            spell=last_ratings.get(c.id) == 1,
            fsrs=FSRSInfo(
                difficulty=c.difficulty,
                stability=c.stability,
                reps=c.reps,
                lapses=c.lapses,
                retrievability=round(retrievability, 2),
                state=c.state,
            ),
        ))

    return FeedResponse(
        cards=feed_cards,
        queue_info=QueueInfo(
            due_remaining=due_count or 0,
            new_remaining=(new_count or 0) + (no_card_count or 0),
        ),
    )


@router.post("/review", response_model=ReviewResponse)
async def post_review(
    req: ReviewRequest,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    # Load card with word（只能评自己的卡）
    card = await session.scalar(
        select(Card)
        .where(Card.id == req.card_id, Card.user_id == requester.user_id)
        .options(selectinload(Card.word))
    )
    if not card:
        raise HTTPException(404, "Card not found")

    # FSRS review（用该用户的个人权重，未训练则默认参数）
    sched = await get_scheduler(session, requester.user_id)
    new_fields, log_fields = review_card(card, req.rating, sched=sched)

    # Write back card
    for k, v in new_fields.items():
        setattr(card, k, v)
    await session.flush()

    # Write review log
    review_log = ReviewLog(
        card_id=card.id,
        user_id=requester.user_id,
        rating=req.rating,
        mode=req.mode,
        duration_ms=req.duration_ms,
        **log_fields,
    )
    session.add(review_log)
    await session.commit()

    # 事件触发：FSRS 训练达标检查（异步，不阻塞响应）
    from app.fsrs_auto_train import on_review

    asyncio.create_task(on_review(requester.user_id))

    return ReviewResponse(
        card_id=card.id,
        next_due=new_fields["due"],
        state=new_fields["state"],
    )
