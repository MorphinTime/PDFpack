"""
PDFpack Storage Repository Layer with Persistent Storage & Fast In-Memory Caching.
Persists document records, page metadata, indexed text regions, and export manifests
to durable database storage on the vault volume, surviving container reboots.
Shared across API and Worker fleet for unified persistence.
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Any, Set, Tuple
from uuid import NAMESPACE_OID, UUID, uuid4, uuid5
import structlog

from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageTextRegion,
    PageInventoryRecord,
    BoundingBox,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.search_lexicon import (
    aggregate_bigrams_from_regions,
    aggregate_lexicon_from_regions,
    aggregate_specs_from_regions,
    build_symspell_delete_rows,
    merge_suggest_rows,
    resolve_source_mask,
    prefix_upper_bound,
    rank_suggest_candidates,
)
from pdfpack_common.repositories.sql_helpers import (
    DOCUMENT_COLUMNS,
    EXPORT_COLUMNS,
    PAGE_COLUMNS,
    ClosingConnection as _ClosingConnection,
    escape_like as _escape_like_sql,
)
from pdfpack_common.settings import (
    get_indexing_pipeline_version,
    get_repo_max_cached_docs,
    get_sqlite_cache_kb,
    get_sqlite_mmap_bytes,
    get_vault_dir,
)

LEXICON_SCHEMA_VERSION = "5"
MAX_CACHED_DOCS = get_repo_max_cached_docs()
MAX_TOMBSTONES = 1000

logger = structlog.get_logger("pdfpack_common.repository")

__all__ = [
    "Any",
    "BoundingBox",
    "DocStatus",
    "Dict",
    "LEXICON_SCHEMA_VERSION",
    "List",
    "MAX_CACHED_DOCS",
    "MAX_TOMBSTONES",
    "NAMESPACE_OID",
    "Optional",
    "OrderedDict",
    "PageInventoryRecord",
    "PageRoute",
    "PageStatus",
    "PageTextRegion",
    "Path",
    "Set",
    "TagNormalizer",
    "Tuple",
    "UUID",
    "_ClosingConnection",
    "_escape_like_sql",
    "aggregate_bigrams_from_regions",
    "aggregate_lexicon_from_regions",
    "aggregate_specs_from_regions",
    "build_symspell_delete_rows",
    "datetime",
    "get_indexing_pipeline_version",
    "get_repo_max_cached_docs",
    "get_sqlite_cache_kb",
    "get_sqlite_mmap_bytes",
    "get_vault_dir",
    "json",
    "logger",
    "merge_suggest_rows",
    "prefix_upper_bound",
    "rank_suggest_candidates",
    "re",
    "resolve_source_mask",
    "sqlite3",
    "structlog",
    "threading",
    "timezone",
    "uuid4",
    "uuid5",
    "DOCUMENT_COLUMNS",
    "EXPORT_COLUMNS",
    "PAGE_COLUMNS",
]


