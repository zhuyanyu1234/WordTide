"""下载 ECDICT SQLite 词库（W1 · 数据准备）。

用法（在 backend 目录）:
    uv run python scripts/download_ecdict.py

下载 ecdict-sqlite-28.zip 并解压到 backend/data/stardict.db（已被 .gitignore 排除）。
"""

from __future__ import annotations

import sys
import urllib.request
import zipfile
from pathlib import Path

ECDICT_SQLITE_URL = "https://github.com/skywind3000/ECDICT/releases/download/1.0.28/ecdict-sqlite-28.zip"

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DEFAULT_DB = DATA_DIR / "stardict.db"


def download_and_extract(url: str, dest_db: Path) -> None:
    dest_db.parent.mkdir(parents=True, exist_ok=True)
    zip_path = dest_db.with_suffix(".zip")
    tmp = zip_path.with_suffix(zip_path.suffix + ".part")

    print(f">> 下载 {url}")
    print(f">> 目标 {zip_path}")
    try:
        urllib.request.urlretrieve(url, tmp)
    except Exception as e:
        tmp.unlink(missing_ok=True)
        raise SystemExit(f"下载失败: {e}")

    size = tmp.stat().st_size
    if size < 1_000_000:
        tmp.unlink()
        raise SystemExit(f"下载文件过小({size}B)，疑似非 zip 内容，已删除")
    tmp.rename(zip_path)
    print(f">> 下载完成: {size / 1024 / 1024:.1f} MB")

    print(">> 解压中...")
    with zipfile.ZipFile(zip_path, "r") as zf:
        # 找到 stardict.db（可能在子目录中）
        matches = [n for n in zf.namelist() if n.endswith("stardict.db")]
        if not matches:
            raise SystemExit("zip 中未找到 stardict.db")
        zf.extract(matches[0], DATA_DIR)
        extracted = DATA_DIR / matches[0]
        if extracted != dest_db:
            extracted.rename(dest_db)

    zip_path.unlink()
    print(f">> 解压完成: {dest_db}")


def main() -> int:
    download_and_extract(ECDICT_SQLITE_URL, DEFAULT_DB)
    return 0


if __name__ == "__main__":
    sys.exit(main())
