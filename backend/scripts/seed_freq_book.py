"""灌入内置 BNC/COCA 高频3000词书（W2 · make seed）。
用法: cd backend && uv run python -m scripts.seed_freq_book
"""
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# 显式加载 backend/.env（脚本可能从仓库根目录运行，裸 load_dotenv() 找不到）
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from sqlalchemy import select, func

from app.config import DB_URL
from app.database import async_session
from app.models import Setting, Wordbook, Word
from app.ecdict import backfill_wordbook

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "bnc_coca_top3000.txt"
BOOK_NAME = "BNC/COCA 高频3000"

async def seed():
    # 1. 检查是否已存在
    async with async_session() as session:
        result = await session.execute(
            select(Wordbook).where(Wordbook.name == BOOK_NAME, Wordbook.is_builtin.is_(True))
        )
        existing = result.scalar_one_or_none()
        if existing:
            print(f">> 词书 '{BOOK_NAME}' 已存在 (id={existing.id})，跳过建书")
            book_id = existing.id
        else:
            book = Wordbook(name=BOOK_NAME, is_builtin=True, user_id=1)
            session.add(book)
            await session.flush()
            book_id = book.id
            await session.commit()
            print(f">> 已创建内置词书 '{BOOK_NAME}' (id={book_id})")
        # 内置书设为游客（user_id=1）的当前词书
        setting = await session.get(Setting, 1)
        if setting is None:
            session.add(Setting(user_id=1, current_book_id=book_id))
        elif setting.current_book_id is None:
            setting.current_book_id = book_id
        await session.commit()

    # 2. 检查是否已有单词
    async with async_session() as session:
        count = await session.scalar(
            select(func.count()).select_from(Word).where(Word.wordbook_id == book_id)
        )
        if count and count > 0:
            print(f">> 词书已有 {count} 词，跳过插入")
            return

    # 3. 读取词频文件
    words = [line.strip().lower() for line in DATA_FILE.read_text().splitlines() if line.strip()]
    words = list(dict.fromkeys(words))  # 去重保序
    print(f">> 读取 {len(words)} 个单词")

    # 4. 批量插入
    async with async_session() as session:
        batch_size = 500
        for i in range(0, len(words), batch_size):
            batch = words[i:i+batch_size]
            for j, w in enumerate(batch):
                word = Word(wordbook_id=book_id, position=i+j+1, headword=w, filled=False)
                session.add(word)
            await session.commit()
            print(f">> 已插入 {min(i+batch_size, len(words))}/{len(words)}")

    # 5. ECDICT 回填
    print(">> 开始 ECDICT 回填...")
    async with async_session() as session:
        result = await backfill_wordbook(session, book_id)
        print(f">> 回填完成: filled={result['filled']}, pending={result['pending']}")

    print(">> 完成！")

if __name__ == "__main__":
    asyncio.run(seed())