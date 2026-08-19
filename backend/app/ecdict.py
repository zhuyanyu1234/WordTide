"""ECDICT 释义回填服务 — 对应技术设计文档 §7.2。

逐词查 ecdict 表，回填 words 表的 phonetic / definition_cn / definition_en /
senses / example_en / example_cn / variants，置 filled=True。
未命中的词写入 pending_words 表。
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Ecdict, PendingWord, Word


async def backfill_word(session: AsyncSession, word: Word) -> bool:
    """查询 ECDICT 并回填一个单词。返回是否成功填充。"""
    result = await session.execute(
        select(Ecdict).where(func.lower(Ecdict.word) == word.headword.lower())
    )
    entry = result.scalar_one_or_none()
    if entry is None:
        # 未命中 → 写 pending_words（幂等：已存在则跳过）
        existing = await session.execute(
            select(PendingWord).where(PendingWord.word_id == word.id)
        )
        if existing.scalar_one_or_none() is None:
            session.add(PendingWord(word_id=word.id))
        word.filled = False
        return False

    # 回填字段
    word.phonetic = entry.phonetic
    word.definition_en = entry.definition
    word.definition_cn = entry.translation

    # senses: 按换行拆分 translation → [{pos, meanings[]}]
    if entry.translation:
        senses = []
        for line in entry.translation.strip().split("\n"):
            line = line.strip()
            if not line:
                continue
            parts = line.split(".", 1)
            if len(parts) == 2 and parts[0].strip():
                pos = parts[0].strip() + "."
                meanings = [m.strip() for m in parts[1].split(",") if m.strip()]
            else:
                pos = ""
                meanings = [m.strip() for m in line.split(",") if m.strip()]
            if meanings:
                senses.append({"pos": pos, "meanings": meanings})
        word.senses = senses if senses else None
    else:
        word.senses = None

    # 例句：ECDICT 全量版例句有限，有则展示
    word.example_en = None
    word.example_cn = None

    # variants: 解析 exchange 字段 (d:xxx/i:xxx/3:xxx/p:xxx/...)
    if entry.exchange:
        variants = {}
        for part in entry.exchange.split("/"):
            part = part.strip()
            if ":" in part:
                k, v = part.split(":", 1)
                variants[k.strip()] = v.strip()
        word.variants = variants if variants else None
    else:
        word.variants = None

    word.filled = True
    return True


async def backfill_wordbook(session: AsyncSession, wordbook_id: int) -> dict:
    """批量回填词书内所有 filled=False 的单词。

    返回 {"filled": n, "pending": n}
    """
    result = await session.execute(
        select(Word).where(
            Word.wordbook_id == wordbook_id,
            Word.filled.is_(False),
        )
    )
    words = list(result.scalars().all())

    filled = 0
    pending = 0
    for word in words:
        ok = await backfill_word(session, word)
        if ok:
            filled += 1
        else:
            pending += 1

    await session.commit()
    return {"filled": filled, "pending": pending}
