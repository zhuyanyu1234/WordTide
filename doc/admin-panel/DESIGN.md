# 管理后台（后台）总体设计

> 本文件为经 grill 访谈逐轮确认的设计共识。配套：[TASKS.md](./TASKS.md)（任务分解）、[API.md](./API.md)（端点规范）、[SCHEMA.md](./SCHEMA.md)（数据模型变更）。

## 1. 目标与范围

为 WordTide 新增一套**管理后台（admin / back-office console）**，让运营/管理员在不直接碰数据库的情况下管理全局内容、账号与系统配置，并查看运营统计。

- **交付物**：完整控制台 = Refine 前端页面 + admin API 一套。
- **模块（全部做）**：① 内容管理 ② 用户与账号管理 ③ 运营统计看板 ④ 系统配置。
- **不做**：任何个人学习数据（cards / review_logs / sentences / 个人 settings）的管理——这些是用户私有的，后台不应动。

## 2. 总体架构

```
浏览器 ──(隐藏入口 /{ADMIN_ENTRY}/*)──► Next.js(Refine) ──(cookie: wt_token + wt_admin_gate)──► FastAPI /api/admin/* ──► PostgreSQL
```

- 后端：在现有 FastAPI（`backend/app`）新增 admin 路由与 `require_admin` 依赖；业务数据沿用现有 SQLAlchemy 模型与 session。
- 前端：在现有 Next.js App Router（`frontend/src/app`）中以动态段 `[adminEntry]` 承载后台，用 Refine 提供 CRUD 框架；复用现有 Tailwind v4 + shadcn/ui 视觉。
- 鉴权：沿用现有 JWT-in-httpOnly-cookie（`wt_token`），后台额外要求 `is_admin` 与门禁 cookie `wt_admin_gate`。

## 3. 管理员身份与权限

### 3.1 数据模型

`User`（`backend/app/models.py:32`）新增两个布尔字段：

- `is_admin: bool = False` —— 是否管理员。
- `is_disabled: bool = False` —— 禁用/软删标记（见 §5.4）。

`Requester`（`backend/app/security.py:77`）扩展 `is_admin` / `is_disabled`；`get_requester:85` 在 `session.get(User, user_id)` 时即可带出，无需额外查询。

### 3.2 `require_admin` 依赖

仿 `require_user:113` 新增 `require_admin`：

- 必须是已登录用户（非游客）；
- `is_admin == True` 且 `is_disabled == False`；
- 否则返回 `403`。
- **同时校验门禁 cookie `wt_admin_gate` 有效**（见 §4）。

JWT payload 仍只有 `{sub, exp, iat}`（`security.py:57`），不塞 `is_admin`；`require_admin` 内通过 `Requester` 携带的 `is_admin` 判断，天然反映账号变更与吊销。

### 3.3 首个超管引导（启动即建）

在 `backend/app/main.py` 的 `lifespan:31` 中：

- 读 `ADMIN_EMAIL` / `ADMIN_PASSWORD`（来自 `.env`）；
- 若对应邮箱账号不存在 → 创建 `is_admin=True, is_verified=True` 的用户；
- 若已存在 → 仅确保 `is_admin=True`（**不改密码、不重复创建**，幂等）；
- 不暴露任何注册入口给管理员角色。

### 3.4 禁用 / 软删的即时生效

- `get_requester:85` 对 `is_disabled` 用户拒绝（视为游客/未授权）；
- 登录接口对 `is_disabled` 返回 `403`；
- 禁用操作同时置 `token_valid_after = now()`，复用 `_jwt_revoked:106` 使其已签发的 JWT 立即失效。

## 4. 安全入口（隐藏路由 + 管理口令门）

### 4.1 隐藏前端路由

- 后台前端不挂在可预测的 `/admin`，而是动态段 `frontend/src/app/[adminEntry]/...`；
- 实际前缀由环境变量 `NEXT_PUBLIC_ADMIN_ENTRY` 决定（默认给一个非 `/admin` 的随机串，如 `x9f2-console`）；
- layout 内比对 `params.adminEntry === process.env.NEXT_PUBLIC_ADMIN_ENTRY`，不符直接 404；
- **API 前缀保持 `/api/admin`**，不靠隐藏，只靠 `require_admin` 守卫——真正的攻击面是前端登录页，故只模糊前端路由。

### 4.2 进入口令门（独立管理口令）

- 环境变量 `ADMIN_GATE_PASSWORD`（与登录密码**完全独立**）；
- 进入控制台后，前端先弹窗要求输入该口令，调 `POST /api/admin/gate/verify {gate_password}`；
- 后端用 `hmac.compare_digest` 常量时间比较；成功下发短期 httpOnly cookie `wt_admin_gate`（samesite=lax，TTL≈15min）；
- `require_admin`（§3.2）必须看到有效的 `wt_admin_gate` 才放行 → 即使 `wt_token` JWT 泄露，没有门禁口令也进不了任何后台接口；
- 门禁 cookie 过期后前端重新弹窗校验（用户无感重输口令）。

> 注意：`gate/verify` 自身**只需 `is_admin`**（不要要求门禁 cookie，否则死锁）；其余 `/api/admin/*` 全部要求门禁 cookie。

## 5. 安全加固清单

