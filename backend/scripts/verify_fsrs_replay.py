"""AC 5.2 复核脚本（只读）：重放 review_logs 序列，py-fsrs 复算最终 due vs 库中 due。

对每张 reps>0 的卡：从新卡状态起，按时间顺序逐条重放其评分日志，
比较重放得到的最终 due 与 cards 表存储的 due。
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
from app.models import Card, ReviewLog  # noqa: E402

scheduler = Scheduler()
TOLERANCE_SECONDS = 60


def replay(logs: list[ReviewLog]) -> FsrsCard:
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
        card, _ = scheduler.review_card(card, Rating(log.rating), log.review_datetime)
    return card


async def main() -> None:
    card_filter = int(sys.argv[1]) if len(sys.argv) > 1 else None
    async with async_session() as session:
        query = select(Card).where(Card.reps > 0).limit(500)
        if card_filter is not None:
            query = select(Card).where(Card.id == card_filter)
        cards = (await session.scalars(query)).all()
        checked = mismatched = skipped = 0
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
            final = replay(list(logs))
            drift = abs((final.due - card.due).total_seconds())
            checked += 1
            if drift > TOLERANCE_SECONDS:
                mismatched += 1
                print(
                    f"MISMATCH card={card.id} ratings={[lg.rating for lg in logs]} "
                    f"replay_due={final.due.isoformat()} db_due={card.due.isoformat()} "
                    f"drift={drift:.0f}s"
                )
        print(f"checked={checked} mismatched={mismatched} skipped_no_logs={skipped}")
        print(f"distinct rating paths sampled: {len(paths_seen)}")
        for p in sorted(paths_seen)[:10]:
            print(f"  path={p}")


if __name__ == "__main__":
    asyncio.run(main())
