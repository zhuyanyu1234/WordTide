"""GET /api/fsrs/status — 个人 FSRS 权重状态（训练进度可见性）。"""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app import fsrs_optimizer
from app.database import get_session
from app.models import FsrsParams
from app.security import Requester, get_requester

router = APIRouter(prefix="/api/fsrs", tags=["fsrs"])


class FsrsStatusOut(BaseModel):
    personalized: bool
    review_count: int
    min_required: int
    next_train_at_reviews: int
    trained_at: datetime | None = None


@router.get("/status", response_model=FsrsStatusOut)
async def fsrs_status(
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(FsrsParams, requester.user_id)
    review_count = await fsrs_optimizer.count_reviews(session, requester.user_id)
    personalized = row is not None and row.status == "ok"
    next_at = (
        row.review_count + fsrs_optimizer.RETRAIN_EVERY
        if row is not None
        else fsrs_optimizer.MIN_REVIEWS
    )
    return FsrsStatusOut(
        personalized=personalized,
        review_count=review_count,
        min_required=fsrs_optimizer.MIN_REVIEWS,
        next_train_at_reviews=max(next_at, fsrs_optimizer.MIN_REVIEWS),
        trained_at=row.updated_at if row is not None else None,
    )
