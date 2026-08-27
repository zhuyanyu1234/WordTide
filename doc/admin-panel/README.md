# 管理后台（后台）技术文档

本目录收录 WordTide 管理后台（admin / back-office console）的设计共识、任务分解、API 与数据模型变更。

> 状态：设计阶段已完成（经 grill 访谈逐轮确认），**尚未开始编码**。实施顺序见 [TASKS.md](./TASKS.md)。

## 文档索引

- [DESIGN.md](./DESIGN.md) — 总体设计方案（定位、权限、安全入口、前端、后端、实施顺序）
- [TASKS.md](./TASKS.md) — 实施任务分解与进度（即“这一步的 Todo”）
- [API.md](./API.md) — 后台 API（`/api/admin/*`）端点规范
- [SCHEMA.md](./SCHEMA.md) — 数据库变更（新增字段 / 审计表 / 迁移命令）

## 关键结论速览

- **交付物**：完整控制台（Refine 前端 + admin API 一套）。
- **安全入口**：前端路由前缀由环境变量 `ADMIN_ENTRY` 控制（默认随机串，**不挂 `/admin`**）；进后台还需一道独立管理口令 `ADMIN_GATE_PASSWORD`。
- **权限模型**：`User.is_admin` 布尔 + `require_admin` 依赖；首个超管由 `ADMIN_EMAIL` / `ADMIN_PASSWORD` 在启动时引导创建。
- **模块**：内容管理 / 用户与账号 / 运营统计 / 系统配置，全部做。
- **审计**：破坏性操作写 `admin_audit`。
- **顺序**：后端先行（迁移 → security → routers）→ 再 Refine 前端。

## 与现有代码的关系（已核实）

| 关注点 | 现状 | 改动落点 |
|---|---|---|
| 用户模型 | `backend/app/models.py:32` `User`，无角色字段 | 增 `is_admin` / `is_disabled` |
| 鉴权 | `backend/app/security.py` `get_requester:85`、`require_user:113`；JWT cookie `wt_token:25`，payload `{sub,exp,iat}:57` | 增 `require_admin`，`Requester` 带 `is_admin`/`is_disabled` |
| 启动 | `backend/app/main.py:31` `lifespan` 起 guest_reset + fsrs_optimizer | 加超管引导 |
| 路由注册 | `backend/app/main.py:67-76` include 各 router | 加 admin router |
| CORS | `backend/app/main.py:54` 仅 `localhost:3000` | 入口同源，无需改 |
| 前端 | `frontend/src/lib/api.ts` 硬编码 `localhost:8000`；Next.js App Router + Tailwind v4 + shadcn/ui | 改读 `NEXT_PUBLIC_API_URL`；新增 `[adminEntry]` 路由 |
| 词典源 | `data/stardict.db`（812M，3,402,564 行）；`backend/scripts/import_ecdict.py` | 后台触发重导入/回填 |
| 种子 | `backend/scripts/seed_freq_book.py` 建内置词书 `BNC/COCA 高频3000` | 后台可管理 |
