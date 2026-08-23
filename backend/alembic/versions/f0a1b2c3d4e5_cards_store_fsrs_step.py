"""cards store fsrs step: fix learning-step reset on every review

Revision ID: f0a1b2c3d4e5
Revises: e8f9a0b1c2d3
Create Date: 2026-08-23

问题（自 W3 起存在）：py-fsrs 6 的学习步骤 step 未入库，每次复习经
DB 往返后 step 归零 —— Learning 卡评 Good 永远停在第 0 步（10 分钟档循环），
无法按 1min→10min→Review 正常毕业。本迁移补 cards.step 列；
存量行 step=NULL 由应用按 0 处理（与旧行为一致），复习一次后即写入真实值。
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used to tell Alembic.
revision: str = 'f0a1b2c3d4e5'
down_revision: Union[str, Sequence[str], None] = 'e8f9a0b1c2d3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('cards', sa.Column('step', sa.SmallInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column('cards', 'step')
