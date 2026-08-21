"""multi-user: users table, card unique (user_id, word_id), current book to settings

Revision ID: b3c4d5e6f7a8
Revises: a1b2c3d4e5f6
Create Date: 2026-08-20

多用户改造：
1. 新建 users 表（邮箱+密码哈希+验证/找回 token）
2. 新建 app_state 表（系统 KV，游客重置日期）
3. cards 唯一约束 word_id → (user_id, word_id)（共享词书+私有进度）
4. 当前词书标记从 wordbooks.is_current 迁至 settings.current_book_id
   （共享词书下 is_current 必须按用户隔离），迁完删旧列
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b3c4d5e6f7a8'
down_revision: Union[str, Sequence[str], None] = 'a1b2c3d4e5f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('users',
    sa.Column('id', sa.BigInteger(), nullable=False),
    sa.Column('email', sa.Text(), nullable=False),
    sa.Column('password_hash', sa.Text(), nullable=False),
    sa.Column('nickname', sa.Text(), nullable=True),
    sa.Column('is_verified', sa.Boolean(), nullable=False),
    sa.Column('verify_token', sa.Text(), nullable=True),
    sa.Column('verify_token_expires', sa.DateTime(timezone=True), nullable=True),
    sa.Column('reset_token', sa.Text(), nullable=True),
    sa.Column('reset_token_expires', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('email')
    )
    # user_id=1 保留给游客，注册用户从 2 开始编号
    op.execute("SELECT setval(pg_get_serial_sequence('users', 'id'), 1)")

    op.create_table('app_state',
    sa.Column('key', sa.Text(), nullable=False),
    sa.Column('value', sa.Text(), nullable=False),
    sa.PrimaryKeyConstraint('key')
    )

    # cards：word_id 全局唯一 → (user_id, word_id) 复合唯一
    op.drop_constraint('cards_word_id_key', 'cards', type_='unique')
    op.create_unique_constraint('uq_cards_user_word', 'cards', ['user_id', 'word_id'])

    # settings：每用户当前词书
    op.add_column('settings', sa.Column('current_book_id', sa.BigInteger(), nullable=True))
    # 迁移存量数据：原 is_current 的词书 → 对应用户的 settings.current_book_id
    op.execute("""
        UPDATE settings s
        SET current_book_id = wb.id
        FROM wordbooks wb
        WHERE wb.is_current = TRUE AND wb.user_id = s.user_id
    """)
    op.drop_column('wordbooks', 'is_current')


def downgrade() -> None:
    op.add_column('wordbooks', sa.Column('is_current', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.execute("""
        UPDATE wordbooks wb
        SET is_current = TRUE
        FROM settings s
        WHERE s.current_book_id = wb.id
    """)
    op.drop_column('settings', 'current_book_id')
    op.drop_constraint('uq_cards_user_word', 'cards', type_='unique')
    op.create_unique_constraint('cards_word_id_key', 'cards', ['word_id'])
    op.drop_table('app_state')
    op.drop_table('users')
