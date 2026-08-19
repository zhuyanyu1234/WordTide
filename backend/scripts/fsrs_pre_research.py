"""py-fsrs 预研：验证两键两段式的三档评分映射与间隔量级（W1 验收）。

对照技术文档 §5.2:
  认识(E)       = Rating.Good(3)
  回忆模糊(E)   = Rating.Hard(2)
  继续(空格)    = Rating.Again(1)
Easy(4) 数据层支持、UI 不暴露。

输出: 每种评分首次复习后的 due 偏移，验证 Again=分钟级 / Hard=略长 / Good=天级。
"""

from __future__ import annotations

import datetime

from fsrs import Card, Rating, Scheduler

scheduler = Scheduler()
now = datetime.datetime.now(datetime.timezone.utc)


def first_review(rating: int) -> datetime.timedelta:
    card, _ = scheduler.review_card(Card(), Rating(rating), now)
    return card.due - now


def second_review(first: int, second: int) -> datetime.timedelta:
    card, _ = scheduler.review_card(Card(), Rating(first), now)
    card, _ = scheduler.review_card(card, Rating(second), now)
    return card.due - now


def fmt(d: datetime.timedelta) -> str:
    if d.total_seconds() < 3600:
        return f"{d.total_seconds() / 60:.0f} 分钟"
    if d.total_seconds() < 86400:
        return f"{d.total_seconds() / 3600:.1f} 小时"
    return f"{d.total_seconds() / 86400:.1f} 天"


if __name__ == "__main__":
    print("=== 首次评分（新卡）的 due 偏移 ===")
    for rating, label in [(1, "Again(继续)"), (2, "Hard(回忆模糊)"), (3, "Good(认识)"), (4, "Easy")]:
        print(f"  {label:12s} -> {fmt(first_review(rating))}")

    print("=== 认识(Good) 后再复习 ===")
    for rating, label in [(1, "Again"), (2, "Hard"), (3, "Good")]:
        print(f"  先Good再{label:5s} -> {fmt(second_review(3, rating))}")