"""AC 5.2 复核脚本（只读）：重放 review_logs 序列，py-fsrs 复算最终 due vs 库中 due。

对每张 reps>0 的卡：从新卡状态起，按时间顺序逐条重放其评分日志，
比较重放得到的最终 due 与 cards 表存储的 due。

多用户权重：卡片归属用户若有个性化权重（fsrs_params.status=ok），以该用户
最近一次训练时间（updated_at）为界——之前的日志按默认参数、之后按个人权重
+该用户 desired_retention 重放（两级回退：个人 → 全局 user_id=0 → 默认）。

fuzz 容差：Scheduler 默认 enable_fuzzing=True，Review 态且间隔 ≥2.5 天时
间隔会在 interval±delta 内随机抖动（Anki 式防堆积，random() 无种子）。
此类卡的 due 原理上不可逐秒复现，按官方 FUZZ_RANGES 计算容差判定。
"""

import asyncio
import sys
from pathlib import Path

from dotenv import load_dotenv
from fsrs import Card as FsrsCard
from fsrs import Rating, Scheduler, State
from fsrs.scheduler import FUZZ_RANGES
from sqlalchemy import select

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from app.database import async_session  # noqa: E402
from app.models import Card, FsrsParams, ReviewLog  # noqa: E402

default_scheduler = Scheduler()
TOLERANCE_SECONDS = 60  # 无 fuzz 区间的秒级容差


def _fuzz_slack_seconds(interval_days: float) -> float:
    """复现 py-fsrs _get_fuzz_range 的 delta（含取整余量）。"""
    if interval_days < 2.5:
        return 0.0
    delta = 1.0
    for fr in FUZZ_RANGES:
        delta += fr["factor"] * max(
            min(float(interval_days), fr["end"]) - fr["start"], 0.0
        )
    return (delta + 1.0) * 86400.0  # +1 天取整余量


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
        # 每用户期望记忆率（复习间隔直接依赖它，重放必须同构取值）
        from app.models import Setting

        retentions: dict[int, float] = {
            row.user_id: (row.desired_retention or 0.9)
            for row in (await session.scalars(select(Setting))).all()
        }
        params_rows = (await session.scalars(select(FsrsParams))).all()
        ok_rows: dict[int, FsrsParams] = {
            row.user_id: row
            for row in params_rows
            if row.status == "ok" and row.parameters
        }

        def _sched_for(owner_id: int) -> tuple[Scheduler | None, object | None]:
            """与 get_scheduler 同构的两级回退：个人 → 全局(user_id=0) → None(默认)。"""
            tier = ok_rows.get(owner_id) or ok_rows.get(0)
            if tier is None:
                return None, None
            retention = retentions.get(owner_id, 0.9)
            try:
                return (
                    Scheduler(parameters=tier.parameters, desired_retention=retention),
                    tier.updated_at,
                )
            except Exception:
                return None, None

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
            sched, boundary = _sched_for(card.user_id)
            if sched is not None:
                personalized_checked = True
                # 权重生效时刻前的日志按默认参数（0.9），之后按该用户权重+记忆率重放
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
            # fuzz 容差：最终一跳若为 Review 态长间隔，due 在 fuzz 区间内随机
            final_interval_days = max(
                0.0, (final.due - logs[-1].review_datetime).total_seconds() / 86400.0
            )
            slack = _fuzz_slack_seconds(final_interval_days)
            checked += 1
            if drift > max(slack, TOLERANCE_SECONDS):
                mismatched += 1
                print(
                    f"MISMATCH card={card.id} user={card.user_id} "
                    f"ratings={[lg.rating for lg in logs]} "
                    f"replay_due={final.due.isoformat()} db_due={card.due.isoformat()} "
                    f"drift={drift:.0f}s (slack={slack:.0f}s)"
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
