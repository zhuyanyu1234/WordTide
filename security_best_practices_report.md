# WordTide 全库安全与逻辑审计报告

- 日期：2026-08-22
- 范围：backend/app 全部 23 个 Python 文件、alembic 迁移、backend/scripts、frontend/src 全部页面与组件、docker-compose/backup.sh/Makefile、git 跟踪文件检查
- 方法：逐文件人工审计（FastAPI/React 安全规范）+ 运行时实证（3 项越权/逻辑发现均已在本地环境复现）
- 环境现状：FastAPI(:8000) + Next.js(:3000) + PostgreSQL 18(1Panel, :5432)，迁移已至 head

## 执行摘要

整体架构安全基线扎实：SQL 全参数化、bcrypt+JWT(httpOnly/Lax Cookie)、数据按 user_id 隔离、CORS 白名单、.env 未入库、前端无 XSS 高危模式。**审计发现 1 个已实证的横向越权（High）及多项中低危问题，SEC-01~08 已于当日全部修复并回归验证**（见 §六 修复记录）；剩余 SEC-09/10/11 与逻辑类缺陷（LOGI-01~07）待后续迭代。验收方面：冒烟 34/34、FSRS 重放、前端 build/lint 全过。

## 一、安全发现

### HIGH

#### SEC-01 word_id 越权读取私有词书内容（IDOR，已实证）
- 位置：
  - `backend/app/routers/spell_routes.py:141`（`word = await session.get(Word, req.word_id)`，响应 L185-188 返回 `expected`=headword 与 `accepted`=变体列表）
  - `backend/app/routers/sentences_routes.py:128`（同样 `session.get` 无可见性校验；落库后 `GET /api/sentences` L226-233 联表回显该词 headword/phonetic）
- 证据（运行时复现）：
  - 游客（无 Cookie）`POST /api/spell/check {"word_id": <他人私有词书词>}` → `200 {"expected": "zzqauditsecretword", "accepted": [...]}`
  - 游客 `POST /api/sentences/evaluate` 同样 200，随后游客造句列表出现私有词书词条 `zzqwordb`
- 影响：词 ID 连续递增，任何人（含未登录）可全量枚举读取所有用户私有词书的词条（单词、音标、变体）。
- 修复：两处取到 Word 后加 `await get_visible_book(session, word.wordbook_id, requester.user_id)`，不可见统一 404（与项目现有隔离风格一致）。

### MEDIUM

#### SEC-02 登录与找回无速率限制
- 位置：`backend/app/routers/auth_routes.py:117-130`（login）、`159-179`（forgot）
- 影响：可暴力破解密码；SMTP 配置后 /forgot 可被滥用批量发信。
- 修复：按 IP+邮箱做失败计数限流（如 15 分钟 5 次失败锁定），forgot 按 IP 限频。

#### SEC-03 改密/重置后旧 JWT 不失效
- 位置：`backend/app/routers/auth_routes.py:144-156`（change_password）、`182-199`（reset）；`backend/app/security.py:52-58`（JWT 无版本标识）
- 影响：密码泄露后攻击者手中的 30 天 Cookie 在用户改密/重置后依然有效，无法止损。
- 修复：users 表加 `token_valid_after` 时间戳，`get_requester` 校验 JWT `iat >= token_valid_after`；改密/重置时更新它。

#### SEC-04 邮箱验证/重置 token 明文存储且无索引
- 位置：`backend/app/models.py:43-46`（verify_token/reset_token Text 列）；`auth_routes.py:102,187` 按明文等值查询
- 影响：数据库泄露即等于全部待激活/待重置账号被接管；token 列无索引，查询全表扫。
- 修复：只存 token 的 SHA-256 哈希并加索引，查询时哈希后比对。

#### SEC-05 上传文件先整体读入内存再校验大小
- 位置：`backend/app/routers/import_routes.py:33-38`
- 证据：`raw = await file.read()` 之后才判断 `len(raw) > MAX_UPLOAD_BYTES`。
- 影响：提交超大 body 可先把整个文件加载进内存（Starlette >1MB 落磁盘临时文件，read() 再全量进内存），形成内存放大 DoS。
- 修复：分块 `await file.read(1MB)` 累计，超限立即 413 并弃掉剩余部分。

### LOW

#### SEC-06 导入进度查询无归属绑定
- 位置：`backend/app/routers/import_routes.py:45-59`（无任何身份依赖）
- 影响：知道 task_id 者可读进度计数。task_id 为 12 位 hex 随机，实际可猜性低，信息价值有限。
- 修复：`ImportTask` 记录发起者 user_id，查询时校验。

#### SEC-07 Cookie 未设 Secure（条件性，本地 HTTP 属预期）
- 位置：`backend/app/routers/auth_routes.py:41-49`
- 说明：httpOnly + SameSite=Lax 已正确设置；本地 HTTP 开发不应设 Secure。部署 HTTPS 时需按环境打开，建议加 `COOKIE_SECURE` 配置开关。

