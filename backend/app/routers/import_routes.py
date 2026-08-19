"""导入路由 — 对应技术设计文档 §7.5。

上传词表文件触发后台导入任务，返回 task_id；前端轮询进度。
"""

from fastapi import APIRouter, Form, HTTPException, UploadFile

from app import import_service
from app.database import async_session
from app.schemas import ImportProgress

router = APIRouter(prefix="/api/import", tags=["import"])


MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


@router.post("", response_model=dict[str, str])
async def import_file(
    file: UploadFile,
    wordbook_id: int = Form(...),
) -> dict[str, str]:
    """上传文件并启动异步导入，返回 {"task_id": "xxx"}。"""
    raw = await file.read()
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"文件过大，最大 {MAX_UPLOAD_BYTES // 1024 // 1024} MB",
        )
    task_id = import_service.start_import(
        async_session, wordbook_id, file.filename or "import.txt", raw
    )
    return {"task_id": task_id}


@router.get("/{task_id}", response_model=ImportProgress)
async def import_progress(task_id: str) -> ImportProgress:
    """查询导入任务进度。"""
    task = import_service.get_task(task_id)
    if task is None:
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