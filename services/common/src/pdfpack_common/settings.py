"""
Shared environment configuration helpers for pdfpack-common, pdfpack-api, and pdfpack-worker.
Centralizes parsing so services do not scatter raw os.getenv defaults across modules.
"""

from __future__ import annotations

import os
from pathlib import Path


def env_str(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def env_int(name: str, default: int, *, minimum: int | None = None) -> int:
    raw = os.getenv(name)
    try:
        val = int(raw) if raw is not None else default
    except (TypeError, ValueError):
        val = default
    if minimum is not None and val < minimum:
        return minimum
    return val


def get_log_level(default: str = "INFO") -> str:
    return env_str("LOG_LEVEL", default).upper() or default


def get_vault_dir() -> Path:
    return Path(env_str("VAULT_DIR", "/data/vault") or "/data/vault")


def get_redis_url() -> str | None:
    val = env_str("REDIS_URL", "")
    return val or None


def get_database_url() -> str | None:
    val = env_str("DATABASE_URL", "")
    return val or None


def is_postgres_enabled() -> bool:
    return env_bool("USE_POSTGRES", False)


def get_repo_max_cached_docs() -> int:
    return env_int("REPO_MAX_CACHED_DOCS", 12, minimum=1)


def get_worker_ocr_concurrency() -> int:
    return env_int("WORKER_OCR_CONCURRENCY", 3, minimum=1)


def get_worker_max_concurrent_docs() -> int:
    return env_int("WORKER_MAX_CONCURRENT_DOCS", 2, minimum=1)


def get_ocr_page_timeout_seconds() -> int:
    return env_int("OCR_PAGE_TIMEOUT_SECONDS", 45, minimum=5)