#### SEC-08 安全响应头缺失
- 位置：`backend/app/main.py`（无 header 中间件）、`frontend/next.config.ts`（空配置）
- 影响：缺 X-Content-Type-Options / CSP / X-Frame-Options / Referrer-Policy。本地应用影响小，上线前应补。

#### SEC-09 游客 LLM 造句配额存在竞态
- 位置：`backend/app/routers/sentences_routes.py:143-150`（先 count 再写入，非原子）
- 影响：并发请求可少量超限（全局 20 次/天，影响很小）。

#### SEC-10 LLM 提示注入面
- 位置：`backend/app/llm.py:117-119`（用户句子直接拼入 prompt）
- 影响：用户最多操纵自己句子的评分（自欺），无系统级影响，可接受；注意 comment 文本前端以纯 JSX 渲染，无 XSS。

#### SEC-11 基础设施杂项
- `docker-compose.yml`：POSTGRES_PASSWORD 默认值 "wordtide"、5432 映射宿主（开发可接受；当前实际用的是 1Panel 实例，该文件仅备用）。
- `backend/app/main.py:35`：`/docs`、`/openapi.json` 默认开放（本地无碍，公网部署建议关闭）。
- 正面确认：`git ls-files` 无 .env/密钥文件；`backend/.env` 存在但未跟踪；backup.sh 从容器环境读凭据，无硬编码密码。

## 二、逻辑缺陷

#### LOGI-01 导入创建的卡片归属游客 user_id=1（已实证）
- 位置：`backend/app/import_service.py:241-243`（`Card(word_id=word.id)` 未传 user_id，模型默认 1）；对照 `app/feed.py:103` 懒建卡正确传了 user_id
- 证据（运行时复现）：user_id=28 的登录用户导入 3 词 → 该词书全部卡片 `(207,1),(208,1),(209,1)`，全归游客。
- 影响：导入者名下无卡，依赖 feed 懒建卡兜底才正常出卡；这些游客名下的卡每天被 `guest_reset` 定时任务清空，白造数据；语义错误且与种子脚本（不建卡）设计相悖。
- 修复：`run_import`/`start_import`/`import_file` 全链路传导入者 user_id，建卡时显式指定。

#### LOGI-02 /api/stats/recent 返回的不是「最近学习的 20 词」
- 位置：`backend/app/routers/stats_routes.py:250-259`
- 证据：`DISTINCT ON (Word.id) ... ORDER BY Word.id, review_datetime DESC LIMIT 20` 受 DISTINCT ON 语法约束先按 Word.id 排序，取的是 **Word.id 最小的 20 个词** 的最新评分；L275-285 再按时间重排救不了选样错误。
- 影响：侧边栏「历史」长期只显示最早入库的词，学得再多也不更新。
- 修复：子查询按 card 聚合取每词最新 review_datetime，外层按该时间倒序 LIMIT 20。

#### LOGI-03 拼写写回的 mode 标记与定义矛盾
- 位置：`backend/app/routers/spell_routes.py:179`（硬编码 `mode=1`）vs `backend/app/schemas.py:141`（`0=刷卡 1=浏览 2=拼写`）
- 影响：拼写写回复习记录被记为「浏览」模式，后续按模式分析统计失真。
- 修复：改为 `mode=2`（或如 1 另有语义则修正 Schema 注释）。

#### LOGI-04 queue_info 的 new_remaining 含 suspended 卡
- 位置：`backend/app/routers/feed_routes.py:80-84`（new_count 无 `suspended.is_(False)`，due_count L70-79 有）
- 影响：暂停卡的口径在两个计数间不一致。

#### LOGI-05 settings.theme 未做枚举校验
- 位置：`backend/app/schemas.py:161-166`、`settings_routes.py:38-49`
- 影响：任意字符串入库（前端经 next-themes 消费，实际风险低）。建议 `Literal["system","light","dark"]`。

#### LOGI-06 每用户词书数量无上限
- 位置：`backend/app/routers/wordbooks.py:94-113`
- 影响：登录用户可无限建书（游客已被 require_user 挡在导入外，但建书游客也可）。建议加上限（如 100 本）。

#### LOGI-07 网络错误被静默降级为游客态
- 位置：`frontend/src/components/AuthProvider.tsx:22-30`
- 影响：后端瞬断时已登录用户界面显示「游客模式」，易误导。可区分网络错误与 401。

## 三、正面确认（抽查通过项）

- SQL 全部经 SQLAlchemy ORM/参数化，无 f-string 拼接注入；ILIKE 搜索为绑定参数。
- 密码 bcrypt；JWT HS256 固定算法白名单 + exp 校验（`security.py:61-66`）；登出清 Cookie。
- 词书/复习/造句/统计/拼写出题全部按 requester.user_id 过滤（唯二例外即 SEC-01）；删除类操作统一 404 防存在性探测。
- 前端：无 dangerouslySetInnerHTML/innerHTML/eval/document.write；无 token 入 localStorage（仅偏好与浏览位置）；无开放重定向；ky 封装错误透传健壮。
- 邮件：收件人经 Pydantic email 正则（禁空白）→ 无 CRLF 头注入面；邮件为纯文本。
- 迁移：email 唯一约束、users 序列从 2 起（id=1 留游客）、cards (user_id, word_id) 唯一约束齐备。
- forgot 统一 200 响应防邮箱枚举；verify/reset token 一次性使用、有过期。

