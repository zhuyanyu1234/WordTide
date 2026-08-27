"""FSRS 自动参数优化端到端校验。

流程：合成一个用户的复习历史（<400 条先验证跳过，再补足 640 条）→
训练 → 权重落库 → API 层生效（status/review）→ 清理。
用法: cd backend && uv run python -m scripts.verify_fsrs_optimizer
前置: 后端(8000)已启动；依赖 fsrs[optimizer] 已安装。
"""

import asyncio
import secrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from random import Random

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

import httpx
from sqlalchemy import delete, func, select

from app import fsrs_optimizer as fopt
from app.database import async_session
from app.models import (
    Card,
    FsrsParams,
    ReviewLog,
    Sentence,
    Setting,
    User,
    Word,
    Wordbook,
)
from app.security import hash_password

API = "http://localhost:8000"
EMAIL = "fsrs-opt-test@example.com"
PASSWORD = secrets.token_urlsafe(12)
N_CARDS = 100
REVIEWS_PER_CARD = 8  # 100×8=800 ≥ 750 触发训练（两级阈值对齐优化器真实下限）

_passed = 0
_failed = 0


def check(name: str, ok: bool, detail: str = "") -> None:
    global _passed, _failed
    if ok:
        _passed += 1
        print(f"  PASS  {name}")
    else:
        _failed += 1
        print(f"  FAIL  {name}  {detail}")


async def cleanup() -> None:
    async with async_session() as s:
        uid = await s.scalar(
            select(User.id).where(User.email == EMAIL)
        )
        if uid is None:
            return
        for st in [
            delete(ReviewLog).where(ReviewLog.user_id == uid),
            delete(Sentence).where(Sentence.user_id == uid),
            delete(Card).where(Card.user_id == uid),
            delete(Setting).where(Setting.user_id == uid),
            delete(FsrsParams).where(FsrsParams.user_id == uid),
            delete(Word).where(
                Word.wordbook_id.in_(
                    select(Wordbook.id).where(Wordbook.user_id == uid)
                )
            ),
            delete(Wordbook).where(Wordbook.user_id == uid),
            delete(User).where(User.id == uid),
        ]:
            await s.execute(st)
        await s.commit()


