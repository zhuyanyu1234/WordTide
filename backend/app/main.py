"""WordTide 后端入口：FastAPI 应用实例 + CORS + 健康检查。

对应技术设计文档 §1/§3：后端 localhost:8000，前端 localhost:3000。
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import import_routes, wordbooks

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
