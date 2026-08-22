"""导入路由 — 对应技术设计文档 §7.5。

上传词表文件触发后台导入任务，返回 task_id；前端轮询进度。
多用户：导入需登录（游客数据每日重置，导入无意义）；词书必须归属本人。
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app import import_service
from app.database import async_session, get_session
from app.schemas import ImportProgress
from app.security import Requester, get_requester, require_user
from app.user_context import get_visible_book

router = APIRouter(prefix="/api/import", tags=["import"])


MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
_READ_CHUNK = 1 << 20  # 1 MB 分块读取，超限即停，避免整体载入内存


@router.post("", response_model=dict[str, str])
async def import_file(
    requester: Annotated[Requester, Depends(require_user)],
    file: UploadFile,
    wordbook_id: int = Form(...),
    session: AsyncSession = Depends(get_session),
) -> dict[str, str]:
    """上传文件并启动异步导入，返回 {"task_id": "xxx"}。游客 → 401。"""
    await get_visible_book(session, wordbook_id, requester.user_id)
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(_READ_CHUNK)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"文件过大，最大 {MAX_UPLOAD_BYTES // 1024 // 1024} MB",
            )
        chunks.append(chunk)
    raw = b"".join(chunks)
    task_id = import_service.start_import(
        async_session, requester.user_id, wordbook_id, file.filename or "import.txt", raw
    )
    return {"task_id": task_id}


@router.get("/{task_id}", response_model=ImportProgress)
async def import_progress(
    task_id: str,
    requester: Annotated[Requester, Depends(get_requester)],
) -> ImportProgress:
    """查询导入任务进度（仅任务发起者可查）。"""
    task = import_service.get_task(task_id)
    if task is None or task.user_id != requester.user_id:
        raise HTTPException(status_code=404, detail="任务不存在")
    return ImportProgress(
        task_id=task.task_id,
        status=task.status,
        total=task.total,
        done=task.done,
        filled=task.filled,
        pending=task.pending,
        error=task.error,
    )