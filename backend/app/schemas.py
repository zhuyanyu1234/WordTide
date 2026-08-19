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
