"""设置读写路由 — 一期单用户（user_id=1），首次访问自动创建默认行。

llm_available 随设置一起返回，前端据此决定造句入口是否展示。
"""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import USER_ID
from app.database import get_session
from app.llm import llm_available
from app.models import Setting
from app.schemas import SettingsOut, SettingsUpdate

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _to_out(s: Setting) -> SettingsOut:
    return SettingsOut(
        theme=s.theme,
        sentence_mode=s.sentence_mode,
        push_spell=s.push_spell,
        show_phonetic=s.show_phonetic,
        llm_available=llm_available(),
    )


async def _get_or_create(session: AsyncSession) -> Setting:
    s = await session.get(Setting, USER_ID)
    if s is None:
        s = Setting(user_id=USER_ID)
        session.add(s)
        await session.commit()
    return s


@router.get("", response_model=SettingsOut)
async def get_settings(session: AsyncSession = Depends(get_session)):
    return _to_out(await _get_or_create(session))


@router.put("", response_model=SettingsOut)
async def update_settings(
    body: SettingsUpdate, session: AsyncSession = Depends(get_session)
):
    s = await _get_or_create(session)
    data = body.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(s, k, v)
    await session.commit()
    return _to_out(s)
