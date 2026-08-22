# 词汐 WordTide · 技术细节文档

> 版本：v1.0 · 对应一期范围
> 配套文档：[需求文档](./requirements.md) · [TODO 列表](./TODO.md)

---

## 1. 总体架构

```text
┌─────────────────────────────┐        ┌──────────────────────────────┐
│  前端 Next.js 15 (App Router)│  HTTP  │  后端 FastAPI (Python 3.12)   │
│  localhost:3000              │ ─────► │  localhost:8000               │
│                              │  JSON  │                              │
│  · 主页(面板+词书)            │        │  · /api/wordbooks  词书管理    │
│  · /study    无限刷卡流       │        │  · /api/import     导入+补全   │
│  · /browse   快速浏览         │        │  · /api/feed       卡片流出队   │
│  · /spell    拼写测试         │        │  · /api/review     评分调度     │
│  · /wordbooks 词书管理        │        │  · /api/stats      统计        │
└─────────────────────────────┘        └──────────┬───────────────────┘
                                                  │ SQLAlchemy 2.0 (async)
                                       ┌──────────▼───────────────────┐
                                       │  PostgreSQL 16 (Docker)       │
                                       │  · 业务表 + ecdict 词典表      │
                                       └──────────────────────────────┘
                                                  │
                                       ┌──────────▼───────────────────┐
                                       │  py-fsrs 6.x (FSRS-6 算法)    │
                                       │  Scheduler / Card / Rating    │
                                       └──────────────────────────────┘
```

**职责一句话**：Next.js 负责"看"，FastAPI + py-fsrs 负责"算"，PostgreSQL 负责"记"。

---

## 2. 技术栈清单

| 层 | 选型 | 版本基线 | 说明 |
|----|------|---------|------|
| 前端框架 | Next.js (App Router) + React 19 | 15.x | TypeScript strict 模式 |
| UI 组件 | shadcn/ui + Tailwind CSS | 4.x / 3.x | 简约专注风，黑白灰 + 单强调色 |
| 动画 | Framer Motion | 11.x | 卡片滑出/进入动效 |
| 数据请求 | TanStack Query + ky | 5.x | 卡片预加载、导入进度轮询 |
| 后端框架 | FastAPI + Uvicorn | 0.11x+ | 异步，自动 OpenAPI 文档 |
| Python 包管理 | uv | 最新 | 锁定 Python 3.12 |
| 算法库 | **py-fsrs** | 6.x | `pip install fsrs`，FSRS-6 |
| ORM | SQLAlchemy 2.0 (async) + Alembic | 2.x | 异步引擎 asyncpg |
| 数据库 | PostgreSQL | 16 | Docker Compose 起，数据卷持久化 |
| 校验 | Pydantic v2 | 2.x | 请求/响应模型 |
| 词典数据 | ECDICT | 最新 CSV | ~340 万词，音标+中英释义+词形变化 |
| 翻译兜底 | 可选：火山/百度翻译 API | — | 无 Key 时自动跳过 |
| 本地开发 | docker compose + Makefile/just | — | 一键起全栈 |

> py-fsrs 6.x 要求 Python ≥3.10；6.0 起 Scheduler 默认参数升级为 FSRS-6（21 参数），自定义参数属进阶用法，一期直接用默认权重。

---

## 3. 项目目录结构

