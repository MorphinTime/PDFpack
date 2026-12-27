"""
PostgreSQL 16 async engine & session management (SQLAlchemy 2.0 + asyncpg).
Provides connection pooling, advisory locks for CAS ref-count deletes, and readiness probes.
"""

from __future__ import annotations

from typing import Optional

from pdfpack_common.logger import get_logger
from pdfpack_common.settings import env_int, get_database_url, is_postgres_enabled as _is_pg_enabled

logger = get_logger("pdfpack_common.db")

_engine = None
_session_factory = None


def is_postgres_enabled() -> bool:
    """Returns True when USE_POSTGRES is explicitly enabled."""
    return _is_pg_enabled()


def get_async_engine(database_url: Optional[str] = None):
    """Lazily initializes the shared SQLAlchemy async engine for PostgreSQL 16."""
    global _engine
    if _engine is not None:
        return _engine
    url = database_url or get_database_url()
    if not url or not url.startswith("postgresql"):
        return None
    from sqlalchemy.ext.asyncio import create_async_engine

    _engine = create_async_engine(
        url,
        pool_size=env_int("DB_POOL_SIZE", 10, minimum=1),
        max_overflow=env_int("DB_MAX_OVERFLOW", 20, minimum=0),
        pool_pre_ping=True,
        pool_recycle=1800,
        future=True,
    )
    logger.info("postgres_async_engine_initialized")
    return _engine


def get_session_factory(database_url: Optional[str] = None):
    global _session_factory
    if _session_factory is not None:
        return _session_factory
    engine = get_async_engine(database_url)
    if engine is None:
        return None
    from sqlalchemy.ext.asyncio import async_sessionmaker, AsyncSession

    _session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    return _session_factory


async def check_postgres_health(database_url: Optional[str] = None) -> bool:
    """Executes SELECT 1 against PostgreSQL without leaking errors or versions."""
    engine = get_async_engine(database_url)
    if engine is None:
        return False
    try:
        from sqlalchemy import text

        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return True
    except Exception as e:
        logger.debug("postgres_health_check_failed", error=str(e))
        return False


async def dispose_engine() -> None:
    """Cleanly closes all pooled PostgreSQL connections on shutdown."""
    global _engine, _session_factory
    if _engine is not None:
        try:
            await _engine.dispose()
        except Exception as e:
            logger.debug("postgres_engine_dispose_error", error=str(e))
        _engine = None
        _session_factory = None
