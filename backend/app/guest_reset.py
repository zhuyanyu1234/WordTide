"""游客数据每日重置。

user_id=1 是试用游客（不入 users 表）：
- 可完整体验刷卡/拼写/浏览/造句，但不能导入词书
- 学习数据（cards / review_logs / sentences）每天重置回种子初始状态

实现：启动时 + 每小时检查 app_state['guest_reset_date']，
跨天即清空游客的全部学习数据（词书 words 保留，仅清个人进度）。
"""

import asyncio
import logging
from datetime import date

from sqlalchemy import delete

from app.database import async_session
from app.models import AppState, Card, Sentence

log = logging.getLogger("wordtide.guest_reset")

RESET_DATE_KEY = "guest_reset_date"
CHECK_INTERVAL_SECONDS = 3600


async def reset_guest_data() -> int:
    """清空游客学习数据，返回删除的卡片数。词书/单词/设置保留。"""
    async with async_session() as session:
        # 造句不依赖 cards 外键，先删；cards 删除会级联清 review_logs
        await session.execute(delete(Sentence).where(Sentence.user_id == 1))
        result = await session.execute(delete(Card).where(Card.user_id == 1))
        deleted = result.rowcount or 0

        state = await session.get(AppState, RESET_DATE_KEY)
        if state is None:
            session.add(AppState(key=RESET_DATE_KEY, value=date.today().isoformat()))
        else:
            state.value = date.today().isoformat()
        await session.commit()
    return deleted


async def reset_if_new_day() -> bool:
    """跨天则重置；返回是否执行了重置。"""
    async with async_session() as session:
        state = await session.get(AppState, RESET_DATE_KEY)
        if state is not None and state.value == date.today().isoformat():
            return False
    deleted = await reset_guest_data()
    log.info("游客数据已重置（删除 %s 张卡）", deleted)
    return True


async def _loop() -> None:
    while True:
        try:
            await reset_if_new_day()
        except Exception:
            log.exception("游客数据重置失败，下个小时重试")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)


def start_guest_reset_task() -> None:
    asyncio.create_task(_loop())
