"""账号安全基础件：bcrypt 密码哈希、JWT 签发/校验、请求者身份依赖。

请求者模型（Requester）：
- 登录用户：JWT Cookie 有效 → user_id 来自 users 表，is_guest=False
- 游客：无 Cookie / Cookie 过期 → user_id=GUEST_USER_ID(1)，is_guest=True
所有业务路由经 get_requester 取身份；需登录的路由（导入/改密等）用 require_user。
"""

import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Annotated

import bcrypt
import jwt
from fastapi import Cookie, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import JWT_EXPIRE_DAYS, JWT_SECRET
from app.constants import GUEST_USER_ID
from app.database import get_session
from app.models import User

COOKIE_NAME = "wt_token"

_TOKEN_TTL = {"verify": timedelta(hours=24), "reset": timedelta(hours=1)}


# ── 密码 ──────────────────────────────────────────────

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("ascii"))
    except ValueError:
        return False


# ── 邮箱验证 / 找回密码 token（非 JWT，一次性随机串） ──

def new_token(kind: str) -> tuple[str, datetime]:
    """返回 (token, 过期时间)。kind ∈ verify/reset。"""
    return secrets.token_urlsafe(32), datetime.now(timezone.utc) + _TOKEN_TTL[kind]


# ── JWT ───────────────────────────────────────────────

def issue_jwt(user_id: int) -> str:
    payload = {
        "sub": str(user_id),
        "exp": datetime.now(timezone.utc) + timedelta(days=JWT_EXPIRE_DAYS),
        "iat": datetime.now(timezone.utc),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def _decode_jwt(token: str) -> int | None:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        return int(payload["sub"])
    except (jwt.InvalidTokenError, KeyError, ValueError):
        return None


# ── 请求者依赖 ────────────────────────────────────────

@dataclass(frozen=True)
class Requester:
    user_id: int
    is_guest: bool
    email: str | None = None
    nickname: str | None = None


async def get_requester(
    wt_token: Annotated[str | None, Cookie()] = None,
    session: AsyncSession = Depends(get_session),
) -> Requester:
    """无有效登录态 → 游客；有效 → 登录用户。任何路由都可用。"""
    if wt_token and JWT_SECRET:
        user_id = _decode_jwt(wt_token)
        if user_id is not None and user_id != GUEST_USER_ID:
            user = await session.get(User, user_id)
            if user is not None and user.is_verified:
                return Requester(
                    user_id=user.id,
                    is_guest=False,
                    email=user.email,
                    nickname=user.nickname,
                )
    return Requester(user_id=GUEST_USER_ID, is_guest=True)


async def require_user(
    requester: Annotated[Requester, Depends(get_requester)],
) -> Requester:
    """需要登录的路由用（导入词书、改密码等）；游客 → 401。"""
    if requester.is_guest:
        raise HTTPException(status_code=401, detail="请先登录后操作")
    return requester