```text
wordtide/
├── docker-compose.yml          # PG 16 + (可选) pgAdmin
├── Makefile                    # dev / migrate / seed 等命令
├── backend/
│   ├── pyproject.toml          # uv 管理，依赖: fastapi fsrs sqlalchemy asyncpg ...
│   ├── alembic/                # 迁移
│   ├── app/
│   │   ├── main.py             # FastAPI 入口, CORS(localhost:3000)
│   │   ├── config.py           # 环境变量 (DB_URL, TRANSLATE_API_KEY, LLM_BASE_URL/KEY/MODEL 可选)
│   │   ├── models.py           # SQLAlchemy 模型
│   │   ├── schemas.py          # Pydantic 模型
│   │   ├── fsrs_service.py     # py-fsrs 封装 (评分/到卡状态)
│   │   ├── feed.py             # 无限流出队算法
│   │   ├── import_service.py   # TXT/CSV/JSON 解析 + 去重
│   │   ├── ecdict.py           # ECDICT 匹配 + 补全任务
│   │   ├── llm.py              # LLM 抽象层 (OpenAI 兼容, 判句/提示)
│   │   └── routers/
│   │       ├── wordbooks.py  feed.py  review.py  spell.py
│   │       ├── stats.py  sentences.py  settings.py
│   └── scripts/
│       ├── download_ecdict.py  # 下载 ecdict.csv
│       ├── import_ecdict.py    # CSV → PG ecdict 表 (COPY 批量)
│       └── seed_freq_book.py   # BNC/COCA 前3000 → 内置词书
├── frontend/
│   ├── package.json            # pnpm
│   ├── src/app/
│   │   ├── page.tsx            # 主页: 四宫格数据 + 当前词书 + CTA
│   │   ├── study/page.tsx      # 无限刷卡流(两键两段式)
│   │   ├── browse/page.tsx     # 快速浏览
│   │   ├── spell/page.tsx      # 拼写测试
│   │   ├── wordbooks/page.tsx  # 词书管理 + 导入
│   │   ├── sentences/page.tsx  # 我的造句
│   │   └── settings/page.tsx   # 设置(主题/造句/推送拼写/音标)
│   ├── src/components/
│   │   ├── WordCard.tsx        # 正面/答案面 + 两键(E/W · E/空格)
│   │   ├── SentencePanel.tsx   # 造句面板(提交/跳过/结果展示)
│   │   ├── FeedStream.tsx      # 无限流容器(预加载/手势)
│   │   ├── SpellInput.tsx
│   │   └── ImportPanel.tsx
│   └── src/lib/api.ts          # 类型安全的 API 客户端
└── docs/                       # 本三份文档
```

---

## 4. 数据库设计

### 4.1 ER 关系

```text
users (P2 注册账号；id=1 预留游客，游客不入本表)
   │ user_id（cards / review_logs / sentences / settings / wordbooks 自建书均按用户隔离）
   ▼
wordbooks 1 ──── n words 1 ──── 1 cards 1 ──── n review_logs
                    │                              │
                    └──── n sentences          settings (每用户一行)
pending_words (释义待补全队列，词级共享)
ecdict (静态词典表，无外键)
app_state (系统级 KV：游客每日重置游标等，与用户无关)
```

### 4.2 表结构（DDL）

