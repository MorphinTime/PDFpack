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


from pdfpack_common.repositories.sqlite_auth import SqliteAuthMixin
from pdfpack_common.repositories.sqlite_documents import SqliteDocumentsMixin
from pdfpack_common.repositories.sqlite_exports import SqliteExportsMixin
from pdfpack_common.repositories.sqlite_regions import SqliteRegionsMixin
from pdfpack_common.repositories.sqlite_schema import SqliteSchemaMixin
from pdfpack_common.repositories.sqlite_search import SqliteSearchMixin


class DurableRepository(
    SqliteSchemaMixin,
    SqliteAuthMixin,
    SqliteDocumentsMixin,
    SqliteRegionsMixin,
    SqliteSearchMixin,
    SqliteExportsMixin,
):
    """
    Hybrid Durable Repository:
    - Provides sub-millisecond in-memory cache for synchronous lookups and spatial searches.
    - Persists all state to SQLite on the persistent vault volume (/data/vault/pdfpack_store.db).
    - Enables WAL mode for zero-contention multi-process read/write between API and worker fleets.
    - Hydrates cache automatically on startup so container restarts retain all records.
    - Supports full offloading (memory eviction + optional vault purging).
    """

    def __init__(self, db_path: Optional[Path] = None) -> None:
        self._cas_lock = threading.Lock()
        self._write_lock = threading.RLock()
        self.documents: Dict[UUID, dict] = {}
        self.pages: Dict[UUID, List[dict]] = {}
        self.regions: "OrderedDict[UUID, List[PageTextRegion]]" = OrderedDict()
        self.doc_word_index: Dict[UUID, Dict[str, Set[int]]] = {}
        self.regions_by_page_cache: Dict[UUID, Dict[int, List[PageTextRegion]]] = {}
        self._page_regions_lru: "OrderedDict[Tuple[UUID, int], List[PageTextRegion]]" = OrderedDict()
        self._page_regions_lru_lock = threading.Lock()
        self.exports: Dict[UUID, dict] = {}
        self.verifications: Dict[UUID, List[dict]] = {}
        self.cancelled_documents: Set[UUID] = set()
        self.deleted_documents: Set[Any] = set()

        if db_path:
            self.db_path = db_path
        else:
            vault_dir = get_vault_dir()
            try:
                vault_dir.mkdir(parents=True, exist_ok=True)
                self.db_path = vault_dir / "pdfpack_store.db"
            except (OSError, PermissionError):
                # Fallback to local user home or current dir if /data/vault is not writable
                fallback_dir = Path("./data/vault")
                fallback_dir.mkdir(parents=True, exist_ok=True)
                self.db_path = fallback_dir / "pdfpack_store.db"

        self._init_db()
        self._hydrate_cache()



repo = DurableRepository()
