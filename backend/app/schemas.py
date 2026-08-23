"""Pydantic 请求/响应模型 — 对应技术设计文档 §8 API 设计。"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


# ── 词书 ──────────────────────────────────────────────


class WordbookCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class WordbookUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    is_current: bool | None = None


class WordbookOut(BaseModel):
    id: int
    user_id: int
    name: str
    is_builtin: bool
    is_current: bool
    created_at: datetime
    word_count: int = 0
    filled_count: int = 0
    pending_count: int = 0

    model_config = {"from_attributes": True}


# ── 单词 ──────────────────────────────────────────────


class WordOut(BaseModel):
    id: int
    wordbook_id: int
    position: int
    headword: str
    phonetic: str | None = None
    definition_cn: str | None = None
    definition_en: str | None = None
    senses: list | None = None
    example_en: str | None = None
    example_cn: str | None = None
    variants: dict[str, str] | None = None
    filled: bool

    model_config = {"from_attributes": True}


# ── 导入 ──────────────────────────────────────────────


class ImportProgress(BaseModel):
    task_id: str
    status: Literal["running", "done", "failed"] = "running"
    total: int = 0
    done: int = 0
    filled: int = 0
    pending: int = 0
    error: str | None = None


# ── ECDICT 查询 ──────────────────────────────────────


class EcdictLookup(BaseModel):
    word: str
    phonetic: str | None = None
    definition: str | None = None
    translation: str | None = None
    pos: str | None = None
    exchange: str | None = None
    bnc: int | None = None
    frq: int | None = None


# ── 通用 ──────────────────────────────────────────────


class MessageOut(BaseModel):
    message: str


class PaginatedWords(BaseModel):
    items: list[WordOut]
    total: int
    page: int
    page_size: int


# ── Feed / Review ──────────────────────────────────────


class FSRSInfo(BaseModel):
    difficulty: float = 0.0
    stability: float = 0.0
    reps: int = 0
    lapses: int = 0
    retrievability: float = 0.0
    state: int = 0
    model_config = {"from_attributes": True}


class FeedCardOut(BaseModel):
    """单张卡片数据（GET /api/feed 返回）"""
    card_id: int
    word_id: int
    headword: str
    phonetic: str | None = None
    definition_cn: str | None = None
    senses: list[object] | None = None
    example_en: str | None = None
    example_cn: str | None = None
    variants: dict[str, str] | None = None
    is_new: bool = True
    early_review: bool = False
    spell: bool = False
    fsrs: FSRSInfo


class QueueInfo(BaseModel):
    due_remaining: int = 0
    new_remaining: int = 0


class FeedResponse(BaseModel):
    cards: list[FeedCardOut]
    queue_info: QueueInfo


class ReviewRequest(BaseModel):
    card_id: int
    rating: int = Field(ge=1, le=4, description="1=Again 2=Hard 3=Good 4=Easy")
    mode: int = Field(default=0, ge=0, le=2, description="0=刷卡 1=浏览 2=拼写")
    # 本次复习耗时（毫秒，前端计时上报），用于推荐记忆率计算
    duration_ms: int | None = Field(default=None, ge=0, le=600_000)


class ReviewResponse(BaseModel):
    card_id: int
    next_due: datetime
    state: int


# ── 设置 ──────────────────────────────────────────────


class SettingsOut(BaseModel):
    theme: str
    sentence_mode: bool
    push_spell: bool
    show_phonetic: bool
    desired_retention: float
    llm_available: bool


class SettingsUpdate(BaseModel):
    # 与前端 THEME_OPTIONS（浅色/深色/跟随系统）一致，拒绝任意字符串入库
    theme: Literal["system", "light", "dark"] | None = None
    sentence_mode: bool | None = None
    push_spell: bool | None = None
    show_phonetic: bool | None = None
    # 期望记忆率：立即改变全部复习间隔
    desired_retention: float | None = Field(default=None, ge=0.80, le=0.95)


# ── 快速浏览（F-BROWSE） ──────────────────────────────


class BrowseItem(BaseModel):
    """单条浏览词条（GET /api/browse 返回）— 纯读，不产生任何写操作。"""

    id: int
    wordbook_id: int
    position: int
    headword: str
    phonetic: str | None = None
    definition_cn: str | None = None
    senses: list | None = None
    example_en: str | None = None
    example_cn: str | None = None
    variants: dict[str, str] | None = None

    model_config = {"from_attributes": True}


class BrowseResponse(BaseModel):
    """游标分页响应：next_cursor 为下一页起点（position > cursor）。"""

    items: list[BrowseItem]
    next_cursor: int | None = None
    has_more: bool = False
    total: int = 0


# ── 拼写测试（F-SPELL） ────────────────────────────────


class SpellSessionItem(BaseModel):
    """单道拼写题（GET /api/spell/session 返回）。card_id 可空（无卡词用 word_id 即可）。"""

    word_id: int
    card_id: int | None = None
    headword: str
    phonetic: str | None = None
    definition_cn: str | None = None
    senses: list | None = None
    example_en: str | None = None
    example_cn: str | None = None
    variants: dict[str, str] | None = None


class SpellSessionResponse(BaseModel):
    items: list[SpellSessionItem]
    total: int = 0


class SpellCheckRequest(BaseModel):
    word_id: int
    answer: str = Field(min_length=1, max_length=200)
    writeback: bool = False


class SpellCheckResponse(BaseModel):
    correct: bool
    expected: str
    accepted: list[str]


# ── 造句 ──────────────────────────────────────────────


class SentenceEvaluateRequest(BaseModel):
    word_id: int
    sentence: str = Field(min_length=1, max_length=1000)


class SentenceEvaluation(BaseModel):
    sentence_id: int
    grade: int | None = None
    comment: str | None = None
    translation: str | None = None


class SentenceOut(BaseModel):
    """单条造句记录（GET /api/sentences 返回），headword/phonetic 从 Word 联表取。"""

    id: int
    word_id: int
    headword: str
    phonetic: str | None = None
    sentence: str
    grade: int | None = None
    comment: str | None = None
    translation: str | None = None
    model: str | None = None
    created_at: datetime


class SentenceListResponse(BaseModel):
    """造句列表响应：offset/limit 分页，has_more 表示是否还有下一页。"""

    items: list[SentenceOut]
    total: int
    has_more: bool


# ── 账号（P2 多用户）──────────────────────────────────

_EMAIL_RE = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class RegisterRequest(BaseModel):
    email: str = Field(pattern=_EMAIL_RE, max_length=200)
    password: str = Field(min_length=8, max_length=100)


class LoginRequest(BaseModel):
    email: str = Field(pattern=_EMAIL_RE, max_length=200)
    password: str = Field(min_length=1, max_length=100)


class VerifyRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(min_length=1, max_length=100)
    new_password: str = Field(min_length=8, max_length=100)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(pattern=_EMAIL_RE, max_length=200)


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    new_password: str = Field(min_length=8, max_length=100)


class MeOut(BaseModel):
    is_guest: bool
    email: str | None = None
    nickname: str | None = None
