"""应用配置：从环境变量读取，未设置时使用默认值（见技术设计文档 §3）。"""

import logging
import os
import secrets

_log = logging.getLogger("wordtide.config")

# 数据库连接串（SQLAlchemy async + asyncpg）
# 必须设置 DB_URL 环境变量，不再提供硬编码默认值
DB_URL: str = os.environ["DB_URL"]

# LLM（OpenAI 兼容接口），可选；未配置时调用方应优雅降级
LLM_BASE_URL: str | None = os.getenv("LLM_BASE_URL")
LLM_API_KEY: str | None = os.getenv("LLM_API_KEY")
LLM_MODEL: str | None = os.getenv("LLM_MODEL")

# 关闭 LLM thinking 推理过程（仅 Ollama：改走原生 /api/chat 并传 think=false；
# Ollama 的 OpenAI 兼容端点会忽略 think 参数，推理 token 会耗尽输出导致 content 为空）
LLM_THINK_OFF: bool = os.getenv("LLM_THINK", "").strip().lower() in ("0", "false", "off", "no")

# 翻译兜底 API，可选；无 Key 时自动跳过（见技术设计文档 §2）
TRANSLATE_API_KEY: str | None = os.getenv("TRANSLATE_API_KEY")

# ── 账号体系（P2）─────────────────────────────────────

# JWT 签名密钥：必须设置，否则用随机临时密钥（重启后登录态全失效）
_jwt_secret = os.getenv("JWT_SECRET", "").strip()
if not _jwt_secret:
    _jwt_secret = secrets.token_hex(32)
    _log.warning("JWT_SECRET 未设置，已生成临时密钥——重启后所有登录态将失效")
JWT_SECRET: str = _jwt_secret
JWT_EXPIRE_DAYS: int = int(os.getenv("JWT_EXPIRE_DAYS", "30"))

# SMTP 发信（QQ 邮箱授权码等）；三项不全时注册/找回密码自动关闭
SMTP_HOST: str | None = os.getenv("SMTP_HOST")
SMTP_PORT: int = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER: str | None = os.getenv("SMTP_USER")
SMTP_PASS: str | None = os.getenv("SMTP_PASS")
SMTP_FROM: str | None = os.getenv("SMTP_FROM") or os.getenv("SMTP_USER")

# 邮件里链接到的前端地址（验证/重置链接拼这个前缀）
FRONTEND_BASE_URL: str = os.getenv("FRONTEND_BASE_URL", "http://localhost:3000")

# 登录 Cookie 的 Secure 标志：本地 HTTP 开发保持关闭；HTTPS 部署时设 COOKIE_SECURE=true
COOKIE_SECURE: bool = os.getenv("COOKIE_SECURE", "").strip().lower() in (
    "1",
    "true",
    "yes",
    "on",
)

# CORS 允许的源（生产填真实前端域名，逗号分隔）；默认本地开发
_allowed_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]
ALLOWED_ORIGINS: list[str] = _allowed_origins or ["http://localhost:3000"]

# 登录 Cookie 的 Domain：同域部署留空（host-only 即可）；跨子域（frontend 与 api 不同子域）时填 .your-domain.com
COOKIE_DOMAIN: str | None = os.getenv("COOKIE_DOMAIN") or None


def smtp_available() -> bool:
    return bool(SMTP_HOST and SMTP_USER and SMTP_PASS)
