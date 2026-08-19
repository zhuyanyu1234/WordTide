"""应用配置：从环境变量读取，未设置时使用默认值（见技术设计文档 §3）。"""

import os

# 数据库连接串（SQLAlchemy async + asyncpg）
# 必须设置 DB_URL 环境变量，不再提供硬编码默认值
DB_URL: str = os.environ["DB_URL"]

# LLM（OpenAI 兼容接口），可选；未配置时调用方应优雅降级
LLM_BASE_URL: str | None = os.getenv("LLM_BASE_URL")
LLM_API_KEY: str | None = os.getenv("LLM_API_KEY")
LLM_MODEL: str | None = os.getenv("LLM_MODEL")

# 翻译兜底 API，可选；无 Key 时自动跳过（见技术设计文档 §2）
TRANSLATE_API_KEY: str | None = os.getenv("TRANSLATE_API_KEY")
