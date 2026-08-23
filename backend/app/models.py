"""SQLAlchemy 2.0 async 模型 —— 对应技术设计文档 §4.2 全部 8 张表。

cards 表字段与 py-fsrs 的 Card 数据类一一对应（state/due/stability/...），
读写直接互转，业务层不另造状态。
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class User(Base):
    """注册用户（P2 账号体系）。user_id=1 保留给游客（不入本表）。"""

    __tablename__ = "users"
    __table_args__ = (
        Index("idx_users_verify_token", "verify_token"),
        Index("idx_users_reset_token", "reset_token"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    email: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    nickname: Mapped[str | None] = mapped_column(Text)
    is_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # token 只存 SHA-256 哈希（DB 泄露不致待激活/待重置账号被接管）
    verify_token: Mapped[str | None] = mapped_column(Text)
    verify_token_expires: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reset_token: Mapped[str | None] = mapped_column(Text)
    reset_token_expires: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # 改密/重置后吊销此前签发的所有 JWT（iat 早于该时间的登录态失效）
    token_valid_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AppState(Base):
    """系统级 KV（游客重置日期等），与用户无关。"""

    __tablename__ = "app_state"

    key: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False)


class Wordbook(Base):
    __tablename__ = "wordbooks"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    is_builtin: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # is_current 已迁至 settings.current_book_id（共享词书下按用户隔离）
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Word(Base):
    __tablename__ = "words"
    __table_args__ = (
        UniqueConstraint("wordbook_id", "headword"),
        Index("idx_words_book_pos", "wordbook_id", "position"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    wordbook_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("wordbooks.id", ondelete="CASCADE"), nullable=False
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    headword: Mapped[str] = mapped_column(Text, nullable=False)
    phonetic: Mapped[str | None] = mapped_column(Text)
    definition_cn: Mapped[str | None] = mapped_column(Text)
    definition_en: Mapped[str | None] = mapped_column(Text)
    senses: Mapped[list[dict[str, str | list[str]]] | None] = mapped_column(JSON)
    example_en: Mapped[str | None] = mapped_column(Text)
    example_cn: Mapped[str | None] = mapped_column(Text)
    variants: Mapped[dict[str, str] | None] = mapped_column(JSON)
    filled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Card(Base):
    __tablename__ = "cards"
    __table_args__ = (
        UniqueConstraint("user_id", "word_id"),
        Index(
            "idx_cards_due",
            "user_id",
            "due",
            postgresql_where=text("suspended = FALSE"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    word_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("words.id", ondelete="CASCADE"), nullable=False
    )
    word: Mapped["Word"] = relationship("Word")
    state: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    # FSRS-6 学习步骤（Learning/Relearning 卡的进度，0 起；Review 后为 NULL）
    step: Mapped[int | None] = mapped_column(SmallInteger)
    due: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    stability: Mapped[float] = mapped_column(nullable=False, default=0.0)
    difficulty: Mapped[float] = mapped_column(nullable=False, default=0.0)
    elapsed_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    scheduled_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    lapses: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_review: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    suspended: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class ReviewLog(Base):
    __tablename__ = "review_logs"
    __table_args__ = (
        Index("idx_logs_time", "review_datetime"),
        Index("idx_logs_user", "user_id", "review_datetime"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    card_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("cards.id", ondelete="CASCADE"), nullable=False
    )
    rating: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    mode: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    # 复习耗时（毫秒，前端计时上报）；推荐记忆率计算需要
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    review_datetime: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    scheduled_datetime: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    elapsed_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class PendingWord(Base):
    __tablename__ = "pending_words"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    word_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("words.id", ondelete="CASCADE"), nullable=False
    )
    retries: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text)


class Sentence(Base):
    __tablename__ = "sentences"
    __table_args__ = (Index("idx_sentences_time", "user_id", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    word_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("words.id", ondelete="CASCADE"), nullable=False
    )
    sentence: Mapped[str] = mapped_column(Text, nullable=False)
    grade: Mapped[int | None] = mapped_column(SmallInteger)
    comment: Mapped[str | None] = mapped_column(Text)
    translation: Mapped[str | None] = mapped_column(Text)
    model: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Setting(Base):
    __tablename__ = "settings"

    user_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, default=1)
    theme: Mapped[str] = mapped_column(Text, nullable=False, default="system")
    sentence_mode: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    push_spell: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    show_phonetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # 期望记忆率（0.80-0.95）：立即影响全部复习间隔，不依赖训练
    desired_retention: Mapped[float] = mapped_column(
        nullable=False, default=0.9, server_default="0.9"
    )
    current_book_id: Mapped[int | None] = mapped_column(BigInteger)


class FsrsParams(Base):
    """FSRS 优化权重：每用户一行；user_id=0 为全局混合权重（回退层）。"""

    __tablename__ = "fsrs_params"

    user_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    parameters: Mapped[list] = mapped_column(JSON, nullable=False)  # 21 维
    review_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    train_loss: Mapped[float | None] = mapped_column(nullable=True)
    status: Mapped[str] = mapped_column(
        Text, nullable=False, default="ok"
    )  # ok/failed/insufficient
    message: Mapped[str | None] = mapped_column(Text)
    # compute_optimal_retention 的推荐记忆率（需带耗时的日志积累后才可用）
    recommended_retention: Mapped[float | None] = mapped_column(nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Ecdict(Base):
    __tablename__ = "ecdict"
    __table_args__ = (Index("idx_ecdict_word_lower", text("lower(word)")),)

    word: Mapped[str] = mapped_column(Text, primary_key=True)
    phonetic: Mapped[str | None] = mapped_column(Text)
    definition: Mapped[str | None] = mapped_column(Text)
    translation: Mapped[str | None] = mapped_column(Text)
    pos: Mapped[str | None] = mapped_column(Text)
    exchange: Mapped[str | None] = mapped_column(Text)
    tag: Mapped[str | None] = mapped_column(Text)
    bnc: Mapped[int | None] = mapped_column(Integer)
    frq: Mapped[int | None] = mapped_column(Integer)