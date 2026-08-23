"""two-tier fsrs optimization + desired retention + review duration

Revision ID: a2b3c4d5e6f7
Revises: f0a1b2c3d4e5
Create Date: 2026-08-23

两级 FSRS 优化（个人 → 全局 → 默认回退）与即时记忆目标：
1. settings.desired_retention：用户自选期望记忆率（0.80-0.95，默认 0.9），
   立即改变全部复习间隔
2. fsrs_params.recommended_retention：训练后由 compute_optimal_retention
   计算的推荐记忆率（需要带耗时的日志，逐步积累后可用）
3. review_logs.duration_ms：复习耗时（前端计时上报），推荐记忆率计算的前提
4. review_logs 补 (user_id, review_datetime) 复合索引：事件触发的计数检查
   与统计查询走索引
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used to tell Alembic.
revision: str = 'a2b3c4d5e6f7'
down_revision: Union[str, Sequence[str], None] = 'f0a1b2c3d4e5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'settings',
        sa.Column(
            'desired_retention', sa.Float(), nullable=False, server_default='0.9'
        ),
    )
    op.add_column(
        'fsrs_params', sa.Column('recommended_retention', sa.Float(), nullable=True)
    )
    op.add_column(
        'review_logs', sa.Column('duration_ms', sa.Integer(), nullable=True)
    )
    op.create_index('idx_logs_user', 'review_logs', ['user_id', 'review_datetime'])


def downgrade() -> None:
    op.drop_index('idx_logs_user', table_name='review_logs')
    op.drop_column('review_logs', 'duration_ms')
    op.drop_column('fsrs_params', 'recommended_retention')
    op.drop_column('settings', 'desired_retention')
