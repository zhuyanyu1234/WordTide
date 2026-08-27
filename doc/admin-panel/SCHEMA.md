# 数据库变更（Schema / Migration）

> 与 [DESIGN.md](./DESIGN.md) §3、§7 对应。改动落在 `backend/app/models.py` 与新增 Alembic 迁移。

## 1. `User` 新增字段

```sql
ALTER TABLE users
  ADD COLUMN is_admin    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN is_disabled BOOLEAN NOT NULL DEFAULT FALSE;
```

SQLAlchemy 模型（`backend/app/models.py:32` `User` 内）：

```python
is_admin: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
is_disabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
```

- `is_admin=False` 默认：现有注册用户不受影响。
- `is_disabled=False` 默认：现有账号保持可用。

## 2. 新增 `admin_audit` 表

```sql
CREATE TABLE admin_audit (
    id             BIGSERIAL PRIMARY KEY,
    admin_user_id  BIGINT        NOT NULL,
    action         TEXT          NOT NULL,   -- create/update/delete/disable/reset/set/soft_delete/admin_login
    target_type    TEXT          NOT NULL,   -- user/wordbook/word/ecdict/app_state/fsrs_params/settings
    target_id      TEXT,                      -- 受影响对象 id（可空）
    detail         TEXT,                      -- 人类可读描述/变更摘要
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_audit_created ON admin_audit (created_at DESC);
```

SQLAlchemy 模型建议（新建 `AdminAudit`）：

```python
class AdminAudit(Base):
    __tablename__ = "admin_audit"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    admin_user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    target_type: Mapped[str] = mapped_column(Text, nullable=False)
    target_id: Mapped[str | None] = mapped_column(Text)
    detail: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
```

## 3. 生成并应用迁移

```bash
cd backend
# 1) 改完 models.py 后，自动生成迁移（会比对当前 DB 与模型）
uv run alembic revision --autogenerate -m "add admin fields and audit table"
# 2) 人工核对 versions/ 下新文件（确认只含上述两处变更）
# 3) 应用
uv run alembic upgrade head
```

> 注意：`ecdict` 表由 `backend/scripts/import_ecdict.py` 用裸 DDL 创建，**不在** Alembic 管理内；`admin_audit` 与 `User` 字段走 Alembic。

## 4. 环境变量（新增）

后端 `backend/.env`（并新建 `backend/.env.example` 留样）：

```dotenv
# ── 管理后台（admin console）──
# 首个超级管理员：启动时若不存在则自动创建 is_admin=true 账号
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=change-me-strong
# 进入后台的独立管理口令（与登录密码无关）
ADMIN_GATE_PASSWORD=another-strong-gate
```

前端 `frontend/.env.local`（或 `.env`）：

```dotenv
# 后端 API 地址（api.ts 读取，默认 http://localhost:8000）
NEXT_PUBLIC_API_URL=http://localhost:8000
# 后台隐藏入口路由前缀（前端路由动态段比对，不符 404）
NEXT_PUBLIC_ADMIN_ENTRY=x9f2-console
```

## 5. 幂等与回滚

- 超管引导（`main.py` lifespan）幂等：已存在仅确保 `is_admin`，不覆盖密码。
- 回滚：`uv run alembic downgrade -1` 可撤销本次迁移（视需要）。
- 软删用户不物理删除，`is_disabled` 可经 `enable` 恢复。
