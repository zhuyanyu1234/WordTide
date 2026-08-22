"""词表导入服务 — TXT/CSV/JSON 解析 + 去重 + 异步任务管理。

对应技术设计文档 §7.1 / §7.5。
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import AsyncGenerator

import chardet
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ecdict import backfill_wordbook
from app.models import Card, Word, Wordbook


# ── 导入任务状态 ──────────────────────────────────────


@dataclass
class ImportTask:
    task_id: str
    wordbook_id: int
    user_id: int = 0  # 发起者，进度查询时校验归属
    status: str = "running"  # running / done / failed
    total: int = 0
    done: int = 0
    filled: int = 0
    pending: int = 0
    error: str | None = None
    _finished_at: float | None = field(default=None)  # 任务结束时间戳（monotonic），用于 TTL 清理


_tasks: dict[str, ImportTask] = {}


def get_task(task_id: str) -> ImportTask | None:
    return _tasks.get(task_id)


# ── 文件解析 ──────────────────────────────────────────


def _decode(raw: bytes) -> str:
    """检测编码并解码文件内容。"""
    detected = chardet.detect(raw)
    encoding = detected.get("encoding", "utf-8") or "utf-8"
    try:
        return raw.decode(encoding)
    except (UnicodeDecodeError, LookupError):
        return raw.decode("utf-8", errors="replace")


def parse_txt(content: str) -> list[dict]:
    """解析 TXT 格式：一行一条。
    支持: word | word|释义 | word|例句|释义
    分隔符: | : -
    """
    results = []
    for line in content.splitlines():
        line = line.strip()
        if not line:
            continue

        parts = None
        for sep in ["|", ":"]:
            if sep in line:
                parts = [p.strip() for p in line.split(sep)]
                break

        # 支持 " - "（带空格的短横线）分隔：word - 释义 / word - 例句 - 释义。
        # 只匹配带空格的 " - "，避免把 well-known 这类连字符单词误拆。
        if parts is None and " - " in line:
            parts = [p.strip() for p in line.split(" - ")]

        if parts and len(parts) >= 2:
            word = parts[0]
            definition = parts[-1] if len(parts) == 2 else parts[2]
            sentence = parts[1] if len(parts) == 3 else None
        else:
            # 纯单词行
            word = line.split()[0] if line.split() else line
            definition = None
            sentence = None

        if word:
            results.append({
                "word": word.lower().strip(),
                "sentence": sentence,
                "definition": definition,
            })
    return results


def parse_csv(content: str) -> list[dict]:
    """解析 CSV 格式。
    表头: word,sentence,definition|meaning
    无表头按列序: 1=单词 2=例句 3=释义
    """
    reader = csv.reader(io.StringIO(content))
    rows = list(reader)
    if not rows:
        return []

    # 检测是否有表头
    first_row = [c.strip().lower() for c in rows[0]]
    header_keywords = {"word", "单词", "sentence", "例句", "definition", "meaning", "释义"}
    has_header = any(k in first_row for k in header_keywords)

    results = []
    data_rows = rows[1:] if has_header else rows

    # 列索引映射
    if has_header:
        word_idx = next((i for i, h in enumerate(first_row) if h in ("word", "单词")), 0)
        sentence_idx = next((i for i, h in enumerate(first_row) if h in ("sentence", "例句")), 1)
        def_idx = next((i for i, h in enumerate(first_row) if h in ("definition", "meaning", "释义")), 2)
    else:
        word_idx, sentence_idx, def_idx = 0, 1, 2

    for row in data_rows:
        if not row or not any(c.strip() for c in row):
            continue
        word = row[word_idx].strip().lower() if word_idx < len(row) else ""
        sentence = row[sentence_idx].strip() if sentence_idx < len(row) else None
        definition = row[def_idx].strip() if def_idx < len(row) else None

        if word:
            results.append({
                "word": word,
                "sentence": sentence or None,
                "definition": definition or None,
            })
    return results


def parse_json(content: str) -> list[dict]:
    """解析 JSON 格式：[{"word":"...", "sentence":"...", "definition":"..."}]"""
    data = json.loads(content)
    if not isinstance(data, list):
        raise ValueError("JSON 顶层必须是数组")

    results = []
    for item in data:
        if not isinstance(item, dict):
            continue
        word = (item.get("word") or "").strip().lower()
        if not word:
            continue
        results.append({
            "word": word,
            "sentence": item.get("sentence"),
            "definition": item.get("definition") or item.get("meaning"),
        })
    return results


def parse_file(filename: str, raw: bytes) -> list[dict]:
    """根据文件扩展名选择解析器，返回统一格式。"""
    content = _decode(raw)
    suffix = Path(filename).suffix.lower()

    if suffix == ".csv":
        return parse_csv(content)
    elif suffix == ".json":
        return parse_json(content)
    else:
        # 默认当 TXT 处理
        return parse_txt(content)


# ── 导入执行 ──────────────────────────────────────────


async def run_import(
    session_factory,
    task_id: str,
    user_id: int,
    wordbook_id: int,
    entries: list[dict],
) -> None:
    """异步执行导入：去重 → 批量 INSERT words + cards → ECDICT 回填。"""
    task = _tasks.get(task_id)

    try:
        # 1. 查询词书内已存在的单词，过滤掉重复
        async with session_factory() as session:
            existing = await session.execute(
                select(Word.headword).where(Word.wordbook_id == wordbook_id)
            )
            existing_words = {row[0].lower() for row in existing.all()}

        seen: set[str] = set()
        unique: list[dict] = []
        for e in entries:
            w = e["word"]
            if w not in seen and w.lower() not in existing_words:
                seen.add(w)
                unique.append(e)

        if task:
            task.total = len(unique)
            task.done = 0

        # 2. 获取当前最大 position
        async with session_factory() as session:
            result = await session.execute(
                select(func.max(Word.position)).where(Word.wordbook_id == wordbook_id)
            )
            max_pos = result.scalar() or 0

        # 3. 批量插入 words + cards
        async with session_factory() as session:
            batch_size = 500
            for i in range(0, len(unique), batch_size):
                batch = unique[i : i + batch_size]
                words_to_add = []
                for j, entry in enumerate(batch):
                    # 用户文件自带的释义/例句直接入库，ECDICT 回填时只补空字段
                    word = Word(
                        wordbook_id=wordbook_id,
                        position=max_pos + i + j + 1,
                        headword=entry["word"],
                        definition_cn=entry.get("definition"),
                        example_en=entry.get("sentence"),
                        filled=False,
                    )
                    session.add(word)
                    words_to_add.append(word)

                await session.flush()  # 获取 word.id

                # 为每个 word 创建空卡片（归属导入者，而非默认的游客）
                for word in words_to_add:
                    card = Card(word_id=word.id, user_id=user_id)
                    session.add(card)

                await session.commit()

                if task:
                    task.done = min(i + batch_size, len(unique))

        # 4. ECDICT 回填
        async with session_factory() as session:
            result = await backfill_wordbook(session, wordbook_id)
            if task:
                task.filled = result["filled"]
                task.pending = result["pending"]
                task.status = "done"
                task._finished_at = time.monotonic()

    except Exception as e:
        if task:
            task.status = "failed"
            task.error = str(e)
            task._finished_at = time.monotonic()
        raise


# ── 便捷入口 ──────────────────────────────────────────


MAX_WORDS_PER_IMPORT = 50_000


def start_import(
    session_factory, user_id: int, wordbook_id: int, filename: str, raw: bytes
) -> str:
    """解析文件并启动异步导入任务。返回 task_id。"""
    # 清理已结束超过 10 分钟的任务，防止 _tasks 无限增长
    now = time.monotonic()
    for tid, t in list(_tasks.items()):
        if t.status != "running" and now - (t._finished_at or 0) > 600:
            del _tasks[tid]

    task_id = uuid.uuid4().hex[:12]
    _tasks[task_id] = ImportTask(
        task_id=task_id, user_id=user_id, wordbook_id=wordbook_id
    )

    try:
        entries = parse_file(filename, raw)
    except Exception as e:
        # 解析失败（如 JSON 格式错误）→ 标记任务失败，不让异常冒泡成 500
        _tasks[task_id].status = "failed"
        _tasks[task_id].error = f"解析失败: {e}"
        return task_id

    if not entries:
        _tasks[task_id].status = "failed"
        _tasks[task_id].error = "文件为空或格式不支持"
        return task_id

    if len(entries) > MAX_WORDS_PER_IMPORT:
        _tasks[task_id].status = "failed"
        _tasks[task_id].error = f"单文件最多 {MAX_WORDS_PER_IMPORT} 词，当前 {len(entries)} 词"
        return task_id

    asyncio.create_task(
        run_import(session_factory, task_id, user_id, wordbook_id, entries)
    )
    return task_id