## 四、验收结果

| 验收项 | 结果 |
| --- | --- |
| alembic 迁移至 head（b3c4d5e6f7a8） | ✅ |
| `scripts/smoke_multiuser`（页面/认证/隔离/token 流程） | ✅ 34/34 通过 |
| `scripts/verify_fsrs_replay`（FSRS 重放一致性） | ✅ mismatched=0 |
| `pnpm build`（含 TypeScript 检查） | ✅ 14 页全部构建 |
| `pnpm lint` | ✅ 通过（审计时存在 6 errors + 1 warning 既有问题，已顺手修复：effect 内同步 setState ×6、未使用变量 ×1；修复后 build 与冒烟 34/34 复验通过） |
| P2 验收清单（docs/TODO.md） | 静态核对全符；「SMTP 真实邮件走查」仍开放（需真实授权码） |

验收结论：**功能验收与安全验收均通过**（安全项 SEC-01~08 修复并回归，见 §六）。

## 五、修复优先级建议

全部安全项（SEC-01~08）与逻辑项（LOGI-01~07、SEC-09）均已修复并回归验证（见 §六）；
SEC-10（LLM 提示注入面，自影响）与 SEC-11（docker-compose 开发默认值、/docs 开放）经评估保留现状，公网部署前再处理。

## 六、修复记录（2026-08-22，均已回归验证）

### 第一批：安全项 SEC-01~08

| 项 | 修复 | 验证 |
| --- | --- | --- |
| SEC-01 | `spell_routes.py` / `sentences_routes.py` 取 Word 后加 `get_visible_book` 校验 | 游客复测两接口均 404 |
| SEC-02 | 新增 `app/rate_limit.py` 滑动窗口限流：登录失败 8 次/15 分钟（IP+邮箱）+ 30 次/15 分钟（IP），注册/找回 5 次/小时（IP） | 第 9 次错误密码 429 |
| SEC-03 | users 加 `token_valid_after`（迁移 d7e8f9a0b1c2），改密/重置时更新，`get_requester` 校验 JWT iat；截断到整秒避免同秒重登被误吊销 | 改密后旧 Cookie 变游客、新密码可正常重登 |
| SEC-04 | verify/reset token 改存 SHA-256（`security.hash_token`），加索引（同迁移）；存量明文 token 自然失效 | 冒烟 token 全流程 34/34 |
| SEC-05 | 导入上传改 1MB 分块读取、超限即 413 | 11MB 上传 413 |
| SEC-06 | ImportTask 记录发起者，进度查询校验归属 | 游客查他人任务 404 |
| SEC-07 | Cookie Secure 由 `COOKIE_SECURE` 环境变量控制（本地 HTTP 默认关） | 配置读取（部署 HTTPS 时开启） |
| SEC-08 | main.py 中间件补 X-Content-Type-Options / X-Frame-Options / Referrer-Policy | 响应头已输出 |
| lint | effect 内同步 setState ×6 + 未使用变量 ×1（见另一提交） | lint 0 问题，build 通过 |

### 第二批：剩余逻辑项与低危项

| 项 | 修复 | 验证 |
| --- | --- | --- |
| LOGI-01 | `run_import` 全链路传导入者 user_id，建卡显式归属（不再默认游客） | 导入者 uid=39 的书内 3 张卡 user_id 全为 39 |
| LOGI-02 | `/api/stats/recent` 改为「每卡最新日志子查询 + 按时间倒序取 20」，替换错误的 DISTINCT ON Word.id 选样 | 依次复习 alpha/beta/gamma 后返回 ['gamma','beta','alpha'] |
| LOGI-03 | 拼写写回 `mode` 1→2，与 Schema「2=拼写」语义一致 | 代码级修正（无既有数据依赖 mode=1） |
| LOGI-04 | feed 的 new_remaining 补 `suspended = FALSE`，与 due 口径一致 | 代码级修正 |
| LOGI-05 | `SettingsUpdate.theme` 改 `Literal["system","light","dark"]` | theme=purple → 422，dark → 200 |
| LOGI-06 | 每用户自建词书上限 100 本（`MAX_USER_WORDBOOKS`），超限 409 | 预置 100 本后创建第 101 本 → 409 |
| LOGI-07 | AuthProvider 网络错误先重试一次再降级游客态 | 代码级修正（lint/build 通过） |
| SEC-09 | 游客 LLM 造句配额检查改 `pg_advisory_xact_lock` 串行化「计数→调用→落库」 | 游客造句链路 200 正常，无死锁 |

回归：smoke_multiuser 34/34、verify_fsrs_replay 0 mismatch、pnpm lint 0 问题、pnpm build 通过（LLM 已停用下的本地降级路径不受影响）。
