"""
Shared Redis connection pool management for PDFpack API and Worker Fleet.
Eliminates per-request TCP connection churn and provides clean shutdown hooks.
"""

from __future__ import annotations

import threading
from typing import Optional

from pdfpack_common.logger import get_logger
from pdfpack_common.settings import get_redis_url

logger = get_logger("pdfpack_common.redis_pool")

_sync_lock = threading.Lock()
_sync_pools: dict[str, object] = {}
_async_pools: dict[str, object] = {}


def get_sync_redis(redis_url: Optional[str] = None, socket_timeout: float = 3.0):
    """Returns a pooled synchronous Redis client (thread-safe). Do NOT call .close() on the pool."""
    url = redis_url or get_redis_url()
    if not url:
        return None
    try:
        import redis as sync_redis

        with _sync_lock:
            pool = _sync_pools.get(url)
            if pool is None:
                pool = sync_redis.ConnectionPool.from_url(
                    url,
                    decode_responses=True,
                    max_connections=32,
                    socket_connect_timeout=1.5,
                    socket_timeout=socket_timeout,
                    health_check_interval=30,
                )
                _sync_pools[url] = pool
        return sync_redis.Redis(connection_pool=pool)
    except Exception as e:
        logger.debug("sync_redis_pool_unavailable", error=str(e))
        return None


def get_async_redis(redis_url: Optional[str] = None, socket_timeout: float = 2.0):
    """Returns a pooled asyncio Redis client for FastAPI routes and background relays."""
    url = redis_url or get_redis_url()
    if not url:
        return None
    try:
        import redis.asyncio as aioredis

        pool = _async_pools.get(url)
        if pool is None:
            pool = aioredis.ConnectionPool.from_url(
                url,
                decode_responses=True,
                max_connections=64,
                socket_connect_timeout=1.5,
                socket_timeout=socket_timeout,
                health_check_interval=30,
            )
            _async_pools[url] = pool
        return aioredis.Redis(connection_pool=pool)
    except Exception as e:
        logger.debug("async_redis_pool_unavailable", error=str(e))
        return None


def reset_sync_pools() -> None:
    """Disconnects and clears all synchronous Redis connection pools."""
    with _sync_lock:
        for url, pool in list(_sync_pools.items()):
            try:
                pool.disconnect()
            except Exception as e:
                logger.debug("sync_redis_pool_disconnect_error", error=str(e), url=url)
        _sync_pools.clear()


async def close_async_pools() -> None:
    """Cleanly disconnects all async Redis connection pools on application shutdown."""
    for url, pool in list(_async_pools.items()):
        try:
            await pool.disconnect()
        except Exception as e:
            logger.debug("async_redis_pool_disconnect_error", error=str(e), url=url)
    _async_pools.clear()
