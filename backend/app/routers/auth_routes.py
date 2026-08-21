"""账号路由 — /api/auth/*。

注册（邮箱验证激活）→ 登录（JWT httpOnly Cookie）→ 登出 / me / 改密 / 找回。
SMTP 未配置时注册与找回入口自动关闭（503）。
"""

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import mailer
from app.config import JWT_EXPIRE_DAYS, smtp_available
from app.database import get_session
from app.models import User
from app.schemas import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    MeOut,
    RegisterRequest,
    ResetPasswordRequest,
    VerifyRequest,
)
from app.security import (
    COOKIE_NAME,
    Requester,
    get_requester,
    hash_password,
    issue_jwt,
    new_token,
    require_user,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=JWT_EXPIRE_DAYS * 86400,
        httponly=True,
        samesite="lax",
        path="/",
    )


async def _load_user_by_email(session: AsyncSession, email: str) -> User | None:
    return await session.scalar(select(User).where(User.email == email.lower()))


@router.post("/register", status_code=201)
async def register(
    body: RegisterRequest,
    response: Response,
    session: AsyncSession = Depends(get_session),
):
    """注册：发验证邮件到邮箱，激活后才能登录。SMTP 未配置 → 503。"""
    if not smtp_available():
        raise HTTPException(
            status_code=503,
            detail="注册暂未开放：服务器未配置邮件服务，请联系管理员",
        )
    email = body.email.lower()
    existing = await _load_user_by_email(session, email)
    if existing is not None and existing.is_verified:
        raise HTTPException(status_code=409, detail="该邮箱已注册，请直接登录")

    token, expires = new_token("verify")
    if existing is None:
        user = User(
            email=email,
            password_hash=hash_password(body.password),
            verify_token=token,
            verify_token_expires=expires,
        )
        session.add(user)
    else:  # 注册过但未验证 → 刷新 token 重发，密码以最新一次为准
        existing.password_hash = hash_password(body.password)
        existing.verify_token = token
        existing.verify_token_expires = expires
    await session.commit()

    try:
        await mailer.send_verification_email(email, token)
    except Exception:
        raise HTTPException(
            status_code=502, detail="验证邮件发送失败，请稍后重试或联系管理员"
        )
    return {"message": "注册成功，请到邮箱点击验证链接激活账号"}


@router.post("/verify")
async def verify_email(
    body: VerifyRequest, session: AsyncSession = Depends(get_session)
):
    """邮箱验证：点邮件里的链接（前端 /verify?token=xxx 调这里）。"""
    user = await session.scalar(select(User).where(User.verify_token == body.token))
    if user is None:
        raise HTTPException(status_code=400, detail="验证链接无效或已使用")
    if (
        user.verify_token_expires is None
        or user.verify_token_expires < datetime.now(timezone.utc)
    ):
        raise HTTPException(status_code=400, detail="验证链接已过期，请重新注册")
    user.is_verified = True
    user.verify_token = None
    user.verify_token_expires = None
    await session.commit()
    return {"message": "邮箱验证成功，现在可以登录了"}


@router.post("/login")
async def login(
    body: LoginRequest,
    response: Response,
    session: AsyncSession = Depends(get_session),
):
    """登录成功 → 下发 httpOnly Cookie（30 天）。未验证 / 密码错分错误提示。"""
    user = await _load_user_by_email(session, body.email)
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="邮箱或密码错误")
    if not user.is_verified:
        raise HTTPException(status_code=403, detail="邮箱未验证，请先去邮箱点击验证链接")
    _set_auth_cookie(response, issue_jwt(user.id))
    return {"message": "登录成功", "nickname": user.nickname or user.email}


@router.post("/logout")
async def logout(response: Response):
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"message": "已退出登录"}


@router.get("/me", response_model=MeOut)
async def me(requester: Annotated[Requester, Depends(get_requester)]):
    return MeOut(is_guest=requester.is_guest, email=requester.email, nickname=requester.nickname)


@router.post("/password")
async def change_password(
    body: ChangePasswordRequest,
    requester: Annotated[Requester, Depends(require_user)],
    session: AsyncSession = Depends(get_session),
):
    """登录后修改密码。"""
    user = await session.get(User, requester.user_id)
    if user is None or not verify_password(body.old_password, user.password_hash):
        raise HTTPException(status_code=400, detail="当前密码不正确")
    user.password_hash = hash_password(body.new_password)
    await session.commit()
    return {"message": "密码已修改"}


@router.post("/forgot")
async def forgot_password(
    body: ForgotPasswordRequest, session: AsyncSession = Depends(get_session)
):
    """忘记密码：发重置邮件。无论邮箱是否存在都返回 200（防枚举）。"""
    if not smtp_available():
        raise HTTPException(
            status_code=503,
            detail="找回密码暂未开放：服务器未配置邮件服务",
        )
    user = await _load_user_by_email(session, body.email)
    if user is not None and user.is_verified:
        token, expires = new_token("reset")
        user.reset_token = token
        user.reset_token_expires = expires
        await session.commit()
        try:
            await mailer.send_reset_email(user.email, token)
        except Exception:
            raise HTTPException(status_code=502, detail="邮件发送失败，请稍后重试")
    return {"message": "如果该邮箱已注册，重置邮件已发出，请查收"}


@router.post("/reset")
async def reset_password(
    body: ResetPasswordRequest, session: AsyncSession = Depends(get_session)
):
    """用邮件里的 token 设置新密码。"""
    user = await session.scalar(select(User).where(User.reset_token == body.token))
    if user is None:
        raise HTTPException(status_code=400, detail="重置链接无效或已使用")
    if (
        user.reset_token_expires is None
        or user.reset_token_expires < datetime.now(timezone.utc)
    ):
        raise HTTPException(status_code=400, detail="重置链接已过期，请重新申请")
    user.password_hash = hash_password(body.new_password)
    user.reset_token = None
    user.reset_token_expires = None
    await session.commit()
    return {"message": "密码已重置，请用新密码登录"}
