"""GET /api/browse 路由 — 快速浏览（游标分页，纯读）。

只做 SELECT，绝不写 review_logs / cards，不改变任何状态。
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import Word, Wordbook
from app.schemas import BrowseItem, BrowseResponse

router = APIRouter(prefix="/api", tags=["browse"])


@router.get("/browse", response_model=BrowseResponse)
async def browse_words(
    book_id: int = Query(...),
    cursor: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
):
    """按 Word.position > cursor 升序取 limit 条，多取一条判断 has_more。"""
    wb = await session.get(Wordbook, book_id)
    if wb is None:
        raise HTTPException(status_code=404, detail="词书不存在")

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