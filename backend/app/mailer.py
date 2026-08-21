"""SMTP 发信（QQ 邮箱授权码等）。

config.smtp_available() 为 False 时调用方应直接关闭注册/找回入口，
不发信不报错（学生自部署可能暂时没配）。
"""

from email.message import EmailMessage

import aiosmtplib

from app.config import (
    FRONTEND_BASE_URL,
    SMTP_FROM,
    SMTP_HOST,
    SMTP_PASS,
    SMTP_PORT,
    SMTP_USER,
    smtp_available,
)

APP_NAME = "词汐 WordTide"


async def _send(to: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"] = f"{APP_NAME} <{SMTP_FROM}>"
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)

    await aiosmtplib.send(
        msg,
        hostname=SMTP_HOST,
        port=SMTP_PORT,
        username=SMTP_USER,
        password=SMTP_PASS,
        use_tls=SMTP_PORT == 465,
        start_tls=SMTP_PORT != 465,
        timeout=15,
    )


async def send_verification_email(to: str, token: str) -> None:
    link = f"{FRONTEND_BASE_URL}/verify?token={token}"
    await _send(
        to,
        f"【{APP_NAME}】请验证你的邮箱",
        f"欢迎注册 {APP_NAME}！\n\n"
        f"请点击下面的链接完成邮箱验证（24 小时内有效）：\n{link}\n\n"
        f"如果这不是你本人的操作，请忽略本邮件。",
    )


async def send_reset_email(to: str, token: str) -> None:
    link = f"{FRONTEND_BASE_URL}/reset?token={token}"
    await _send(
        to,
        f"【{APP_NAME}】重置密码",
        f"你正在重置 {APP_NAME} 账号密码。\n\n"
        f"请点击下面的链接设置新密码（1 小时内有效）：\n{link}\n\n"
        f"如果这不是你本人的操作，请忽略本邮件，密码不会变更。",
    )


__all__ = [
    "smtp_available",
    "send_verification_email",
    "send_reset_email",
]
