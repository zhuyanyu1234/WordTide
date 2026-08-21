"""一次性脚本：给 backend/.env 写入随机 JWT_SECRET（幂等，已有则跳过）。"""
import re
import secrets
from pathlib import Path

from dotenv import load_dotenv

ENV_PATH = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(ENV_PATH)

import os

if os.getenv("JWT_SECRET", "").strip():
    print("JWT_SECRET 已存在，跳过")
else:
    secret = secrets.token_hex(32)
    text = ENV_PATH.read_text()
    text = re.sub(r"^JWT_SECRET=\s*$", f"JWT_SECRET={secret}", text, flags=re.M)
    ENV_PATH.write_text(text)
    print(f"JWT_SECRET 已写入（{len(secret)} 字符）")
