"""混排出队算法 — 技术设计文档 §6。

三层无缝降级：
   ① 到期复习卡（reps>0 且 due<=now）按 due 升序，永远最高优先；新词(reps=0)一律走②
  ② 新词（state=0 且 due<=now）按 position 序，补不足
  ③ 懒建卡（无卡词）建卡 due=now+冷却，补不足
  ④ 全刷完（新词也空）→ 按记忆率最低（retrievability 升序）返回未来卡
学习流永不中断，无完成页无弹窗。

多用户：所有卡查询按 user_id 过滤；懒建卡归属当前用户。
（words 共享、cards 私有——多用户下同一词每人有自己的卡）
"""
from datetime import datetime, timedelta, timezone

from fsrs import Scheduler
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.fsrs_service import get_retrievability
from app.models import Card, Word

# 懒建新卡冷却：建卡后 1 分钟内不算到期，保证"推新词直到有卡自然过期"
NEW_CARD_COOLDOWN = timedelta(minutes=1)


async def next_cards(
    session: AsyncSession,
    wordbook_id: int,
    limit: int = 10,
    exclude_ids: set[int] | None = None,
    user_id: int = 1,
    sched: Scheduler | None = None,
) -> tuple[list[Card], set[int]]:
    """三层无缝降级出队，永不返回空批（词书有词时）。

    返回 (cards, early_ids)，early_ids 为第④层兜底返回的未来卡 id 集合。
    """
    exclude_ids = exclude_ids or set()
    now = datetime.now(timezone.utc)

    # ① 到期复习卡：reps>0 且 due<=now，按 due 升序（新词 reps=0 走②，避免冷却新词逆序挤掉复习卡）
    q = (
        select(Card)
        .join(Word, Card.word_id == Word.id)
        .where(
            Word.wordbook_id == wordbook_id,
            Card.user_id == user_id,
            Card.suspended.is_(False),
            Card.reps > 0,
            Card.due <= now,
        )
        .options(selectinload(Card.word))  # eager load Word
        .order_by(Card.due.asc())
        .limit(limit)
    )
    if exclude_ids:
        q = q.where(Card.id.notin_(exclude_ids))
    due_cards = (await session.scalars(q)).all()

    # ② 不足则补新词：state=0 且 due<=now（冷却中的新词卡不会被提前拉走）
    remaining = limit - len(due_cards)
    new_cards = []
    if remaining > 0:
        q2 = (
            select(Card)
            .join(Word, Card.word_id == Word.id)
            .where(
                Word.wordbook_id == wordbook_id,
                Card.user_id == user_id,
                Card.state == 0,
                Card.suspended.is_(False),
                Card.due <= now,
            )
            .options(selectinload(Card.word))
            .order_by(Word.position.asc())
            .limit(remaining)
        )
        if exclude_ids:
            q2 = q2.where(Card.id.notin_(exclude_ids))
        new_cards = list((await session.scalars(q2)).all())

    cards = list(due_cards) + new_cards

    # ③ 仍不足则懒建卡：种子/异常导入可能只有 Word 没有 Card，
    #      按词序为无卡词创建新卡（state=0），due=now+冷却，保证任何词书都能无限推送
    #      （outerjoin 必须按当前用户匹配，否则别人的卡会让懒建卡漏词）
    remaining = limit - len(cards)
    if remaining > 0:
        wordless_query = (
            select(Word)
            .outerjoin(Card, and_(Card.word_id == Word.id, Card.user_id == user_id))
            .where(
                Word.wordbook_id == wordbook_id,
                Card.id.is_(None),
            )
            .order_by(Word.position.asc())
            .limit(remaining)
        )
        words = list((await session.scalars(wordless_query)).all())
        if words:
            cooldown_due = now + NEW_CARD_COOLDOWN
            created = []
            for w in words:
                card = Card(word_id=w.id, user_id=user_id, due=cooldown_due)
                session.add(card)
                created.append(card)
            await session.commit()  # 拿 id
            for card in created:
                await session.refresh(card)
            # 重新带出 word 关系
            reloaded = (
                await session.scalars(
                    select(Card)
                    .where(Card.id.in_([c.id for c in created]))
                    .options(selectinload(Card.word))
                )
            ).all()
            cards.extend(reloaded)

    # ④ 词书刷尽兜底：返回记忆率最低的未来卡（retrievability 升序）
    early_ids: set[int] = set()
    if len(cards) < limit:
        need = limit - len(cards)
        current_ids = {c.id for c in cards} | exclude_ids
        q3 = (
            select(Card)
            .join(Word, Card.word_id == Word.id)
            .where(
                Word.wordbook_id == wordbook_id,
                Card.user_id == user_id,
                Card.suspended.is_(False),
                Card.due > now,
                Card.reps > 0,
            )
            .options(selectinload(Card.word))
        )
        if current_ids:
            q3 = q3.where(Card.id.notin_(current_ids))
        future_cards = list((await session.scalars(q3)).all())
        future_cards.sort(key=lambda c: get_retrievability(c, now, sched))
        picked = future_cards[:need]
        early_ids = {c.id for c in picked}
        cards.extend(picked)

    return cards, early_ids
