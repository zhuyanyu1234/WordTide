"""GET /api/spell/session + POST /api/spell/check 路由 — 拼写测试。

session：已学词（reps>0 或存在 review_logs）优先出题，不足补新词。
check：后端判分（trim + 忽略大小写 + ECDICT exchange 变体容错）；
writeback=true 时写回 FSRS（对=Good / 错=Again，mode=1），否则纯判分绝不写库。
多用户：已学判定与写回都按当前用户的 cards/review_logs 核算。
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_session
from app.fsrs_service import get_scheduler, review_card
from app.models import Card, Ecdict, ReviewLog, Word
from app.schemas import (
    SpellCheckRequest,
    SpellCheckResponse,
    SpellSessionItem,
    SpellSessionResponse,
)
from app.security import Requester, get_requester
from app.user_context import get_visible_book

router = APIRouter(prefix="/api/spell", tags=["spell"])


def _parse_exchange(exchange: str | None) -> list[str]:
    """解析 ECDICT exchange 字段（"p:went/i:going/..."）→ 变体词列表。"""
    if not exchange:
        return []
    variants: list[str] = []
    for part in exchange.split("/"):
        part = part.strip()
        if ":" in part:
            v = part.split(":", 1)[1].strip()
            if v:
                variants.append(v)
    return variants


def _learned_ids_subq(book_id: int, user_id: int):
    """已学词子查询：有卡且 reps>0，或存在 review_logs（都按用户）。"""
    return (
        select(Word.id)
        .where(
            Word.wordbook_id == book_id,
            or_(
                exists(
                    select(Card.id).where(
                        Card.word_id == Word.id,
                        Card.user_id == user_id,
                        Card.reps > 0,
                    )
                ),
                exists(
                    select(ReviewLog.id)
                    .join(Card, ReviewLog.card_id == Card.id)
                    .where(
                        Card.word_id == Word.id,
                        Card.user_id == user_id,
                        ReviewLog.user_id == user_id,
                    )
                ),
            ),
        )
    )


@router.get("/session", response_model=SpellSessionResponse)
async def spell_session(
    requester: Annotated[Requester, Depends(get_requester)],
    book_id: int = Query(...),
    limit: int = Query(10, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
):
    """出题批次：已学词优先，不足补新词；均按 Word.position 升序。"""
    await get_visible_book(session, book_id, requester.user_id)
    uid = requester.user_id

    learned = (
        select(Word)
        .where(Word.id.in_(_learned_ids_subq(book_id, uid)))
        .order_by(Word.position)
        .limit(limit)
    )
    learned_rows = (await session.execute(learned)).scalars().all()

    items = list(learned_rows)
    if len(items) < limit:
        new_words = (
            select(Word)
            .where(
                Word.wordbook_id == book_id,
                Word.id.notin_(_learned_ids_subq(book_id, uid)),
            )
            .order_by(Word.position)
            .limit(limit - len(items))
        )
        items.extend((await session.execute(new_words)).scalars().all())

    card_map: dict[int, int] = {}
    if items:
        cards = await session.execute(
            select(Card).where(
                Card.user_id == uid,
                Card.word_id.in_([w.id for w in items]),
            )
        )
        card_map = {c.word_id: c.id for c in cards.scalars().all()}

    return SpellSessionResponse(
        items=[
            SpellSessionItem(
                word_id=w.id,
                card_id=card_map.get(w.id),
                headword=w.headword,
                phonetic=w.phonetic,
                definition_cn=w.definition_cn,
                senses=w.senses,
                example_en=w.example_en,
                example_cn=w.example_cn,
                variants=w.variants,
            )
            for w in items
        ],
        total=len(items),
    )


@router.post("/check", response_model=SpellCheckResponse)
async def spell_check(
    req: SpellCheckRequest,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    """判分：答案接受集合 = [headword, 各变体]；writeback=true 时写回 FSRS。"""
    word = await session.get(Word, req.word_id)
    if word is None:
        raise HTTPException(status_code=404, detail="单词不存在")
    # word_id 来自客户端，必须校验所属词书对当前用户可见，防跨用户枚举词条
    await get_visible_book(session, word.wordbook_id, requester.user_id)

    accepted = [word.headword]
    if word.variants:
        accepted.extend(v for v in word.variants.values() if v)
    else:
        entry = await session.get(Ecdict, word.headword)
        if entry is not None:
            accepted.extend(_parse_exchange(entry.exchange))

    seen: set[str] = set()
    unique_accepted: list[str] = []
    for a in accepted:
        key = a.strip().lower()
        if key and key not in seen:
            seen.add(key)
            unique_accepted.append(a)

    correct = req.answer.strip().lower() in seen

    if req.writeback:
        card = await session.scalar(
            select(Card)
            .where(Card.word_id == req.word_id, Card.user_id == requester.user_id)
            .options(selectinload(Card.word))
        )
        if card is not None:
            rating = 3 if correct else 1
            sched = await get_scheduler(session, requester.user_id)
            new_fields, log_fields = review_card(card, rating, sched=sched)
            for k, v in new_fields.items():
                setattr(card, k, v)
            await session.flush()
            review_log = ReviewLog(
                card_id=card.id,
                user_id=requester.user_id,
                rating=rating,
                mode=2,  # 2=拼写（与 ReviewRequest.mode 语义一致）
                **log_fields,
            )
            session.add(review_log)
            await session.commit()

    return SpellCheckResponse(
        correct=correct,
        expected=word.headword,
        accepted=unique_accepted,
    )