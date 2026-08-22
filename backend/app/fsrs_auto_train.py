"""FSRS 自动训练后台任务。

定期（启动 60s 后首查，之后每 6 小时）扫描复习量达到阈值的用户，
用其 review_logs 训练个人 FSRS 权重（torch CPU，线程池执行，串行训练）。
依赖未安装或训练失败都不影响学习主流程，等下轮重试。
"""

import asyncio
import logging

from app import fsrs_optimizer
from app.database import async_session

log = logging.getLogger("wordtide.fsrs_auto_train")

STARTUP_DELAY_SECONDS = 60
CHECK_INTERVAL_SECONDS = 6 * 3600
MAX_TRAIN_PER_CYCLE = 5  # 单轮最多训练人数，限制 CPU 占用


async def run_cycle() -> int:
    """扫描并训练达阈值用户，返回本轮成功训练数。"""
    if not fsrs_optimizer.optimizer_available():
        log.info("fsrs[optimizer] 未安装，跳过 FSRS 自动训练")
        return 0
    async with async_session() as session:
        due = await fsrs_optimizer.users_due_for_training(session)
    due = due[:MAX_TRAIN_PER_CYCLE]
    if not due:
        return 0
    log.info("FSRS 自动训练：%d 个用户达标 %s", len(due), [u for u, _ in due])
    trained = 0
    for user_id, review_count in due:
        result = await fsrs_optimizer.train_user(async_session, user_id)
        log.info(
            "FSRS 训练结果 user=%s reviews=%s → %s",
            user_id,
            review_count,
            result.get("status"),
        )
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