```sql
-- 注册用户（P2 账号体系；user_id=1 保留给游客，游客不入本表）
CREATE TABLE users (
    id                   BIGSERIAL PRIMARY KEY,     -- 序列从 2 起（1 留给游客）
    email                TEXT NOT NULL UNIQUE,
    password_hash        TEXT NOT NULL,             -- bcrypt
    nickname             TEXT,
    is_verified          BOOLEAN NOT NULL DEFAULT FALSE,
    verify_token         TEXT,                      -- 邮箱验证 token（一次性消费）
    verify_token_expires TIMESTAMPTZ,
    reset_token          TEXT,                      -- 密码重置 token（一次性消费）
    reset_token_expires  TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 系统级 KV（与用户无关）：guest_reset_date=游客数据最近一次每日重置日期等
CREATE TABLE app_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- 词书
CREATE TABLE wordbooks (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL DEFAULT 1,          -- 内置书共享（归 1）；自建书归创建者
    name        TEXT NOT NULL,
    is_builtin  BOOLEAN NOT NULL DEFAULT FALSE,     -- 内置词书（不可删/改名）
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);                                                  -- "当前词书"P2 起迁至 settings.current_book_id（按用户隔离）

-- 单词
CREATE TABLE words (
    id            BIGSERIAL PRIMARY KEY,
    wordbook_id   BIGINT NOT NULL REFERENCES wordbooks(id) ON DELETE CASCADE,
    position      INT NOT NULL,                      -- 词书内顺序
    headword      TEXT NOT NULL,                     -- 规范化后的词（小写去空白）
    phonetic      TEXT,                              -- 音标 (ECDICT phonetic, 美音)
    definition_cn TEXT,                              -- 中文释义，按词性分组原文
    definition_en TEXT,                              -- 英文释义（可选展示）
    senses        JSONB,                             -- 结构化义项 [{pos,meanings[]}]
    example_en    TEXT,                              -- 例句（最多2条，\n 分隔）
    example_cn    TEXT,                              -- 例句翻译
    variants      JSONB,                             -- 词形变化 {过去式:..., 复数:...}
    filled        BOOLEAN NOT NULL DEFAULT FALSE,    -- 释义已补全
    UNIQUE (wordbook_id, headword)
);
CREATE INDEX idx_words_book_pos ON words(wordbook_id, position);

-- FSRS 卡片（每用户每词一卡，与 py-fsrs Card 字段一一对应）
CREATE TABLE cards (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL DEFAULT 1,
    word_id         BIGINT NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    state           SMALLINT NOT NULL DEFAULT 0,     -- 0=New 1=Learning 2=Review 3=Relearning
    due             TIMESTAMPTZ NOT NULL DEFAULT now(),
    stability       REAL NOT NULL DEFAULT 0,
    difficulty      REAL NOT NULL DEFAULT 0,
    elapsed_days    INT NOT NULL DEFAULT 0,
    scheduled_days  INT NOT NULL DEFAULT 0,
    reps            INT NOT NULL DEFAULT 0,
    lapses          INT NOT NULL DEFAULT 0,
    last_review     TIMESTAMPTZ,
    suspended       BOOLEAN NOT NULL DEFAULT FALSE,  -- "已经认识"极简词可挂起
    UNIQUE (user_id, word_id)                        -- P2：同一词每人一张卡（原 word_id 单列唯一已改）
);
CREATE INDEX idx_cards_due ON cards(user_id, due)
    WHERE suspended = FALSE;

-- 复习日志（只增不删，二期可喂 FSRS 优化器；P2 起按 user_id 隔离核算）
CREATE TABLE review_logs (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT NOT NULL DEFAULT 1,     -- P2：统计/隔离按用户
    card_id           BIGINT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    rating            SMALLINT NOT NULL,             -- 1=Again 2=Hard 3=Good 4=Easy
    mode              SMALLINT NOT NULL DEFAULT 0,   -- 0=刷卡流 1=拼写测试写回 2=刷卡流内推送拼写
    review_datetime   TIMESTAMPTZ NOT NULL,
    scheduled_datetime TIMESTAMPTZ,                  -- 评分时的 due 快照
    elapsed_days      INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_logs_time ON review_logs(review_datetime);

-- 释义补全队列
CREATE TABLE pending_words (
    id         BIGSERIAL PRIMARY KEY,
    word_id    BIGINT NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    retries    INT NOT NULL DEFAULT 0,
    last_error TEXT
);

-- 造句记录（初代 sentences 同款定位，AI 评价结果随存）
CREATE TABLE sentences (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL DEFAULT 1,
    word_id     BIGINT NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    sentence    TEXT NOT NULL,                     -- 用户造的句子
    grade       SMALLINT,                          -- 0=有误 1=合格 2=完美 (AI 评级)
    comment     TEXT,                              -- AI 逐句点评（中文）
    translation TEXT,                              -- AI 句子翻译（中文）
    model       TEXT,                              -- 判句所用模型（留档）
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sentences_time ON sentences(user_id, created_at DESC);

-- 用户设置（每用户一行，服务端持久化）
CREATE TABLE settings (
    user_id BIGINT PRIMARY KEY DEFAULT 1,
    theme           TEXT NOT NULL DEFAULT 'system',   -- light | dark | system
    sentence_mode   BOOLEAN NOT NULL DEFAULT TRUE,    -- 造句模式
    push_spell      BOOLEAN NOT NULL DEFAULT FALSE,   -- 推送拼写
    show_phonetic   BOOLEAN NOT NULL DEFAULT TRUE,    -- 显示音标
    current_book_id BIGINT                            -- 当前词书（P2 起替代 wordbooks.is_current，按用户隔离）
);

-- ECDICT 静态词典表（脚本一次性导入）
CREATE TABLE ecdict (
    word       TEXT PRIMARY KEY,
    phonetic   TEXT,
    definition TEXT,
    translation TEXT,
    pos        TEXT,
    exchange   TEXT,        -- 词形变化: d:xxx/i:xxx/3:xxx/p:xxx/...
    tag        TEXT,
    bnc        INT,
    frq        INT
);
CREATE INDEX idx_ecdict_word_lower ON ecdict(lower(word));
```

> **要点**：`cards` 表字段与 py-fsrs 的 `Card` 数据类完全对应，读写时直接互转，不在业务层另造状态。

