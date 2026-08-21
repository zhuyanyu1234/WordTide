"""多用户共享服务：词书可见性 + 每用户设置（当前词书等）。

词书可见性规则：内置书（is_builtin）所有人可见；自建书仅创建者可见。
当前词书（is_current）按用户隔离，存在 settings.current_book_id。
"""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Setting, Wordbook


async def get_visible_book(
    session: AsyncSession, book_id: int, user_id: int
) -> Wordbook:
    """取词书并校验可见性，不可见/不存在统一 404（不泄露他人词书存在性）。"""
    wb = await session.get(Wordbook, book_id)
    if wb is None or not (wb.is_builtin or wb.user_id == user_id):
        raise HTTPException(status_code=404, detail="词书不存在")
    return wb


async def get_or_create_settings(session: AsyncSession, user_id: int) -> Setting:
    """取设置行；新用户/游客首访自动创建，默认选中第一本内置书。"""
    s = await session.get(Setting, user_id)
    if s is not None:
        return s
    s = Setting(user_id=user_id)
    session.add(s)
    await session.flush()
    if s.current_book_id is None:
        builtin = await session.scalar(
            select(Wordbook)
            .where(Wordbook.is_builtin.is_(True))
            .order_by(Wordbook.id)
            .limit(1)
        )
        if builtin is not None:
            s.current_book_id = builtin.id
    await session.commit()
    return s
