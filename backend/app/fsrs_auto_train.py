"""FSRS 自动训练：事件触发（复习后即时检查）+ 定时兜底循环。

- on_review(user_id)：每次复习后调用，个人或全局达标即异步训练，
  把「达标 → 生效」延迟从最长 6 小时压到秒级
- _loop：每 6 小时兜底扫描（防事件遗漏，如事件期间进程重启）
- 依赖未安装或训练失败都不影响学习主流程；并发由 _training 锁与阈值防抖控制
"""

import asyncio
import logging

from app import fsrs_optimizer
from app.database import async_session

log = logging.getLogger("wordtide.fsrs_auto_train")

STARTUP_DELAY_SECONDS = 60
CHECK_INTERVAL_SECONDS = 6 * 3600
MAX_TRAIN_PER_CYCLE = 5  # 单轮最多训练人数，限制 CPU 占用


async def on_review(user_id: int) -> None:
    """复习后事件检查：达标即训（fire-and-forget，永不抛出）。"""
    try:
        if not fsrs_optimizer.optimizer_available():
            return
        async with async_session() as session:
            personal_due = await fsrs_optimizer.user_due_for_training(session, user_id)
            global_due = await fsrs_optimizer.global_due_for_training(session)
        if personal_due:
            res = await fsrs_optimizer.train_user(async_session, user_id)
            log.info("事件触发个人训练 user=%s → %s", user_id, res.get("status"))
        if global_due:
            res = await fsrs_optimizer.train_global(async_session)
            log.info("事件触发全局训练 → %s", res.get("status"))
    except Exception:  # noqa: BLE001 — 事件回调永不影响主流程
        log.exception("FSRS 事件触发训练失败")


async def run_cycle() -> int:
    """兜底扫描：训练达阈值的个人用户与全局层，返回本轮成功数。"""
    if not fsrs_optimizer.optimizer_available():
        log.info("fsrs[optimizer] 未安装，跳过 FSRS 自动训练")
        return 0
    trained = 0
    async with async_session() as session:
        due = await fsrs_optimizer.users_due_for_training(session)
        global_due = await fsrs_optimizer.global_due_for_training(session)
    due = due[:MAX_TRAIN_PER_CYCLE]
    for user_id, review_count in due:
        result = await fsrs_optimizer.train_user(async_session, user_id)
        log.info(
            "FSRS 兜底训练 user=%s reviews=%s → %s",
            user_id, review_count, result.get("status"),
        )
        if result.get("status") == "ok":
            trained += 1
    if global_due:
        result = await fsrs_optimizer.train_global(async_session)
        log.info("FSRS 兜底全局训练 → %s", result.get("status"))
        if result.get("status") == "ok":
            trained += 1
    return trained


async def _loop() -> None:
    await asyncio.sleep(STARTUP_DELAY_SECONDS)
    while True:
        try:
            await run_cycle()
        except Exception:  # noqa: BLE001 — 后台任务永不退出
            log.exception("FSRS 自动训练周期失败，下轮重试")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)


def start_fsrs_optimizer_task() -> None:
    asyncio.create_task(_loop())
