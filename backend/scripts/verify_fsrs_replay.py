"""AC 5.2 复核脚本（只读）：重放 review_logs 序列，py-fsrs 复算最终 due vs 库中 due。

对每张 reps>0 的卡：从新卡状态起，按时间顺序逐条重放其评分日志，
比较重放得到的最终 due 与 cards 表存储的 due。

多用户权重：卡片归属用户若有个性化权重（fsrs_params.status=ok），以该用户
最近一次训练时间（updated_at）为界——之前的日志按默认参数、之后按个人权重重放。
注意：多次重训之间的日志只能按最新一版权重重放，个别 mismatch 属预期。
"""

import asyncio
import sys
from pathlib import Path

from dotenv import load_dotenv
from fsrs import Card as FsrsCard
from fsrs import Rating, Scheduler, State
from sqlalchemy import select

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from app.database import async_session  # noqa: E402
from app.models import Card, FsrsParams, ReviewLog  # noqa: E402

default_scheduler = Scheduler()
TOLERANCE_SECONDS = 60


def replay(logs: list[ReviewLog], sched: Scheduler) -> FsrsCard:
    """从新卡起逐条重放评分序列（新卡表示与 db_card_to_fsrs 一致）。"""
    card = FsrsCard(
        state=State.Learning,
        step=0,
        due=logs[0].review_datetime,
        stability=None,
        difficulty=None,
        last_review=None,
    )
    for log in logs:
        card, _ = sched.review_card(card, Rating(log.rating), log.review_datetime)
    return card


async def main() -> None:
    card_filter = int(sys.argv[1]) if len(sys.argv) > 1 else None
    async with async_session() as session:
        # 每用户个性化权重（无则用默认参数）
        params_rows = (await session.scalars(select(FsrsParams))).all()
        personal: dict[int, Scheduler] = {}
        trained_at: dict[int, object] = {}
        for row in params_rows:
            if row.status == "ok" and row.parameters:
                try:
                    personal[row.user_id] = Scheduler(parameters=row.parameters)
                    trained_at[row.user_id] = row.updated_at
                except Exception:
                    pass  # 权重非法 → 回落默认

        query = select(Card).where(Card.reps > 0).limit(500)
        if card_filter is not None:
            query = select(Card).where(Card.id == card_filter)
        cards = (await session.scalars(query)).all()
        checked = mismatched = skipped = 0
        personalized_checked = False
        paths_seen: set[tuple[int, ...]] = set()
        for card in cards:
            logs = (
                await session.scalars(
                    select(ReviewLog)
                    .where(
                        ReviewLog.card_id == card.id,
                        ReviewLog.user_id == card.user_id,
                    )
                    .order_by(ReviewLog.review_datetime)
                )
            ).all()
            if not logs:
                skipped += 1
                continue
            paths_seen.add(tuple(lg.rating for lg in logs))
            # 与 get_scheduler 同构的两级回退：个人 → 全局（user_id=0）→ 默认
            sched = personal.get(card.user_id) or personal.get(0)
            if sched is not None:
                personalized_checked = True
                boundary = trained_at.get(card.user_id) or trained_at[0]
                # 权重生效时刻前的日志按默认参数、之后按该用户/全局权重重放
                before = [lg for lg in logs if lg.review_datetime < boundary]
                after = [lg for lg in logs if lg.review_datetime >= boundary]
                final = replay(before, default_scheduler) if before else None
                if final is None:
                    final = replay(after, sched)
                elif after:
                    # 把 before 的终态作为 after 的起点继续重放
                    for log in after:
                        final, _ = sched.review_card(
                            final, Rating(log.rating), log.review_datetime
                        )
            else:
                final = replay(list(logs), default_scheduler)
            drift = abs((final.due - card.due).total_seconds())
            checked += 1
            if drift > TOLERANCE_SECONDS:
                mismatched += 1
                print(
                    f"MISMATCH card={card.id} user={card.user_id} "
                    f"ratings={[lg.rating for lg in logs]} "
                    f"replay_due={final.due.isoformat()} db_due={card.due.isoformat()} "
                    f"drift={drift:.0f}s"
                )
        print(f"checked={checked} mismatched={mismatched} skipped_no_logs={skipped}")
        if personalized_checked:
            print(
                "注：含个性化权重用户，多次重训间隙的日志按最新权重重放，"
                "个别 mismatch 属预期"
            )
        print(f"distinct rating paths sampled: {len(paths_seen)}")
        for p in sorted(paths_seen)[:10]:
            print(f"  path={p}")


if __name__ == "__main__":
    asyncio.run(main())
