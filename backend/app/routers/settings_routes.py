"""设置读写路由 — 按用户隔离（settings.user_id 主键），首次访问自动创建默认行。

llm_available 随设置一起返回，前端据此决定造句入口是否展示。
"""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.llm import llm_available
from app.schemas import SettingsOut, SettingsUpdate
from app.security import Requester, get_requester
from app.user_context import get_or_create_settings

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _to_out(s) -> SettingsOut:
    return SettingsOut(
        theme=s.theme,
        sentence_mode=s.sentence_mode,
        push_spell=s.push_spell,
        show_phonetic=s.show_phonetic,
        desired_retention=s.desired_retention,
        llm_available=llm_available(),
    )


@router.get("", response_model=SettingsOut)
async def get_settings(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    return _to_out(await get_or_create_settings(session, requester.user_id))


@router.put("", response_model=SettingsOut)
async def update_settings(
    body: SettingsUpdate,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    s = await get_or_create_settings(session, requester.user_id)
    retention_changed = body.desired_retention is not None and (
        body.desired_retention != s.desired_retention
    )
    data = body.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(s, k, v)
    await session.commit()
    if retention_changed:
        # 记忆率即时生效：清掉该用户的 Scheduler 缓存，下次请求按新值重建
        from app.fsrs_service import invalidate_scheduler

        invalidate_scheduler(requester.user_id)
    return _to_out(s)
