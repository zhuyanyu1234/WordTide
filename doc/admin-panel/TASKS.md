# 实施任务分解（Todo）

> 每个 Phase 下为可勾选子任务。`[ ]` 未开始，`[x]` 完成。本文件即“这一步的 Todo”，与 `zcode` 会话 todo 同步。

---

## Phase A — 后端先行

### A1 迁移（schema）

- [ ] `backend/app/models.py:32` `User` 增加 `is_admin: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)`
- [ ] `User` 增加 `is_disabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)`
- [ ] 新增 `AdminAudit` 模型（字段见 [SCHEMA.md](./SCHEMA.md)）
- [ ] 生成迁移：`cd backend && uv run alembic revision --autogenerate -m "add admin fields and audit table"`
- [ ] 应用迁移：`uv run alembic upgrade head`
- [ ] 确认 `backend/alembic/versions/` 下新增版本文件、且 `alembic_version` 表已推进

### A2 安全与身份（security）

- [ ] `backend/app/security.py`：`Requester` 增加 `is_admin` / `is_disabled`（在 `get_requester:85` 已 `session.get(User, user_id)`，可直接带出）
- [ ] 新增 `require_admin` 依赖（仿 `require_user:113`）：非游客、`is_admin=True`、未 `is_disabled`，否则 `403`
- [ ] 超管引导：在 `backend/app/main.py` 的 `lifespan:31` 中读 `ADMIN_EMAIL`/`ADMIN_PASSWORD`，不存在则创建 `is_admin=True, is_verified=True` 账号，存在则确保 `is_admin`；密码用 `hash_password`
- [ ] 管理口令门：`POST /api/admin/gate/verify {gate_password}` 用 `hmac.compare_digest` 常量时间比较 `ADMIN_GATE_PASSWORD`，成功下发短期 httpOnly cookie `wt_admin_gate`（samesite=lax，TTL≈15min）
- [ ] `require_admin` 同时校验 `wt_admin_gate` cookie 有效（present + 未过期）
- [ ] 敏感操作重验密码：`POST /api/admin/self/verify {password}` 用 `verify_password` 校验登录密码（bcrypt），供删词书/禁用/重置/改 KV 前调用
- [ ] 禁用/软删生效：`get_requester:85` 对 `is_disabled` 拒绝；登录接口对 `is_disabled` 返回 `403`；禁用时置 `token_valid_after=now`（复用 `_jwt_revoked:106` 吊销旧 JWT）
- [ ] 管理接口独立限速：对 `/api/admin/*` 加轻量速率限制中间件（按管理员或 IP），与用户接口隔开
- [ ] 新建 `backend/.env.example`，补充 `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_GATE_PASSWORD` 说明（当前仓库无 `.env.example`）

### A3 后台 routers（功能）

- [ ] 新增 `backend/app/routers/admin_routes.py`（或 `admin/` 包），全部 `require_admin` + 门禁
- [ ] 内容-词书：内置词书 CRUD（`is_builtin=True`）
- [ ] 内容-单词：某词书内单词 CRUD + 编辑 ecdict 回填的释义/音标
- [ ] 内容-词典：`GET /search`（按词查询词条）、`POST /reimport`（触发重导入）、`POST /backfill`（对某词书重新回填）
- [ ] 内容-导入：`GET /imports`（任务列表/状态）、`GET /pending_words`、`POST /pending_words/retry`
- [ ] 用户：列表/搜索、详情、disable/enable、set-admin、soft-delete（`is_disabled=True`，不物理删除）
- [ ] 配置：`app_state` 读写、`fsrs_params` 查看/重置、`settings` 读写、`ecdict-meta`（行数/最后导入时间）
- [ ] 统计：`overview`（汇总卡片）、`learning`（复用 `/insights`）、`imports` 监控、`content-growth`
- [ ] 审计：`GET /audit` 读取 `admin_audit`
- [ ] 写操作落 `admin_audit`（`admin_user_id, action, target_type, target_id, detail, created_at`）
- [ ] 在 `backend/app/main.py:67-76` 注册 admin 路由
- [ ] 限速中间件接入 admin 路由

---

## Phase B — 前端（Refine）

### B4 脚手架与守卫

- [ ] 安装 Refine（`@refinedev/core` + Next.js 路由适配 + 自定义 dataProvider 对接 `/api/admin`）
- [ ] `frontend/src/lib/api.ts` 改为读 `NEXT_PUBLIC_API_URL`（默认 `http://localhost:8000`）
- [ ] 隐藏入口路由：`frontend/src/app/[adminEntry]/...`，`[adminEntry]` 与 `NEXT_PUBLIC_ADMIN_ENTRY` 比对，不符则 404
- [ ] 嵌套 layout：Refine `<Refine>` providers + dataProvider（带 `credentials: "include"`）
- [ ] 角色/门禁守卫：未登录或 `!is_admin` 重定向 `/login`；进入控制台先弹管理口令门（调 `gate/verify` 拿 `wt_admin_gate` cookie）
- [ ] `AuthProvider`/`api.ts` 的 `me` 返回扩展 `is_admin`、`is_disabled`

### B5 业务页面

- [ ] Dashboard（概览卡片）
- [ ] 词书管理（列表/新建/编辑/删除）
- [ ] 单词管理（词书内增删改 + 编辑释义）
- [ ] 词典管理（搜索/触发重导入/回填）
- [ ] 导入与 pending（任务列表 + 重试）
- [ ] 用户管理（列表/搜索/详情/禁用/提权/软删）
- [ ] 系统配置（app_state / fsrs_params / settings / ecdict-meta）
- [ ] 运营统计（overview / learning / imports / content-growth）
- [ ] 审计日志页

---

## 风险与待决

- **Refine 与现有 Tailwind v4 + shadcn/ui 共存**：Refine 走 headless + Tailwind 适配器，避免引入 Ant Design 体系，保持单一 UI 栈。
- **自定义 dataProvider**：现有 `/api/admin/*` 非标准 REST，需手写映射（列表分页 / 过滤 / 排序到后端查询参数）。
- **限速**：先用进程内简单中间件，后续可换 Redis；注意多 worker 下需共享状态。
- **超管引导幂等**：每次启动都检查，已存在则仅确保 `is_admin`，不重复创建、不改密码（避免覆盖）。
