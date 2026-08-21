"""GET /api/browse 路由 — 快速浏览（游标分页，纯读）。

只做 SELECT，绝不写 review_logs / cards，不改变任何状态。
多用户：words 全共享，但只能浏览可见词书（内置书 + 自己的书）。
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import Word
from app.schemas import BrowseItem, BrowseResponse
from app.security import Requester, get_requester
from app.user_context import get_visible_book

router = APIRouter(prefix="/api", tags=["browse"])


@router.get("/browse", response_model=BrowseResponse)
async def browse_words(
    requester: Annotated[Requester, Depends(get_requester)],
    book_id: int = Query(...),
    cursor: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
):
    """按 Word.position > cursor 升序取 limit 条，多取一条判断 has_more。"""
    await get_visible_book(session, book_id, requester.user_id)

    total = (
        await session.scalar(
            select(func.count(Word.id)).where(Word.wordbook_id == book_id)
        )
        or 0
    )

    stmt = (
        select(Word)
        .where(Word.wordbook_id == book_id, Word.position > cursor)
        .order_by(Word.position)
        .limit(limit + 1)
    )
    rows = (await session.execute(stmt)).scalars().all()

    has_more = len(rows) > limit
    items = rows[:limit]
    next_cursor = items[-1].position if items and has_more else None

    return BrowseResponse(
        items=[BrowseItem.model_validate(w) for w in items],
        next_cursor=next_cursor,
        has_more=has_more,
        total=total,
    )