"""多用户功能冒烟测试：页面可达性 + 认证流程 + 数据隔离。

用法: cd backend && uv run python -m scripts.smoke_multiuser
前置: 前端(3000)/后端(8000)已启动，数据库已迁移。
测试账号 smoke-test@example.com 用后即删，不影响真实数据。
"""

import asyncio
import os
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

import httpx
from sqlalchemy import delete

from app.database import async_session
from app.models import Card, ReviewLog, Sentence, Setting, User
from app.security import hash_password, hash_token, new_token

FRONT = "http://localhost:3000"
API = "http://localhost:8000"
EMAIL = "smoke-test@example.com"
PASSWORD = os.getenv("SMOKE_PASSWORD") or secrets.token_urlsafe(12)
NEW_PASSWORD = os.getenv("SMOKE_NEW_PASSWORD") or secrets.token_urlsafe(12)
while NEW_PASSWORD == PASSWORD:
    NEW_PASSWORD = secrets.token_urlsafe(12)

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


async def cleanup_user() -> None:
    async with async_session() as session:
        uid = await session.scalar(
            User.__table__.select().where(User.email == EMAIL).with_only_columns(User.id)
        )
        if uid is None:
            return
        await session.execute(delete(Sentence).where(Sentence.user_id == uid))
        await session.execute(delete(Card).where(Card.user_id == uid))
        await session.execute(delete(ReviewLog).where(ReviewLog.user_id == uid))
        await session.execute(delete(Setting).where(Setting.user_id == uid))
        await session.execute(delete(User).where(User.id == uid))
        await session.commit()


async def create_verified_user() -> int:
    async with async_session() as session:
        user = User(
            email=EMAIL,
            password_hash=hash_password(PASSWORD),
            is_verified=True,
            nickname="冒烟测试",
        )
        session.add(user)
        await session.commit()
        return user.id


async def set_user_token(kind: str) -> str:
    """模拟邮件已发出：给测试用户直接写 verify/reset token 及有效期（入库为哈希）。"""
    token, expires = new_token(kind)
    async with async_session() as session:
        uid = await session.scalar(
            User.__table__.select().where(User.email == EMAIL).with_only_columns(User.id)
        )
        u = await session.get(User, uid)
        if kind == "verify":
            u.verify_token = hash_token(token)
            u.verify_token_expires = expires
        else:
            u.reset_token = hash_token(token)
            u.reset_token_expires = expires
        await session.commit()
    return token