---

## 5. py-fsrs 集成细节

### 5.1 核心调用（backend/app/fsrs_service.py）

```python
from fsrs import Scheduler, Card, Rating
from datetime import datetime, timezone

scheduler = Scheduler()   # FSRS-6 默认参数

def review(db_card, rating: int, now: datetime | None = None):
    """rating: 1=Again(陌生) 2=Hard(困难) 3=Good(一般) 4=Easy(简单)"""
    now = now or datetime.now(timezone.utc)
    card = Card(
        due=db_card.due, stability=db_card.stability,
        difficulty=db_card.difficulty, elapsed_days=db_card.elapsed_days,
        scheduled_days=db_card.scheduled_days, reps=db_card.reps,
        lapses=db_card.lapses, last_review=db_card.last_review,
        state=db_card.state,
    )
    new_card, review_log = scheduler.review_card(card, Rating(rating), now)
    # 将 new_card 字段写回 db_card；review_log 序列化存 review_logs 表
    return new_card, review_log
```

### 5.2 评分映射（两键两段式 → py-fsrs）

初代 UI 语义直接架在 FSRS 四档评分上（初代内部同样为记忆调度模型，其状态枚举 `easy/difficult/remember_wrongly/not_clear` 佐证）：

| UI 时机 | 键 | Rating | 语义 |
|---------|----|--------|------|
| 正面 → 认识 | E | 3 Good | 未看答案即正确回忆 |
| 正面 → 不认识 | W | （翻答案面，暂不评分） | — |
| 答案面 → 回忆模糊 | E | 2 Hard | 看完释义有模糊印象 |
| 答案面 → 继续 | 空格 | 1 Again | 确认没记住，短间隔重现 |

- **Rating.Easy(4) 不在 UI 暴露**（初代同款取舍）：数据层与 API 完整支持，预留给二期手势扩展。
- 新词与复习卡同流程：两键天然覆盖"自评"语义——认识=Good 直接入复习周期，不认识=翻面学习。
- "继续"(Again) 结束的困难词按设置进入造句模式（F-SENT）或推送拼写（下一轮变拼写题）。

### 5.3 拼写测试写回

- 答对 → Good；答错 → Again；开关关闭时不写。
- `review_logs.mode=1` 区分来源，统计页可分开展示。

### 5.4 卡片状态展示

答案面 FSRS 状态行直接读 `cards` 表：`难度 {difficulty:.1f} · 稳定性 {stability:.1f}天 · 复习 {reps} 次 · 忘记 {lapses} 次 · 预计记住 {retrievability*100:.0f}%`。
预计记住率（retrievability）由 `scheduler.get_card_retrievability(card, now)` 计算（py-fsrs 提供），前端展示用。

---

## 6. 无限流出队算法（backend/app/feed.py）

```python
async def next_cards(session, wordbook_id: int, limit: int = 10,
                     exclude_ids: set[int] = set()) -> list[CardView]:
    """混排出队：到期优先，新词兜底，随刷随学（无每日上限）"""
    now = utcnow()
    # 1) 到期卡：due <= now，按 due 升序（越早到期越先出）
    due_cards = await session.scalars(
        select(Card).join(Word)
        .where(Word.wordbook_id == wordbook_id,
               Card.suspended.is_(False),
               Card.due <= now,
               Card.id.not_in(exclude_ids))
        .order_by(Card.due.asc()).limit(limit))
    # 2) 不足则补新词：state=New，按词书 position 顺序
    remaining = limit - len(due_cards)
    if remaining > 0:
        new_cards = await session.scalars(
            select(Card).join(Word)
            .where(Word.wordbook_id == wordbook_id,
                   Card.state == 0,           # State.New
                   Card.id.not_in(exclude_ids))
            .order_by(Word.position.asc()).limit(remaining))
        cards = list(due_cards) + list(new_cards)
    ...
```

**行为设计**：

- 客户端维护 `exclude_ids`（本次会话已出过的卡 id），防止同屏重复。
- 学习态卡（Again 后 due 在几分钟后）会随下一次拉取自然回流——客户端每刷完 80% 批次就拉下一批。
- "永远有卡"：词书刷尽时，取**最早到期**的未来卡补位（哪怕 due 在明天），前端标注"超前复习"；全部真刷完则显示完成态。
- 前端预加载：TanStack Query `prefetchQuery` 下一批卡片 JSON，评分提交后 0 等待切卡。

