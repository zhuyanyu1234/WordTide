"""fsrs personal params: per-user optimized scheduler weights

Revision ID: e8f9a0b1c2d3
Revises: d7e8f9a0b1c2
Create Date: 2026-08-22

FSRS 参数自动优化（对应 TODO 二期「FSRS 参数优化」）：
users 的 review_logs 由后台任务喂给 py-fsrs Optimizer 训练个人权重，
存入 fsrs_params.parameters（21 维 JSON），复习调度按用户加载。
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used to tell Alembic.
revision: str = 'e8f9a0b1c2d3'
down_revision: Union[str, Sequence[str], None] = 'd7e8f9a0b1c2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'fsrs_params',
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('parameters', sa.JSON(), nullable=False),
        sa.Column('review_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('train_loss', sa.Float(), nullable=True),
        sa.Column('status', sa.Text(), nullable=False, server_default='ok'),
        sa.Column('message', sa.Text(), nullable=True),
        sa.Column(
            'updated_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint('user_id'),
    )


def downgrade() -> None:
    op.drop_table('fsrs_params')
