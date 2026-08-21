# 词汐 WordTide

让每个单词随记忆的潮汐，在最好的时刻归来。

基于 FSRS 记忆算法的个人单词学习应用：两键两段式刷卡评分，困难词自动拼写强化与 AI 造句，复习间隔由算法自动调度。

## 功能

- **刷卡学习**：两键评分（忘记 / 记得），FSRS 自动安排下次复习时间
- **AI 造句**：为单词造句，LLM 判句给分（可配 DeepSeek / OpenAI / 本地 Ollama；未配置时降级为本地规则评估）
- **拼写测试**：看释义拼英文，已学词优先，可写回复习计划
- **快速浏览**：按词序翻阅整本词书，不影响复习进度，自动记忆浏览位置
- **数据面板**：今日新学 / 待复习 / 连续打卡 / 词书进度；待复习 > 0 时"继续学习"按钮红点提醒
- **词书管理**：导入自定义词书（一行一词最稳），内置 BNC/COCA 高频 3000 词书

## 环境要求

| 依赖 | 版本 | 说明 |
|------|------|------|
| Docker + Docker Compose | 任意近期版本 | 跑 PostgreSQL 16 容器 |
| Python | ≥ 3.12 | 后端运行时 |
| [uv](https://docs.astral.sh/uv/) | 任意近期版本 | 后端依赖管理（自动安装依赖） |
| Node.js + [pnpm](https://pnpm.io/) | Node ≥ 20 | 前端构建 |

## 首次启动

```bash
# 1. 起数据库（docker compose，容器名 wordtide-db，端口 5432）
make db

# 2. 应用数据库迁移（建 8 张表 + 索引）
make migrate

# 3. 下载并导入 ECDICT 词库（首次约 10 分钟；磁盘紧可先用 mini 版）
make ecdict

# 4. 灌入内置高频词书（3000 词）
make seed

# 5. 并行起前后端：API @ :8000 + Web @ :3000
make dev
```

打开 http://localhost:3000 即可开始学习。

> `make ecdict` 会将词库导入 PG 的 `ecdict` 表，为导入的单词补全释义；`make seed` 灌入内置词书。两步顺序不可颠倒。

## make 命令一览

| 命令 | 作用 |
|------|------|
| `make db` | 起 PostgreSQL 16 容器（docker compose up -d） |
| `make migrate` | 应用数据库迁移（alembic upgrade head） |
| `make ecdict` | 下载并导入 ECDICT 词库到 PG |
| `make seed` | 灌入内置高频词书（3000 词） |
| `make api` | 单独起后端 API（FastAPI @ :8000，热重载） |
| `make web` | 单独起前端（Next.js @ :3000） |
| `make dev` | 并行起前后端（日志：`/tmp/wt-api.log`、`/tmp/wt-web.log`） |
| `make backup` | pg_dump 导出数据库到 `backups/`（gzip，保留最近 20 份） |

## 数据库配置

docker compose 默认账号 `wordtide` / 密码 `wordtide` / 库名 `wordtide`（可在仓库根目录 `.env` 里改 `POSTGRES_USER` / `POSTGRES_PASSWORD`）。

后端连接串在 `backend/.env`：

```bash
DB_URL=postgresql+asyncpg://wordtide:wordtide@localhost:5432/wordtide
```

改了 compose 的账号密码后，记得同步改这里。

## LLM 配置（AI 造句判句）

编辑 `backend/.env`，填入任意 OpenAI 兼容接口后重启后端生效；**三项都不填则自动降级为本地规则评估**，应用完全可用。

```bash
LLM_BASE_URL=...   # 接口地址
LLM_API_KEY=...    # 密钥
LLM_MODEL=...      # 模型名
```

DeepSeek 示例（推荐）：

```bash
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_API_KEY=sk-xxxxxxxx
LLM_MODEL=deepseek-chat
```

OpenAI 示例：

```bash
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=sk-xxxxxxxx
LLM_MODEL=gpt-4o-mini
```

本地 Ollama 示例（`172.19.80.1` 换成你的宿主机地址）：

```bash
LLM_BASE_URL=http://172.19.80.1:11434/v1
LLM_API_KEY=ollama
LLM_MODEL=qwen3.5:2b
# 小模型建议关闭 thinking，避免推理 token 耗尽输出
LLM_THINK=false
```

可选：`TRANSLATE_API_KEY`（翻译兜底 API，不填自动跳过）。

## 备份与恢复

```bash
make backup   # 导出到 backups/wordtide-YYYYMMDD-HHMMSS.sql.gz，保留最近 20 份
```

脚本自动探测 PG 容器（`wordtide-db` 或任意映射 5432 端口的容器）。恢复：

```bash
docker exec -i wordtide-db psql -U wordtide -d wordtide < <(gunzip -c backups/wordtide-XXXX.sql.gz)
```

## 目录结构

```
WordTide/
├── backend/          # FastAPI + SQLAlchemy(async) + FSRS + alembic
│   ├── app/          # 路由、模型、schema
│   └── scripts/      # ecdict 导入、内置词书 seed
├── frontend/         # Next.js (App Router) + Tailwind + framer-motion
├── docs/             # 需求文档、技术设计、TODO
├── scripts/          # 备份脚本
├── data/             # ECDICT 下载缓存
└── backups/          # pg_dump 备份产物
```
