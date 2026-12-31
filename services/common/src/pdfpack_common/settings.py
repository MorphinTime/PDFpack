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


def is_hash_precheck_enabled() -> bool:
    """Opt-in client SHA-256 duplicate precheck before uploading (False by default)."""
    return env_bool("ENABLE_HASH_PRECHECK", False)


def is_tus_upload_enabled() -> bool:
    """Opt-in tus 1.0.0 resumable upload endpoints (False by default)."""
    return env_bool("ENABLE_TUS_UPLOAD", False)


def is_rapidfuzz_enabled() -> bool:
    """RapidFuzz C++/SIMD OSA edit-distance backend (True by default; falls back to Python if missing)."""
    return env_bool("ENABLE_RAPIDFUZZ", True)


def is_re2_regex_enabled() -> bool:
    """Opt-in Google RE2 linear-time regex matcher backend (False by default)."""
    return env_bool("ENABLE_RE2_REGEX", False)


def get_repo_max_cached_docs() -> int:
    return env_int("REPO_MAX_CACHED_DOCS", 12, minimum=1)


def get_worker_ocr_concurrency() -> int:
    return env_int("WORKER_OCR_CONCURRENCY", 3, minimum=1)


def get_worker_max_concurrent_docs() -> int:
    return env_int("WORKER_MAX_CONCURRENT_DOCS", 2, minimum=1)


def get_ocr_page_timeout_seconds() -> int:
    return env_int("OCR_PAGE_TIMEOUT_SECONDS", 45, minimum=5)


def get_ocr_default_dpi() -> int:
    val = env_int("OCR_DEFAULT_DPI", 300, minimum=120)
    return min(val, 400)


def get_ocr_embedded_images_mode() -> str:
    """
    Controls OCR on embedded raster images inside NATIVE_DIGITAL pages:
    - 'deferred': index native text instantly, OCR large embedded images after unlock (default)
    - 'inline': run embedded-image OCR synchronously inside native extraction
    - 'off': skip embedded-image OCR on digital pages
    """
    mode = env_str("OCR_EMBEDDED_IMAGES_MODE", "deferred").lower()
    return mode if mode in ("off", "deferred", "inline") else "deferred"


def get_ocr_fallback_passes() -> bool:
    """When True, runs autocontrast/Sauvola/line-thinning fallback only if pass 1 yields low word count."""
    return env_bool("OCR_FALLBACK_PASSES", True)


def get_ocr_enable_sauvola_fallback() -> bool:
    """Opt-in additive Sauvola binarization run strictly after existing fallbacks (False by default)."""
    return env_bool("OCR_ENABLE_SAUVOLA_FALLBACK", False)


def get_ocr_enable_denoise_fallback() -> bool:
    """When True, runs 3x3 median denoise before Sauvola inside the low-yield fallback path."""
    return env_bool("OCR_ENABLE_DENOISE_FALLBACK", False)


def get_ocr_enable_deskew() -> bool:
    """Opt-in deskew inside the low-yield fallback path only (False by default for zero P&ID risk)."""
    return env_bool("OCR_ENABLE_DESKEW", False)


def get_ocr_enable_upscale_fallback() -> bool:
    """Opt-in 1.5x Lanczos upscale inside the low-yield fallback path (False by default)."""
    return env_bool("OCR_ENABLE_UPSCALE_FALLBACK", False)


def get_ocr_enable_rapidocr_second_opinion() -> bool:
    """Opt-in RapidOCR second opinion on low-yield/low-confidence Tesseract pages (False by default)."""
    return env_bool("OCR_ENABLE_RAPIDOCR_SECOND_OPINION", False)


def is_semantic_search_enabled() -> bool:
    """Opt-in isolated semantic 'related pages' search (False by default)."""
    return env_bool("ENABLE_SEMANTIC_SEARCH", False)


def get_semantic_model_name() -> str:
    return env_str("SEMANTIC_MODEL_NAME", "BAAI/bge-small-en-v1.5") or "BAAI/bge-small-en-v1.5"


def get_semantic_model_cache_dir() -> str:
    return env_str("SEMANTIC_MODEL_CACHE_DIR", "/data/models/fastembed") or "/data/models/fastembed"


def get_enable_table_extraction() -> bool:
    return env_bool("ENABLE_TABLE_EXTRACTION", False)


def get_max_cad_drawings_for_table_scan() -> int:
    return env_int("MAX_CAD_DRAWINGS_FOR_TABLE_SCAN", 2000, minimum=100)


def get_sqlite_cache_kb() -> int:
    return env_int("SQLITE_CACHE_KB", 65536, minimum=8192)


def get_sqlite_mmap_bytes() -> int:
    return env_int("SQLITE_MMAP_BYTES", 268435456, minimum=0)


def get_worker_native_concurrency() -> int:
    return env_int("WORKER_NATIVE_CONCURRENCY", 4, minimum=1)


def get_index_batch_size() -> int:
    return env_int("INDEX_BATCH_SIZE", 25, minimum=1)


INDEXING_PIPELINE_VERSION = "2"


def get_indexing_pipeline_version() -> str:
    """Returns the active indexing pipeline version used for SHA reuse and reindex invalidation."""
    return env_str("INDEXING_PIPELINE_VERSION", INDEXING_PIPELINE_VERSION) or INDEXING_PIPELINE_VERSION
