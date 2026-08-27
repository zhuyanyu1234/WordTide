"""WordTide 后端入口：FastAPI 应用实例 + CORS + 健康检查。"""

import logging
from contextlib import asynccontextmanager

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.config import ALLOWED_ORIGINS
from app.fsrs_auto_train import start_fsrs_optimizer_task
from app.guest_reset import start_guest_reset_task
from app.routers import (
    auth_routes,
    browse_routes,
    feed_routes,
    fsrs_routes,
    import_routes,
    sentences_routes,
    settings_routes,
    spell_routes,
    stats_routes,
    wordbooks,
)

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(app: FastAPI):
    start_guest_reset_task()
    start_fsrs_optimizer_task()
    yield


app = FastAPI(title="WordTide API", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """基础安全响应头（API 仅返回 JSON，CSP 留给前端层/边缘处理）。"""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    return response


# 一期仅本地前端（Next.js @ localhost:3000）跨域调用
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    """W1 验收门：存活探针。"""
    return {"status": "ok"}


app.include_router(auth_routes.router)
app.include_router(wordbooks.router)
app.include_router(import_routes.router)
app.include_router(feed_routes.router)
app.include_router(settings_routes.router)
app.include_router(sentences_routes.router)
app.include_router(stats_routes.router)
app.include_router(browse_routes.router)
app.include_router(spell_routes.router)
app.include_router(fsrs_routes.router)
