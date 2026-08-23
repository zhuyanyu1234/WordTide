"""FSRS 优化状态与手动触发 — GET /api/fsrs/status + POST /api/fsrs/optimize。"""

import asyncio
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app import fsrs_optimizer as fopt
from app.database import async_session, get_session
from app.models import FsrsParams, Setting
from app.security import Requester, get_requester, require_user

router = APIRouter(prefix="/api/fsrs", tags=["fsrs"])


class TierStatus(BaseModel):
    """两级权重中一层的训练状态。"""

    active: bool  # 该层权重是否参与调度
    review_count: int
    min_required: int
    next_train_at_reviews: int
    status: str = "none"  # none/ok/failed/insufficient
    trained_at: datetime | None = None


class FsrsStatusOut(BaseModel):
    personalized: bool  # 个人权重是否生效（False 时回退全局/默认）
    tier: str  # 生效层级：personal/global/default
    personal: TierStatus
    # `global` 是 Python 关键字，字段名用 global_，序列化别名输出 "global"
    global_: TierStatus = Field(alias="global")
    recommended_retention: float | None = None  # 建议记忆率（个人优先，无则全局）
    desired_retention: float

    model_config = {"populate_by_name": True}


class OptimizeAction(BaseModel):
    triggered: bool
    status: str  # trained/skipped
    detail: str = ""


class OptimizeOut(BaseModel):
    personal: OptimizeAction
    global_: OptimizeAction = Field(alias="global")

    model_config = {"populate_by_name": True}


def _tier(row: FsrsParams | None, n: int, min_required: int, retrain: int) -> TierStatus:
    if row is None:
        return TierStatus(
            active=False,
            review_count=n,
            min_required=min_required,
            next_train_at_reviews=min_required,
        )
    return TierStatus(
        active=row.status == "ok",
        review_count=n,
        min_required=min_required,
        next_train_at_reviews=row.review_count + retrain
        if row.status == "ok"
        else max(row.review_count + fopt.RETRY_BACKOFF, min_required),
        status=row.status,
        trained_at=row.updated_at,
    )


@router.get("/status", response_model=FsrsStatusOut)
async def fsrs_status(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    personal_row = await session.get(FsrsParams, requester.user_id)
    global_row = await session.get(FsrsParams, fopt.GLOBAL_USER_ID)
    n_personal = await fopt.count_reviews(session, requester.user_id)
    n_global = await fopt.count_reviews(session, fopt.GLOBAL_USER_ID)
    personal = _tier(personal_row, n_personal, fopt.MIN_REVIEWS, fopt.RETRAIN_EVERY)
    global_tier = _tier(
        global_row, n_global, fopt.GLOBAL_MIN_REVIEWS, fopt.GLOBAL_RETRAIN_EVERY
    )
    settings = await session.get(Setting, requester.user_id)
    recommended = None
    if personal_row is not None and personal_row.status == "ok":
        recommended = personal_row.recommended_retention
    if recommended is None and global_row is not None and global_row.status == "ok":
        recommended = global_row.recommended_retention
    return FsrsStatusOut(
        personalized=personal.active,
        tier="personal"
        if personal.active
        else ("global" if global_tier.active else "default"),
        personal=personal,
        global_=global_tier,
        recommended_retention=recommended,
        desired_retention=settings.desired_retention if settings else 0.9,
    )


async def _train_logged(coro, label: str) -> None:
    """fire-and-forget 包装：异常必记日志，不产生未观察任务。"""
    try:
        await coro
    except Exception:  # noqa: BLE001
        import logging

        logging.getLogger("wordtide.fsrs_routes").exception(
            "optimize 触发的训练异常 label=%s", label
        )


@router.post("/optimize", response_model=OptimizeOut)
async def fsrs_optimize(
    requester: Annotated[Requester, Depends(require_user)],
    session: AsyncSession = Depends(get_session),
):
    """「立即优化」：检查个人与全局两级，任一达标即异步训练（不阻塞响应）。

    返回的是「本次触发了什么」；训练在后台进行，前端轮询 status 看结果。
    """
    personal_due = await fopt.user_due_for_training(session, requester.user_id)
    global_due = await fopt.global_due_for_training(session)

    if personal_due:
        asyncio.create_task(
            _train_logged(
                fopt.train_user(async_session, requester.user_id), "personal"
            )
        )
        personal_action = OptimizeAction(
            triggered=True, status="trained", detail="已在后台开始训练"
        )
    else:
        n = await fopt.count_reviews(session, requester.user_id)
        personal_action = OptimizeAction(
            triggered=False,
            status="skipped",
            detail=f"{n}/{fopt.MIN_REVIEWS} 条，未达训练阈值",
        )

    if global_due:
        asyncio.create_task(
            _train_logged(fopt.train_global(async_session), "global")
        )
        global_action = OptimizeAction(
            triggered=True, status="trained", detail="已在后台开始全局训练"
        )
    else:
        n_g = await fopt.count_reviews(session, fopt.GLOBAL_USER_ID)
        reason = (
            f"{n_g}/{fopt.GLOBAL_MIN_REVIEWS} 条，未达阈值"
            if n_g < fopt.GLOBAL_MIN_REVIEWS
            else "全局训练防抖中（≤1次/小时）或暂无需重训"
        )
        global_action = OptimizeAction(triggered=False, status="skipped", detail=reason)

    return OptimizeOut(personal=personal_action, global_=global_action)
