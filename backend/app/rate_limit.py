"""进程内滑动窗口限流（单进程部署足够；多进程需换 Redis 等共享存储）。

用法：
    check(key, limit, window, msg)  # 窗口内达到上限 → 429（不记录本次）
    record(key)                      # 记录一次失败/请求
    clear(key)                       # 成功后清零（仅失败计数场景用）
"""

import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

_buckets: dict[str, deque[float]] = defaultdict(deque)
_MAX_KEYS = 10_000  # 键空间保护：被恶意撑大时整体清空重来


def client_ip(request: Request) -> str:
    """直连客户端 IP。本地/单机部署可信；上反向代理后需在代理层注入真实 IP。"""
    return request.client.host if request.client else "unknown"


def _prune(key: str, window: float) -> None:
    q = _buckets[key]
    cutoff = time.monotonic() - window
    while q and q[0] <= cutoff:
        q.popleft()


def check(key: str, limit: int, window: float, message: str) -> None:
    if len(_buckets) > _MAX_KEYS:
        _buckets.clear()
    _prune(key, window)
    if len(_buckets[key]) >= limit:
        raise HTTPException(status_code=429, detail=message)


def record(key: str) -> None:
    _buckets[key].append(time.monotonic())


def clear(key: str) -> None:
    _buckets.pop(key, None)
