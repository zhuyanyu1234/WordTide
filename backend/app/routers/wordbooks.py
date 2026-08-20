"""词书 CRUD 路由 — 对应技术设计文档 §8.1。

一期单用户（user_id=1），内置词书（is_builtin=true）不可改名/删除。
"""

from typing import NamedTuple

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import USER_ID
from app.database import get_session
from app.models import PendingWord, Word, Wordbook
from app.schemas import (
    PaginatedWords,
    WordbookCreate,
    WordbookOut,
    WordbookUpdate,
)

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
async def list_wordbooks(session: AsyncSession = Depends(get_session)):
    """返回词书列表（含统计），按创建时间倒序。"""
    word_count, filled_count, pending_count = _wordbook_stats()
    stmt = (
        select(Wordbook, word_count, filled_count, pending_count)
        .where(Wordbook.user_id == USER_ID)
        .order_by(Wordbook.created_at.desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        WordbookOut(
            id=wb.id,
            user_id=wb.user_id,
            name=wb.name,
            is_builtin=wb.is_builtin,
            is_current=wb.is_current,
            created_at=wb.created_at,
            word_count=wc,
            filled_count=fc,
            pending_count=pc,
        )
        for wb, wc, fc, pc in rows
    ]


@router.post("", response_model=WordbookOut, status_code=201)
async def create_wordbook(
    body: WordbookCreate, session: AsyncSession = Depends(get_session)
):
    """创建空词书。"""
    wb = Wordbook(user_id=USER_ID, name=body.name)
    session.add(wb)
    await session.commit()
    await session.refresh(wb)
    return wb


@router.patch("/{wordbook_id}", response_model=WordbookOut)
async def update_wordbook(
    wordbook_id: int,
    body: WordbookUpdate,
    session: AsyncSession = Depends(get_session),
):
    """重命名 / 设为当前词书。内置词书不可改名。"""
    wb = await session.get(Wordbook, wordbook_id)
    if wb is None:
        raise HTTPException(status_code=404, detail="词书不存在")

    if body.name is not None:
        if wb.is_builtin:
            raise HTTPException(status_code=403, detail="内置词书不可修改")
        wb.name = body.name

    if body.is_current:
        # 先清除其他词书的 is_current，再设当前
        await session.execute(
            update(Wordbook)
            .where(Wordbook.user_id == USER_ID)
            .values(is_current=False)
        )
        wb.is_current = True

    await session.commit()
    await session.refresh(wb)
    return wb


@router.delete("/{wordbook_id}", status_code=204)
async def delete_wordbook(
    wordbook_id: int, session: AsyncSession = Depends(get_session)
):
    """删除词书（words/cards 由 FK ON DELETE CASCADE 级联删除）。"""
    wb = await session.get(Wordbook, wordbook_id)
    if wb is None:
        raise HTTPException(status_code=404, detail="词书不存在")
    if wb.is_builtin:
        raise HTTPException(status_code=403, detail="内置词书不可删除")
    await session.delete(wb)
    await session.commit()


@router.get("/{wordbook_id}/words", response_model=PaginatedWords)
async def list_words(
    wordbook_id: int,
    page: int = 1,
    page_size: int = 20,
    session: AsyncSession = Depends(get_session),
):
    """分页返回词书内的单词，按 position 升序。"""
    wb = await session.get(Wordbook, wordbook_id)
    if wb is None:
        raise HTTPException(status_code=404, detail="词书不存在")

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