async def seed_reviews(uid: int, until_reviews: int) -> None:
    """建 80 词 + 卡片（幂等：已存在则复用），并把复习历史补到约 until_reviews 条。"""
    rng = Random(42)
    async with async_session() as s:
        wb = (
            await s.execute(
                select(Wordbook).where(Wordbook.user_id == uid)
            )
        ).scalar_one_or_none()
        if wb is None:
            wb = Wordbook(user_id=uid, name="fsrs-opt-book")
            s.add(wb)
            await s.flush()
            for i in range(N_CARDS):
                s.add(Word(wordbook_id=wb.id, position=i + 1, headword=f"fsrsw{i:03d}"))
            await s.flush()
        words = (
            await s.execute(
                select(Word).where(Word.wordbook_id == wb.id).order_by(Word.id)
            )
        ).scalars().all()
        existing = await s.scalar(
            select(func.count(ReviewLog.id)).where(ReviewLog.user_id == uid)
        )
        total = int(existing or 0)
        existing_cards = {
            c.word_id: c
            for c in (
                await s.execute(select(Card).where(Card.user_id == uid))
            ).scalars()
        }
        now = datetime.now(timezone.utc)
        for w in words:
            card = existing_cards.get(w.id)
            if card is None:
                card = Card(user_id=uid, word_id=w.id, state=1, reps=0, due=now)
                s.add(card)
                await s.flush()
            # 模拟真实学习轨迹：评分为主 Good，偶发 Again/Hard/Easy；间隔递增
            t = now - timedelta(days=60)
            t += timedelta(minutes=rng.randrange(0, 60 * 24))
            prev_due = None
            interval_days = 0
            for r in range(REVIEWS_PER_CARD):
                if total >= until_reviews:
                    break
                rating = rng.choices([1, 2, 3, 4], weights=[10, 15, 60, 15])[0]
                elapsed = interval_days if prev_due else 0
                s.add(
                    ReviewLog(
                        card_id=card.id,
                        user_id=uid,
                        rating=rating,
                        review_datetime=t,
                        elapsed_days=elapsed,
                        scheduled_datetime=prev_due,
                        duration_ms=rng.randrange(1500, 25000),
                    )
                )
                total += 1
                interval_days = max(
                    1, int(interval_days * (2.2 if rating >= 3 else 0.6)) + 1
                )
                prev_due = t + timedelta(days=interval_days)
                t = prev_due - timedelta(days=max(1, interval_days // 3))
            card.reps = REVIEWS_PER_CARD
            card.state = 2  # Review
            card.stability = 5.0  # 仿真实复习后的记忆状态（避免 0 除）
            card.difficulty = 5.0
            card.last_review = t
            card.due = prev_due or now
        await s.commit()


async def main() -> None:
    print("== 0. 清理历史测试数据 ==")
    await cleanup()
    print("  ok")

    async with async_session() as s:
        u = User(
            email=EMAIL,
            password_hash=hash_password(PASSWORD),
            is_verified=True,
        )
        s.add(u)
        await s.flush()
        uid = u.id
        await s.commit()

    print("== 1. 阈值以下跳过 ==")
    await seed_reviews(uid, until_reviews=50)
    res = await fopt.train_user(async_session, uid)
    check("不足 750 条 → skipped", res["status"] == "skipped", str(res))

    print("== 2. 补足历史并训练 ==")
    await seed_reviews(uid, until_reviews=N_CARDS * REVIEWS_PER_CARD)
    async with async_session() as s:
        n = await s.scalar(
            select(func.count(ReviewLog.id)).where(ReviewLog.user_id == uid)
        )
    check(f"复习历史 {n} 条（≥750）", (n or 0) >= fopt.MIN_REVIEWS, f"n={n}")

    res = await fopt.train_user(async_session, uid)
    check("训练返回 ok", res.get("status") == "ok", str(res))
    check(
        "推荐记忆率已计算",
        res.get("recommended_retention") is not None,
        f"recommended={res.get('recommended_retention')}",
    )
    async with async_session() as s:
        row = await s.get(FsrsParams, uid)
    check(
        "权重落库（21 维、status=ok）",
        row is not None and row.status == "ok" and len(row.parameters) == 21,
        f"row={row and (row.status, len(row.parameters))}",
    )

    print("== 3. API 层生效 ==")
    async with httpx.AsyncClient(base_url=API, timeout=30) as c:
        r = await c.post(
            "/api/auth/login", json={"email": EMAIL, "password": PASSWORD}
        )
        c.cookies.set("wt_token", r.cookies.get("wt_token"))
        r = await c.get("/api/fsrs/status")
        body = r.json()
        check(
            "GET /api/fsrs/status personalized=true",
            r.status_code == 200 and body["personalized"] is True,
            r.text,
        )
        async with async_session() as s:
            book = (
                await s.execute(
                    select(Wordbook).where(Wordbook.user_id == uid)
                )
            ).scalar_one()
            card = (
                await s.execute(
                    select(Card).where(Card.user_id == uid).limit(1)
                )
            ).scalar_one()
        r = await c.get("/api/feed", params={"book_id": book.id, "size": 5})
        check(
            "学习流正常（个人权重调度）",
            r.status_code == 200 and len(r.json().get("cards", [])) > 0,
            r.text[:150],
        )
        r = await c.post(
            "/api/review", json={"card_id": card.id, "rating": 3, "mode": 0}
        )
        check(
            "POST /api/review 正常出卡间隔",
            r.status_code == 200 and "next_due" in r.json(),
            r.text[:150],
        )

    print("== 4. 重训阈值 ==")
    async with async_session() as s:
        due = await fopt.users_due_for_training(s)
    check(
        "刚训练过 → 不在待训列表（差值 < RETRAIN_EVERY）",
        uid not in [u for u, _ in due],
        str(due),
    )

    print("== 5. 清理 ==")
    await cleanup()
    print("  ok")

    print(f"\n结果: {_passed} 通过, {_failed} 失败")
    sys.exit(1 if _failed else 0)


if __name__ == "__main__":
    asyncio.run(main())
