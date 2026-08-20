"""导入 ECDICT SQLite 词典库到 PostgreSQL ecdict 表（W1 · 数据准备）。

数据源: data/stardict.db（从 ecdict-sqlite-28.zip 解压，340 万词）。
目标表: ecdict（技术文档 §4.2），word 为主键。

用法（backend 目录）:
    uv run python scripts/import_ecdict.py
"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

import asyncpg

# 确保 backend 目录在 sys.path 中，以便导入 app.config
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# 显式加载 backend/.env（脚本可能从仓库根目录经 make ecdict 运行，裸 load_dotenv() 找不到）
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from app.config import DB_URL


def _asyncpg_dsn(url: str) -> str:
    """把 SQLAlchemy 式 DSN (postgresql+asyncpg://...) 转为 asyncpg 原生 DSN (postgresql://...)。"""
    return url.replace("+asyncpg", "")

BACKEND_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BACKEND_DIR.parent / "data" / "stardict.db"

DDL = """
CREATE TABLE IF NOT EXISTS ecdict (
    word        TEXT PRIMARY KEY,
    phonetic    TEXT,
    definition  TEXT,
    translation TEXT,
    pos         TEXT,
    exchange    TEXT,
    tag         TEXT,
    bnc         INT,
    frq         INT
);
CREATE INDEX IF NOT EXISTS idx_ecdict_word_lower ON ecdict (lower(word));
"""

BATCH = 100_000


async def main() -> None:
    conn = await asyncpg.connect(_asyncpg_dsn(DB_URL))
    await conn.execute(DDL)
    await conn.execute("TRUNCATE TABLE ecdict")
    print(">> ecdict 表已清空并就绪")

    src = sqlite3.connect(DB_PATH)
    cur = src.execute(
        "SELECT word, phonetic, definition, translation, pos, exchange, tag, bnc, frq FROM stardict"
    )
    total = 0
    while True:
        rows = cur.fetchmany(BATCH)
        if not rows:
            break
        records = [
            (w, ph, d, t, p, ex, tag, int(b) if b else None, int(f) if f else None)
            for w, ph, d, t, p, ex, tag, b, f in rows
        ]
        await conn.copy_records_to_table(
            "ecdict", records=records, columns=("word", "phonetic", "definition", "translation", "pos", "exchange", "tag", "bnc", "frq")
        )
        total += len(records)
        print(f">> 已导入 {total:,} 行")
    src.close()

    count = await conn.fetchval("SELECT COUNT(*) FROM ecdict")
    print(f">> 完成！ecdict 共 {count:,} 行")
    await conn.close()


if __name__ == "__main__":
    import asyncio

    asyncio.run(main())