---

## 7. 词库导入与 ECDICT 管线

### 7.1 导入流程（异步任务）

```text
上传文件 → 后台任务(TaskID)
  ├─ 1. 解析 (TXT/CSV/JSON，chardet 检测编码)
  ├─ 2. 规范化 + 词书内去重（小写、去空白；同词保留首条释义）
  ├─ 3. 批量 INSERT words (filled=false) + 空卡片 cards
  ├─ 4. 逐词查 ecdict 表 → 命中则回填 phonetic/definition_cn/senses/
  │     example/variants，置 filled=true
  ├─ 5. 未命中 → 写 pending_words；若配置了翻译 API Key 则调用补全，
  │     仍失败则留待手动/后续重试
  └─ 6. 更新任务进度，前端轮询 GET /api/import/{task_id}
```

### 7.2 ECDICT 数据准备（W1 执行）

1. 下载 `ecdict.csv`（GitHub: skywind3000/ECDICT，全量约 770MB CSV；磁盘紧张可用 `ecdict.mini.csv` 约 200MB）。
2. `psql \copy` 或 Python `COPY` 批量导入 `ecdict` 表，一次性脚本约 5-10 分钟。
3. 匹配策略：`lower(headword) = lower(ecdict.word)`；短语原样匹配。
4. 字段映射：

| ECDICT 字段 | 用途 |
|-------------|------|
| phonetic | 卡片音标 |
| translation | 中文释义（按 `\n` 拆分为 senses） |
| definition | 英文释义（卡片可选展示） |
| exchange | 词形变化 → 拼写判分的同形答案 |
| tag / bnc / frq | 二期做词频排序、难度标记 |

5. 例句说明：ECDICT 全量版含部分词条例句（`collins` 星级字段相关内容有限），一期遵循"ECDICT 有则用，无则不显示"。

### 7.3 内置高频词书种子（BNC/COCA 前 3000）

- 数据源：公开 BNC/COCA 词频表（word family lists），取前 3000 去重，词频排名即 `words.position`。
- `scripts/seed_freq_book.py`：建 `is_builtin=true` 词书 → 批量插入 words → 走 §7.2 同一 ECDICT 回填管线（3000 词秒级完成）。
- `make seed` 触发；词频表文件随仓库分发（<100KB），避免运行时外部依赖。

### 7.4 LLM 抽象层（backend/app/llm.py）

```python
# OpenAI 兼容协议，任意厂商可接（DeepSeek/豆包/通义/OpenAI）
class LLMClient:
    def __init__(self, base_url: str, api_key: str, model: str): ...

    async def evaluate_sentence(self, word: str, definition: str,
                                sentence: str) -> EvaluateResult:
        """判句：固定 JSON 输出 {grade: 0|1|2, comment, translation}"""
        # system prompt: 先判对错→指出语法/用词问题→鼓励式中文点评；
        # response_format=json_object（不支持则正则抽取首个 JSON 块降级）
```

- 环境变量：`LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`（`.env` 自填）；可选 `LLM_THINK=false` 关闭推理模型 thinking（仅 Ollama：改走原生 `/api/chat` 传 `think=false`，其 OpenAI 兼容端点会忽略该参数）。
- **未配置 Key**：`/api/sentences/evaluate` 返回 `{available: false}`，前端造句入口整体隐藏，主流程零依赖。
- 超时 15s、一次重试；结果连同 `model` 字段落库（初代 `EvaluateRequest.use_professional` 参数位预留 P2）。
- 判句提示词要点：句子必须包含目标词；判 0/1/2 三档；点评中文 ≤80 字；输出 JSON；不完整句子（光杆单词/名词短语/缺谓语）必须判 0（附 few-shot 示例校准小模型）。
- 谓语校验（`sentences_routes.py`）：提交先查 ECDICT 词性权重（动词占比 ≥15 判为动词，系动词/情态动词硬编码，变形词经 `exchange 0:原形` 回溯），无谓语动词直接判 0 不进 LLM——小参数模型对碎片句容易放水。前端 grade 0 时打回重造（不显示「下一个」），仅 grade 1/2 可继续。

### 7.5 导入格式解析规则（对齐词灵文档）

