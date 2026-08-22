"""security hardening: token_valid_after + token index

Revision ID: d7e8f9a0b1c2
Revises: b3c4d5e6f7a8
Create Date: 2026-08-22

安全加固（对应 security_best_practices_report.md SEC-03/SEC-04）：
1. users.token_valid_after：改密/重置后吊销此前签发的所有 JWT
2. verify_token / reset_token 加索引（应用层已改为只存 SHA-256 哈希，
   存量明文 token 因不再匹配而自然失效，用户重新发起验证/重置即可）
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, to tell Alembic.
revision: str = 'd7e8f9a0b1c2'
down_revision: Union[str, Sequence[str], None] = 'b3c4d5e6f7a8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'users',
        sa.Column('token_valid_after', sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index('idx_users_verify_token', 'users', ['verify_token'])
    op.create_index('idx_users_reset_token', 'users', ['reset_token'])


def downgrade() -> None:
    op.drop_index('idx_users_verify_token', table_name='users')
    op.drop_index('idx_users_reset_token', table_name='users')
    op.drop_column('users', 'token_valid_after')
