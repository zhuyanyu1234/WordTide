"""词书 CRUD 路由 — 对应技术设计文档 §8.1。

多用户：内置词书（is_builtin）所有人可见共享；自建词书仅创建者可见。
当前词书标记（is_current）按用户隔离，存在 settings.current_book_id。
"""

from typing import Annotated, NamedTuple

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import MAX_USER_WORDBOOKS
from app.database import get_session
from app.models import PendingWord, Setting, Word, Wordbook
from app.schemas import (
    PaginatedWords,
    WordbookCreate,
    WordbookOut,
    WordbookUpdate,
)
from app.security import Requester, get_requester
from app.user_context import get_or_create_settings, get_visible_book

router = APIRouter(prefix="/api/wordbooks", tags=["wordbooks"])


class WordbookStats(NamedTuple):
    """词书列表统计：word_count / filled_count / pending_count。"""

    word_count: int
    filled_count: int
    pending_count: int


def _wordbook_stats() -> WordbookStats:
    """词书列表统计子查询：word_count / filled_count / pending_count。"""
    word_count = (
        select(func.count(Word.id))
        .where(Word.wordbook_id == Wordbook.id)
        .correlate(Wordbook)
        .scalar_subquery()
    )
    filled_count = (
        select(func.count(Word.id))
        .where(Word.wordbook_id == Wordbook.id, Word.filled.is_(True))
        .correlate(Wordbook)
        .scalar_subquery()
    )
    pending_count = (
        select(func.count(PendingWord.id))
        .join(Word, PendingWord.word_id == Word.id)
        .where(Word.wordbook_id == Wordbook.id)
        .correlate(Wordbook)
        .scalar_subquery()
    )
    return WordbookStats(word_count, filled_count, pending_count)


@router.get("", response_model=list[WordbookOut])
async def list_wordbooks(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    """词书列表（含统计）：自己的书 + 共享的内置书，按创建时间倒序。"""
    settings = await get_or_create_settings(session, requester.user_id)
    word_count, filled_count, pending_count = _wordbook_stats()
    stmt = (
        select(Wordbook, word_count, filled_count, pending_count)
        .where(
            or_(
                Wordbook.user_id == requester.user_id,
                Wordbook.is_builtin.is_(True),
            )
        )
        .order_by(Wordbook.created_at.desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        WordbookOut(
            id=wb.id,
            user_id=wb.user_id,
            name=wb.name,
            is_builtin=wb.is_builtin,
            is_current=(settings.current_book_id == wb.id),
            created_at=wb.created_at,
            word_count=wc,
            filled_count=fc,
            pending_count=pc,
        )
        for wb, wc, fc, pc in rows
    ]


@router.post("", response_model=WordbookOut, status_code=201)
async def create_wordbook(
    body: WordbookCreate,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    """创建空词书（归属当前用户；游客 user_id=1，导入内容会被每日重置）。"""
    own_count = (
        await session.scalar(
            select(func.count(Wordbook.id)).where(
                Wordbook.user_id == requester.user_id,
                Wordbook.is_builtin.is_(False),
            )
        )
        or 0
    )
    if own_count >= MAX_USER_WORDBOOKS:
        raise HTTPException(
            status_code=409, detail=f"自建词书最多 {MAX_USER_WORDBOOKS} 本，请先删除不再使用的词书"
        )
    wb = Wordbook(user_id=requester.user_id, name=body.name)
    session.add(wb)
    await session.commit()
    await session.refresh(wb)
    settings = await get_or_create_settings(session, requester.user_id)
    return WordbookOut(
        id=wb.id,
        user_id=wb.user_id,
        name=wb.name,
        is_builtin=wb.is_builtin,
        is_current=(settings.current_book_id == wb.id),
        created_at=wb.created_at,
    )


@router.patch("/{wordbook_id}", response_model=WordbookOut)
async def update_wordbook(
    wordbook_id: int,
    body: WordbookUpdate,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    """重命名 / 设为当前词书。内置词书不可改名；重命名仅限自己的书。"""
    wb = await get_visible_book(session, wordbook_id, requester.user_id)

    if body.name is not None:
        if wb.is_builtin or wb.user_id != requester.user_id:
            raise HTTPException(status_code=403, detail="内置词书不可修改")
        wb.name = body.name

    if body.is_current:
        settings = await get_or_create_settings(session, requester.user_id)
        settings.current_book_id = wb.id

    await session.commit()
    await session.refresh(wb)
    settings = await get_or_create_settings(session, requester.user_id)
    return WordbookOut(
        id=wb.id,
        user_id=wb.user_id,
        name=wb.name,
        is_builtin=wb.is_builtin,
        is_current=(settings.current_book_id == wb.id),
        created_at=wb.created_at,
    )


@router.delete("/{wordbook_id}", status_code=204)
async def delete_wordbook(
    wordbook_id: int,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    """删除自己的非内置词书（words/cards 由 FK ON DELETE CASCADE 级联删除）。"""
    wb = await get_visible_book(session, wordbook_id, requester.user_id)
    if wb.is_builtin or wb.user_id != requester.user_id:
        raise HTTPException(status_code=403, detail="词书不可删除")
    # 当前词书被删 → 清掉指向，让前端回退到词书列表
    settings = await session.get(Setting, requester.user_id)
    if settings is not None and settings.current_book_id == wb.id:
        settings.current_book_id = None
    await session.delete(wb)
    await session.commit()


@router.get("/{wordbook_id}/words", response_model=PaginatedWords)
async def list_words(
    wordbook_id: int,
    requester: Annotated[Requester, Depends(get_requester)],
    page: int = 1,
    page_size: int = 20,
    session: AsyncSession = Depends(get_session),
):
    """分页返回词书内的单词，按 position 升序。"""
    await get_visible_book(session, wordbook_id, requester.user_id)

    page = max(page, 1)
    page_size = min(max(page_size, 1), 100)

    total = (
        await session.execute(
            select(func.count(Word.id)).where(Word.wordbook_id == wordbook_id)
        )
    ).scalar_one()

    stmt = (
        select(Word)
        .where(Word.wordbook_id == wordbook_id)
        .order_by(Word.position)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = (await session.execute(stmt)).scalars().all()

    return PaginatedWords(
        items=items, total=total, page=page, page_size=page_size
    )