| 格式 | 规则 |
|------|------|
| TXT | 行首第一个英文词/短语=词条；`word`、`word\|释义`、`word\|例句\|释义`（分隔符 `\|` `:` `-`） |
| CSV | 表头 `word,sentence,definition`（`definition`/`meaning` 均识别）；无表头按列序 1/2/3 |
| JSON | `[{"word":"...","sentence":"...","definition":"..."}]` |
| 通用 | UTF-8 优先 GBK 兜底；重复词保留首条；≤50,000 词/文件 |

---

## 8. API 设计

Base: `http://localhost:8000`，全部 JSON；FastAPI 自动生成 `/docs`（Swagger）。

> **鉴权（P2）**：登录用户经 httpOnly Cookie 携 JWT（30 天）；无有效会话自动降级为游客（user_id=1：数据每日重置、禁导入词书、造句全局 20 次/日配额）。全部业务端点按请求者 user_id 隔离（内置词书共享、自建书私有）。SMTP 未配置时 `register`/`forgot` 返回 503 并附明确文案。

| Method | Path | 说明 |
|--------|------|------|
| POST | `/api/auth/register` | 注册 `{email, password}` → 发验证邮件（SMTP 未配置 503；已验证邮箱重复注册 409） |
| POST | `/api/auth/verify` | 邮箱验证激活 `{token}`（token 一次性消费，过期 400） |
| POST | `/api/auth/login` | 登录 → 下发 Cookie（未验证 403 / 密码错 401 分文案） |
| POST | `/api/auth/logout` | 登出（清 Cookie） |
| GET | `/api/auth/me` | 当前身份 `{is_guest, email, nickname}` |
| POST | `/api/auth/password` | 改密 `{old_password, new_password}`（需登录） |
| POST | `/api/auth/forgot` | 找回密码发信（防枚举：无论邮箱是否存在都回 200；SMTP 未配置 503） |
| POST | `/api/auth/reset` | 用邮件 token 重置密码 `{token, new_password}` |
| GET | `/api/wordbooks` | 词书列表（含词数/已学/待补全统计，内置书带标记） |
| POST | `/api/wordbooks` | 创建空词书（重命名复用 PATCH） |
| PATCH | `/api/wordbooks/{id}` | 重命名 / 设为当前词书（内置书拒绝改名） |
| DELETE | `/api/wordbooks/{id}` | 删除（级联；内置书 403） |
| GET | `/api/wordbooks/{id}/words` | 分页词表（含 FSRS 状态） |
| POST | `/api/import` | 上传文件 → `{task_id}`（multipart） |
| GET | `/api/import/{task_id}` | 任务进度 `{total, done, filled, pending}` |
| GET | `/api/feed?book_id=&exclude_ids=&size=10` | 混排出队卡片批次 |
| POST | `/api/review` | 评分 `{card_id, rating, mode}`（rating=1/2/3，两键两段式语义见 §5.2；mode=0 刷卡 / 2 推送拼写）→ 返回下一 Due 信息 |
| POST | `/api/spell/check` | `{word_id, answer}` → `{correct, expected}`（判分在后端，用 variants） |
| GET | `/api/spell/session?book_id=&size=20` | 拼写出题批次（已学词优先） |
| GET | `/api/stats/today` | 今日新学/复习/到期数/连续天数/进度（当日边界按服务器本地时区核算） |
| GET | `/api/stats` | 学习总览：累计/成功/今日复习数、造句数与完美数（侧边栏数据源） |
| GET | `/api/stats/recent?limit=20` | 最近学习的词列表（含评级、时间、是否已有造句） |
| GET | `/api/browse?book_id=&cursor=` | 浏览模式分页（纯读） |
| POST | `/api/sentences/evaluate` | 造句判句 `{word_id, sentence}` → `{grade, comment, translation}`（LLM 抽象层） |
| GET | `/api/sentences` | 我的造句列表（筛选：词书/评级；搜索：单词） |
| DELETE | `/api/sentences/{id}` | 删除造句记录（二次确认在前端） |
| GET | `/api/settings` · PUT `/api/settings` | 读/写用户设置（theme/sentence_mode/push_spell/show_phonetic） |

关键响应示例——`GET /api/feed`：

