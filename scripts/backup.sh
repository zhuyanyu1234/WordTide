#!/usr/bin/env bash
# 备份 WordTide 数据库：pg_dump 导出 gzip SQL 到 backups/
# 用法：bash scripts/backup.sh（或 make backup）
# 容器探测：WORDTIDE_DB_CONTAINER 环境变量 > wordtide-db > 任意映射 5432 端口的运行中容器
set -euo pipefail

cd "$(dirname "$0")/.."

CONTAINER="${WORDTIDE_DB_CONTAINER:-}"

if [[ -z "$CONTAINER" ]] || ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  # docker compose 的标准容器名（make db 启动）
  if docker inspect wordtide-db --format '{{.State.Running}}' 2>/dev/null | grep -q true; then
    CONTAINER="wordtide-db"
  else
    # 兜底：找任意把 5432 端口发布到宿主机的运行中 postgres 容器（如 1Panel 托管）
    CONTAINER="$(docker ps --filter publish=5432 --format '{{.Names}}' | head -n 1)"
  fi
fi

if [[ -z "$CONTAINER" ]]; then
  echo "错误：找不到运行中的 PostgreSQL 容器，请先 make db" >&2
  exit 1
fi

# 从容器实际环境读取账号与库名，与启动方式解耦（POSTGRES_DB 未设时默认 wordtide）
env_of() {
  docker inspect "$CONTAINER" --format '{{range .Config.Env}}{{println .}}{{end}}' \
    | grep "^$1=" | cut -d= -f2 || true
}
DB_USER="$(env_of POSTGRES_USER)"
DB_NAME="$(env_of POSTGRES_DB)"
DB_USER="${DB_USER:?容器缺少 POSTGRES_USER 配置}"
DB_NAME="${DB_NAME:-wordtide}"

mkdir -p backups
OUT="backups/wordtide-$(date +%Y%m%d-%H%M%S).sql.gz"

docker exec "$CONTAINER" pg_dump -U "$DB_USER" "$DB_NAME" | gzip > "$OUT"

# 只保留最近 20 份，避免无限膨胀
ls -1t backups/wordtide-*.sql.gz 2>/dev/null | tail -n +21 | xargs -r rm -f

echo "已备份 $CONTAINER/$DB_NAME 到 $OUT（$(du -h "$OUT" | cut -f1)），保留最近 20 份"
echo "恢复方式：gunzip -c $OUT | docker exec -i $CONTAINER psql -U $DB_USER -d $DB_NAME"
