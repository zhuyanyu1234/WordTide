# 词汐 WordTide · Makefile
# 用法: make db / migrate / ecdict / seed / api / web / dev / backup
SHELL := /bin/bash

.PHONY: db api web migrate seed dev ecdict backup

## 起 PostgreSQL 16 (docker compose)
db:
	docker compose up -d

## 下载并导入 ECDICT 到 PG（首次 ~10min；磁盘紧先用 mini 版）
ecdict:
	uv run --project backend backend/scripts/download_ecdict.py
	uv run --project backend backend/scripts/import_ecdict.py

## 起后端 API (FastAPI @ :8000)
api:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

## 起前端 (Next.js @ :3000)
web:
	cd frontend && pnpm dev

## 应用数据库迁移
migrate:
	cd backend && uv run alembic upgrade head

## 灌入内置高频词书（3000 词，W2 实现）
seed:
	cd backend && uv run python -m scripts.seed_freq_book

## 备份数据库（pg_dump 导出 gzip SQL 到 backups/，保留最近 20 份）
backup:
	bash scripts/backup.sh

## 并行起前后端（开发）
dev:
	@echo ">> 并行启动 api (:8000) + web (:3000)"
	@setsid $(MAKE) api > /tmp/wt-api.log 2>&1 & \
	setsid $(MAKE) web > /tmp/wt-web.log 2>&1 & \
	@echo ">> api 日志: /tmp/wt-api.log | web 日志: /tmp/wt-web.log"