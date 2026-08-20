"""WordTide 后端入口：FastAPI 应用实例 + CORS + 健康检查。"""

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import (
    browse_routes,
    feed_routes,
    import_routes,
    sentences_routes,
    settings_routes,
    spell_routes,
    stats_routes,
    wordbooks,
)

app = FastAPI(title="WordTide API", version="0.1.0")

# 一期仅本地前端（Next.js @ localhost:3000）跨域调用
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    """W1 验收门：存活探针。"""
    return {"status": "ok"}


app.include_router(wordbooks.router)
app.include_router(import_routes.router)
app.include_router(feed_routes.router)
app.include_router(settings_routes.router)
app.include_router(sentences_routes.router)
app.include_router(stats_routes.router)
app.include_router(browse_routes.router)
app.include_router(spell_routes.router)
