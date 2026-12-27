"""
PDFpack Health Check Routes.
- /health: Minimal liveness probe (never exposes internals or versions).
- /health/ready: Readiness probe checking real storage, DB, Redis, and worker status.
"""

from __future__ import annotations

import asyncio
import os
from fastapi import APIRouter, Response, status

from pdfpack_api.config import settings
from pdfpack_api.repository import repo
from pdfpack_common.db import is_postgres_enabled, check_postgres_health
from pdfpack_common.redis_pool import get_async_redis
from pdfpack_common.tasks import TaskQueue

router = APIRouter(tags=["Health"])


@router.get("/health")
async def health_check():
    """Minimal liveness probe."""
    return {"status": "healthy"}


@router.get("/health/ready")
async def readiness_check(response: Response):
    """Checks real dependency readiness using boolean flags only (no versions or hostnames)."""
    vault_ok = False
    try:
        settings.VAULT_DIR.mkdir(parents=True, exist_ok=True)
        vault_ok = os.access(settings.VAULT_DIR, os.W_OK)
    except Exception:
        vault_ok = False

    redis_ok = False
    client = get_async_redis(getattr(settings, "REDIS_URL", None), socket_timeout=1.0)
    if client is not None:
        try:
            redis_ok = bool(await client.ping())
        except Exception:
            redis_ok = False

    if is_postgres_enabled():
        db_ok = await check_postgres_health(settings.DATABASE_URL)
    else:
        db_ok = await asyncio.to_thread(repo.check_health)

    worker_active = await asyncio.to_thread(TaskQueue.is_worker_fleet_active)

    # Core readiness requires writable vault + healthy database (Redis required in production-like envs)
    ready = vault_ok and db_ok and (redis_ok if settings.is_production_like else True)
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return {
        "status": "ready" if ready else "degraded",
        "dependencies": {
            "vault": vault_ok,
            "database": db_ok,
            "redis": redis_ok,
            "worker_fleet": worker_active,
        },
    }