| 项 | 做法 |
|---|---|
| 基础守卫 | 所有写操作走 `require_admin`（非游客 + `is_admin` + 未禁用 + 门禁 cookie） |
| 敏感操作重验密码 | 删词书 / 禁用或软删账号 / 重置 `fsrs_params` / 改 `app_state` 等，请求体带登录密码 `password`，后端 `verify_password` 校验后才执行（推荐服务端校验，优于前端预校验） |
| 管理接口独立限速 | 对 `/api/admin/*` 加轻量速率限制中间件（按管理员或 IP），与用户接口隔离 |
| 用户删除=软删 | 删除账号仅置 `is_disabled=True`，不物理删除，保留其数据与审计痕迹 |
| 审计留痕 | 破坏性/写操作写 `admin_audit`（见 §7、[SCHEMA.md](./SCHEMA.md)） |

## 6. 后台 API 设计（`/api/admin/*`）

全部 `require_admin`（含门禁 cookie）。端点全表见 [API.md](./API.md)。分组：

- **gate / self**：`POST /gate/verify`（门禁口令）、`POST /self/verify`（敏感操作重验登录密码）。
- **内容管理**：内置词书 CRUD；词书内单词 CRUD + 编辑 ecdict 回填释义；词典 `search` / `reimport` / `backfill`；导入任务列表、`pending_words` 列表与重试。
- **用户管理**：列表/搜索、详情、disable/enable、set-admin、soft-delete。
- **系统配置**：`app_state` 读写、`fsrs_params` 查看/重置、`settings` 读写、`ecdict-meta`。
- **运营统计**：`overview`（汇总卡片）、`learning`（复用 `/insights`）、`imports` 监控、`content-growth`。
- **审计**：`GET /audit`。

## 7. 审计

新增 `admin_audit` 表（详见 [SCHEMA.md](./SCHEMA.md)）：

```
id, admin_user_id, action, target_type, target_id, detail, created_at
```

- 所有破坏性/写操作（create / update / delete / disable / reset / set / soft-delete）落一条记录；
- 后台 `GET /audit` 可按时间倒序查看；
- `gate` 进入控制台也可记一条 `admin_login` 审计。

## 8. 前端设计（Refine @ 隐藏入口）

- 安装 Refine（`@refinedev/core` + Next.js 路由适配 + **自定义 dataProvider** 对接 `/api/admin`，因现有 API 非标准 REST）；
- `frontend/src/lib/api.ts` 改为读 `NEXT_PUBLIC_API_URL`（默认 `http://localhost:8000`），保留 `credentials: "include"`；
- 嵌套 layout 包 Refine providers，dataProvider 走 cookie 鉴权；
- 守卫：未登录或 `!is_admin` → 跳 `/login`；进入先弹管理口令门（§4.2）；
- `AuthProvider` 的 `me` 返回扩展 `is_admin`、`is_disabled`；
- 页面：Dashboard / 词书 / 单词 / 词典 / 导入与 pending / 用户 / 系统配置 / 统计 / 审计。

## 9. 实施顺序（后端先行）

1. **Phase A1 迁移**：`is_admin` / `is_disabled` + `admin_audit` 模型 → alembic 迁移。
2. **Phase A2 安全**：`require_admin`、`Requester` 扩展、超管引导、`gate/verify` + `wt_admin_gate`、`self/verify`、禁用即时生效、`/api/admin/*` 限速、`.env.example`。
3. **Phase A3 routers**：`/api/admin/*` 全套 + 限速接入 + 审计写入。
4. **Phase B4 脚手架**：Refine 集成、隐藏入口路由、守卫与门禁、`AuthMe` 扩展、`NEXT_PUBLIC_API_URL`。
5. **Phase B5 页面**：四模块 + 审计页。

## 10. 关键文件与改动点（已核实路径/行号）

| 文件 | 行号 | 改动 |
|---|---|---|
| `backend/app/models.py` | 32 | `User` 增 `is_admin` / `is_disabled`；新增 `AdminAudit` |
| `backend/app/security.py` | 25,57,77,85,106,113 | `Requester` 扩字段；新增 `require_admin`；门禁/重验依赖 |
| `backend/app/main.py` | 31,54,67-76 | `lifespan` 加超管引导；注册 admin 路由 |
| `backend/app/routers/admin_routes.py` | — | 新建（或 `admin/` 包） |
| `backend/scripts/import_ecdict.py` | 54-82 | 后台 `reimport` 触发其 `main()` |
| `backend/app/ecdict.py` | 84 | 后台 `backfill` 复用 `backfill_wordbook` |
| `frontend/src/lib/api.ts` | 4 | 改读 `NEXT_PUBLIC_API_URL` |
| `frontend/src/app/[adminEntry]/...` | — | 新建隐藏入口 + Refine layout |
| `frontend/src/components/AuthProvider.tsx` | — | `me` 返回 `is_admin` / `is_disabled` |

## 11. 风险与待决

- **Refine 与 Tailwind v4 + shadcn 共存**：Refine 走 headless + Tailwind 适配器，避免引入 Ant Design 体系。
- **自定义 dataProvider**：`/api/admin/*` 非标准 REST，列表分页/过滤/排序需手写映射到后端查询参数。
- **限速状态共享**：先用进程内简单中间件；多 worker/多实例时需换 Redis。
- **超管引导幂等**：每次启动检查，已存在仅确保 `is_admin`，不覆盖密码。
