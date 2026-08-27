# 后台 API 规范（`/api/admin/*`）

> 所有接口除特别说明外，均需 `require_admin`：有效 `wt_token`（JWT，is_admin 且未禁用）+ 有效 `wt_admin_gate` 门禁 cookie。
> 鉴权 cookie：`wt_token`（登录 JWT，httpOnly）、`wt_admin_gate`（门禁，httpOnly，TTL≈15min）。

## 1. 门禁与重验

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| POST | `/api/admin/gate/verify` | `is_admin`（**不需门禁 cookie**，否则死锁） | body `{gate_password}`；`hmac.compare_digest` 常量时间比对 `ADMIN_GATE_PASSWORD`；成功下发 `wt_admin_gate` cookie |
| POST | `/api/admin/self/verify` | `require_admin` | body `{password}`；`verify_password` 校验登录密码；供敏感操作前调用（也可直接在敏感接口带 `password` 由服务端校验） |

## 2. 内容管理

### 2.1 内置词书

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/wordbooks` | 列出 `is_builtin` 词书 |
| POST | `/api/admin/wordbooks` | 新建内置词书 `{name}` |
| PATCH | `/api/admin/wordbooks/{id}` | 改名等 |
| DELETE | `/api/admin/wordbooks/{id}` | 删除（敏感，需 `password`） |

### 2.2 单词

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/wordbooks/{id}/words` | 某词书内单词列表（分页） |
| POST | `/api/admin/wordbooks/{id}/words` | 新增单词 `{headword, ...}` |
| PATCH | `/api/admin/words/{id}` | 编辑单词，含 ecdict 回填的 `definition_cn` / `phonetic` 等 |
| DELETE | `/api/admin/words/{id}` | 删除单词（敏感，需 `password`） |

### 2.3 词典 ecdict

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/ecdict/search?q=` | 按词查询词条（模糊/前缀） |
| POST | `/api/admin/ecdict/reimport` | 触发从 `data/stardict.db` 重新导入（敏感，需 `password`，长任务） |
| POST | `/api/admin/ecdict/backfill?wordbook_id=` | 对某词书重新从 ecdict 回填释义（复用 `backfill_wordbook`） |

### 2.4 导入任务与 pending

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/imports` | 导入任务列表/状态 |
| GET | `/api/admin/pending_words` | 未命中词典的 `pending_words` 队列 |
| POST | `/api/admin/pending_words/retry` | 重试回填（敏感，需 `password`） |

## 3. 用户与账号管理

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/users?q=&page=` | 分页/搜索注册用户 |
| GET | `/api/admin/users/{id}` | 账号详情（资料、注册时间、is_verified、is_admin、is_disabled） |
| POST | `/api/admin/users/{id}/disable` | 禁用（敏感，需 `password`；置 `is_disabled` + `token_valid_after=now`） |
| POST | `/api/admin/users/{id}/enable` | 启用 |
| POST | `/api/admin/users/{id}/set-admin` | body `{is_admin}`；提权/降权 |
| POST | `/api/admin/users/{id}/soft-delete` | 软删（敏感，需 `password`；仅置 `is_disabled=True`，不物理删除） |

## 4. 系统配置

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/config/app_state` | 读取系统 KV（如 `guest_reset_date`） |
| PUT | `/api/admin/config/app_state` | 写入 KV（敏感，需 `password`） |
| GET | `/api/admin/config/fsrs_params` | 查看全局 `fsrs_params` |
| POST | `/api/admin/config/fsrs_params/reset` | 重置/触发重新训练（敏感，需 `password`） |
| GET | `/api/admin/config/settings` | 查看站点设置 |
| PUT | `/api/admin/config/settings` | 编辑站点设置（主题、默认保留率等） |
| GET | `/api/admin/config/ecdict-meta` | 词典源元信息（行数、最后导入时间） |

## 5. 运营统计

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/stats/overview` | 汇总卡片：总用户/总词书/总单词/导入次数 |
| GET | `/api/admin/stats/learning` | 学习活跃趋势（复用 `/insights` 数据） |
| GET | `/api/admin/stats/imports` | 导入/回填监控（`pending_words` 堆积、失败） |
| GET | `/api/admin/stats/content-growth` | 词书/单词新增增长趋势 |

## 6. 审计

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/audit` | 读取 `admin_audit`，按 `created_at` 倒序，分页 |

## 7. 通用约定

- **分页**：`?page=&page_size=`，返回 `{items, total, page, page_size}`。
- **错误**：沿用现有 FastAPI `HTTPException`（`401` 未登录、`403` 非管理员/门禁失效/禁用、`400` 参数错误、`409` 冲突）。
- **审计**：所有写/敏感操作在服务端落 `admin_audit`（`admin_user_id, action, target_type, target_id, detail, created_at`）。
- **限速**：`/api/admin/*` 单独速率限制（见 DESIGN §5）。