```json
{
  "cards": [
    {
      "word_id": 42, "headword": "resilient",
      "phonetic": "/rɪˈzɪliənt/",
      "is_new": true,
      "senses": [{"pos": "adj", "meanings": ["有弹性的", "适应力强的"]}],
      "example_en": "...", "example_cn": "...",
      "fsrs": {"difficulty": 5.2, "stability": 1.4, "reps": 1,
                "lapses": 0, "retrievability": 0.92}
    }
  ],
  "queue_info": {"due_remaining": 3, "new_remaining": 124}
}
```

---

## 9. 前端设计要点

### 9.1 视觉（简约专注风，参照词灵）

- 色彩：白底 + 近黑文字 + 单一强调色（绿色系，呼应打卡/正确态）；错误态橙红。
- 层级：超大单词（~64px）→ 数据数字 → 灰色辅助文字；大量留白。
- 组件：圆角卡片 + 轻阴影；两键评分条固定底部（正面 E/W，答案面 E/空格）。

### 9.2 关键交互实现

| 交互 | 实现 |
|------|------|
| 显示答案 | 空格键 / 点击卡片 → 卡片翻转（CSS transform，350ms） |
| 评分后切卡 | Framer Motion：旧卡上滑淡出 + 新卡从下方入 → 同时 prefetch 下一批 |
| 键盘监听 | `useEffect` 全局 keydown：E/W/Space/←，输入框聚焦时屏蔽 |
| 无限流 | 不用虚拟滚动长列表，而是"当前卡 + 预加载下一批"的单卡流（与词灵一致） |
| 导入进度 | TanStack Query `refetchInterval` 轮询 task 状态直到 done |
| 引导一次性 | `localStorage.onboard_done` 标记 |

### 9.3 页面路由

```text
/            主页：今日任务条 + 四宫格 + 当前词书卡 + 三个模式入口
/study       无限刷卡流（默认页，登录后直接进）
/browse      快速浏览（左右翻页）
/spell       拼写测试（配置页 → 答题 → 结算）
/wordbooks   词书管理 + 导入面板 + 格式说明
```

---

## 10. 开发环境与命令

```yaml
# docker-compose.yml（核心）
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_DB: wordtide
      POSTGRES_USER: word
      POSTGRES_PASSWORD: word
    ports: ["5432:5432"]
    volumes: ["pgdata:/var/lib/postgresql/data"]
volumes: { pgdata: {} }
```

```makefile
# Makefile 核心命令
make db        # docker compose up -d
make ecdict    # 下载并导入 ECDICT 到 PG（首次 ~10min）
make api       # cd backend && uv run uvicorn app.main:app --reload --port 8000
make web       # cd frontend && pnpm dev
make migrate   # alembic upgrade head
make dev       # 并行起 api + web
```

**环境要求**：Windows 11 + Docker Desktop + Python 3.12（uv 自动管理）+ Node 20 + pnpm。

---

## 11. 技术风险与对策

| 风险 | 影响 | 对策 |
|------|------|------|
| Windows + Docker 环境问题 | 阻塞 W1 | W1 全部留给环境搭建；Docker 起不来时退路：本机装 PG 16 |
| ECDICT 全量 CSV 过大（770MB） | 导入慢/磁盘紧张 | 先用 mini 版（340万词核心）验证管线，全量可选 |
| py-fsrs 6.x API 与旧教程不一致 | 集成踩坑 | 以官方 README 为准（6.0 起 Scheduler 参数结构有 breaking change），不参考旧版博客 |
| 时区处理（due 计算错日） | 连续天数/到期误判 | 全链路统一 UTC 存储，前端本地时区展示；`due` 比较一律 UTC |
| 拼写判分误判（变体词） | 用户体验 | 判分逻辑放后端，用 ECDICT exchange 词形变化表 |
| 单文件超大导入卡顿 | 导入体验 | 异步任务 + 批量 COPY + 前端进度条，绝不阻塞主线程 |
| LLM 厂商接口差异/不稳定 | 造句功能不可用 | OpenAI 兼容抽象层 + 未配 Key 自动降级隐藏（主流程零依赖）；JSON 解析失败降级纯文本 |
| 两键映射 Hard/Again 语义偏粗 | 调度精度略降 | FSRS 对 3 档评分依然有效（Anki 大多数用户仅用 3 档）；一期收数据，二期可加长按=Easy |