async def main() -> None:
    print("== 0. 清理历史测试数据 ==")
    await cleanup_user()
    print("  ok")

    print("== 1. 前端页面可达 ==")
    # 页面均为客户端组件，SSR 首屏是 loading 骨架，只断言状态码
    async with httpx.AsyncClient(follow_redirects=True) as client:
        for path in [
            "/login",
            "/verify?token=xxx",
            "/forgot",
            "/reset?token=xxx",
            "/account",
        ]:
            try:
                r = await client.get(FRONT + path)
                check(f"GET {path}", r.status_code == 200, f"status={r.status_code}")
            except httpx.HTTPError as e:
                check(f"GET {path}", False, str(e))

    print("== 2. 未登录接口行为 ==")
    async with httpx.AsyncClient() as guest:
        r = await guest.get(f"{API}/api/auth/me")
        check("me 为游客", r.status_code == 200 and r.json()["is_guest"], r.text)

        r = await guest.post(
            f"{API}/api/auth/login",
            json={"email": EMAIL, "password": secrets.token_urlsafe(10)},
        )
        check("错误密码登录 401", r.status_code == 401, f"status={r.status_code}")

        r = await guest.post(
            f"{API}/api/auth/reset",
            json={"token": "invalid-token-xxx", "new_password": "whatever123"},
        )
        check("无效重置 token 400", r.status_code == 400, f"status={r.status_code}")

        r = await guest.post(f"{API}/api/import", data={"wordbook_id": "1"})
        check("游客导入被拒", r.status_code in (401, 403, 422), f"status={r.status_code}")

    print("== 3. 注册用户完整流程 ==")
    uid = await create_verified_user()
    check("测试用户已创建", uid >= 2, f"uid={uid}")

    async with httpx.AsyncClient() as user:
        r = await user.post(
            f"{API}/api/auth/login", json={"email": EMAIL, "password": PASSWORD}
        )
        check("登录成功", r.status_code == 200, r.text)
        check("下发 Cookie", "wt_token" in user.cookies, str(dict(user.cookies)))

        r = await user.get(f"{API}/api/auth/me")
        me = r.json()
        check(
            "me 返回登录用户",
            r.status_code == 200
            and me["is_guest"] is False
            and me["email"] == EMAIL
            and me["nickname"] == "冒烟测试",
            r.text,
        )

        r = await user.get(f"{API}/api/wordbooks")
        books = r.json()
        check(
            "内置词书可见",
            r.status_code == 200 and any(b["is_builtin"] for b in books),
            f"status={r.status_code} n={len(books)}",
        )
        current = next((b for b in books if b["is_current"]), None)
        check(
            "新用户自动选中内置词书",
            current is not None and current["is_builtin"],
            str([b["is_current"] for b in books]),
        )

        r = await user.get(f"{API}/api/settings")
        check("新用户设置可读", r.status_code == 200, r.text)

        r = await user.get(f"{API}/api/stats")
        stats = r.json()
        check(
            "新用户统计为 0",
            r.status_code == 200 and stats["total_reviews"] == 0,
            r.text,
        )

        # 用真实流程验证隔离：用户复习一张卡 → 用户统计 +1，游客计数不变。
        # 游客基线取"复习前"快照做前后对比——游客当天已有学习数据时断言依然成立。
        async with httpx.AsyncClient() as g:
            guest_before = (await g.get(f"{API}/api/stats")).json()["total_reviews"]
        r = await user.get(f"{API}/api/feed", params={"book_id": current["id"]})
        feed = r.json()
        check(
            "新用户可取学习流",
            r.status_code == 200 and len(feed.get("cards", [])) > 0,
            f"status={r.status_code} body={r.text[:200]}",
        )
        first_card = feed["cards"][0]
        r = await user.post(
            f"{API}/api/review",
            json={"card_id": first_card["card_id"], "rating": 3, "mode": 0},
        )
        check("用户复习一张卡", r.status_code == 200, r.text)

        async with httpx.AsyncClient() as g:
            guest_after = (await g.get(f"{API}/api/stats")).json()["total_reviews"]
        u_stats = (await user.get(f"{API}/api/stats")).json()
        check(
            "复习记录按用户隔离",
            u_stats["total_reviews"] == 1 and guest_after == guest_before,
            f"guest {guest_before}→{guest_after} user={u_stats['total_reviews']}",
        )

        # 用户间隔离：换个客户端（游客态）不能复习该用户的卡
        async with httpx.AsyncClient() as other:
            r = await other.post(
                f"{API}/api/review",
                json={"card_id": first_card["card_id"], "rating": 3, "mode": 0},
            )
            check("游客不可复习他人卡片", r.status_code == 404, f"status={r.status_code}")

        r = await user.post(
            f"{API}/api/auth/password",
            json={"old_password": secrets.token_urlsafe(10), "new_password": NEW_PASSWORD},
        )
        check("错误旧密码改密 400", r.status_code == 400, f"status={r.status_code}")

        r = await user.post(
            f"{API}/api/auth/password",
            json={"old_password": PASSWORD, "new_password": NEW_PASSWORD},
        )
        check("改密成功", r.status_code == 200, r.text)

        r = await user.post(f"{API}/api/auth/logout")
        check("登出成功", r.status_code == 200, r.text)

        r = await user.get(f"{API}/api/auth/me")
        check("登出后 me 为游客", r.json()["is_guest"], r.text)

    async with httpx.AsyncClient() as relogin:
        r = await relogin.post(
            f"{API}/api/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD}
        )
        check("新密码可登录", r.status_code == 200, r.text)

        r = await relogin.post(
            f"{API}/api/auth/login", json={"email": EMAIL, "password": PASSWORD}
        )
        check("旧密码失效", r.status_code == 401, f"status={r.status_code}")

    print("== 4. 邮箱验证 token 流程 ==")
    await cleanup_user()
    async with async_session() as session:
        session.add(
            User(email=EMAIL, password_hash=hash_password(PASSWORD), is_verified=False)
        )
        await session.commit()

    async with httpx.AsyncClient() as c:
        r = await c.post(
            f"{API}/api/auth/login", json={"email": EMAIL, "password": PASSWORD}
        )
        check("未验证登录被拒 403", r.status_code == 403, f"status={r.status_code}")

        token = await set_user_token("verify")
        r = await c.post(f"{API}/api/auth/verify", json={"token": token})
        check("邮箱验证成功", r.status_code == 200, r.text)

        r = await c.post(
            f"{API}/api/auth/login", json={"email": EMAIL, "password": PASSWORD}
        )
        check("验证后可登录", r.status_code == 200, r.text)

        r = await c.post(f"{API}/api/auth/verify", json={"token": token})
        check("验证 token 不可复用", r.status_code == 400, f"status={r.status_code}")

    print("== 5. 密码重置 token 流程 ==")
    token = await set_user_token("reset")
    async with httpx.AsyncClient() as c:
        r = await c.post(
            f"{API}/api/auth/reset",
            json={"token": token, "new_password": NEW_PASSWORD},
        )
        check("重置密码成功", r.status_code == 200, r.text)

        r = await c.post(
            f"{API}/api/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD}
        )
        check("重置后新密码可登录", r.status_code == 200, r.text)

        r = await c.post(
            f"{API}/api/auth/reset",
            json={"token": token, "new_password": secrets.token_urlsafe(10)},
        )
        check("重置 token 不可复用", r.status_code == 400, f"status={r.status_code}")

    print("== 6. 清理 ==")
    await cleanup_user()
    print("  ok")

    print(f"\n结果: {_passed} 通过, {_failed} 失败")
    sys.exit(1 if _failed else 0)


if __name__ == "__main__":
    asyncio.run(main())
