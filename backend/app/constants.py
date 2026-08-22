"""全局常量。"""

# 游客 user_id：固定 1，不入 users 表；游客数据每日重置
GUEST_USER_ID = 1

# 游客 AI 造句全局每日配额（所有游客共享，用完当天不能再造句）
GUEST_SENTENCE_DAILY_LIMIT = 20

# 每用户自建词书数量上限（防滥用）
MAX_USER_WORDBOOKS = 100
