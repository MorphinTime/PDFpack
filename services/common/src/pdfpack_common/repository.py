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


class DurableRepository:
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

    def _evict_region_cache_if_needed(self) -> None:
        while len(self.regions) > MAX_CACHED_DOCS:
            oldest_id, _ = self.regions.popitem(last=False)
            self.regions_by_page_cache.pop(oldest_id, None)
            self.doc_word_index.pop(oldest_id, None)

    def _bound_tombstones(self) -> None:
        if len(self.cancelled_documents) > MAX_TOMBSTONES:
            for item in list(self.cancelled_documents)[: len(self.cancelled_documents) - MAX_TOMBSTONES]:
                self.cancelled_documents.discard(item)
        if len(self.deleted_documents) > MAX_TOMBSTONES:
            for item in list(self.deleted_documents)[: len(self.deleted_documents) - MAX_TOMBSTONES]:
                self.deleted_documents.discard(item)

    def cancel_document(self, doc_id: UUID) -> None:
        """Marks a document as cancelled to halt active and pending background pipelines."""
        self.cancelled_documents.add(doc_id)
        self._bound_tombstones()
        logger.info("repository_document_cancelled", document_id=str(doc_id))

    def uncancel_document(self, doc_id: UUID) -> None:
        """Removes cancellation state for document re-ingestion."""
        self.cancelled_documents.discard(doc_id)

    def is_cancelled(self, doc_id: UUID) -> bool:
        """Checks if document has been cancelled."""
        return doc_id in self.cancelled_documents

    def _get_connection(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=60.0, factory=_ClosingConnection)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 60000;")
        conn.execute("PRAGMA foreign_keys = ON;")
        # synchronous is per-connection in SQLite (defaults to FULL fsync/commit if omitted)
        conn.execute("PRAGMA synchronous = NORMAL;")
        conn.execute("PRAGMA temp_store = MEMORY;")
        cache_kb = get_sqlite_cache_kb()
        conn.execute(f"PRAGMA cache_size = -{cache_kb};")
        mmap_bytes = get_sqlite_mmap_bytes()
        if mmap_bytes > 0:
            conn.execute(f"PRAGMA mmap_size = {mmap_bytes};")
        return conn

    def _init_db(self) -> None:
        """Initializes relational schema with WAL mode for durable document and export state."""
        try:
            with self._get_connection() as conn:
                conn.execute("PRAGMA journal_mode = WAL;")
                conn.execute("PRAGMA synchronous = NORMAL;")
                cursor = conn.cursor()
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    original_filename TEXT NOT NULL,
                    storage_path TEXT NOT NULL,
                    sha256_hash TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL,
                    total_pages INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    status_details TEXT NOT NULL DEFAULT '{}',
                    organization_id TEXT NOT NULL DEFAULT 'org_default',
                    uploaded_by TEXT NOT NULL DEFAULT 'pdfpack_engineer',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
                """)
                # Safe schema migration for multi-tenancy columns (SEC-04)
                cursor.execute("PRAGMA table_info(documents);")
                existing_cols = {col["name"] if isinstance(col, sqlite3.Row) else col[1] for col in cursor.fetchall()}
                if "organization_id" not in existing_cols:
                    cursor.execute("ALTER TABLE documents ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'org_default';")
                if "uploaded_by" not in existing_cols:
                    cursor.execute("ALTER TABLE documents ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'pdfpack_engineer';")
                if "workstation_id" not in existing_cols:
                    cursor.execute("ALTER TABLE documents ADD COLUMN workstation_id TEXT;")
                    cursor.execute("CREATE INDEX IF NOT EXISTS idx_documents_workstation ON documents(workstation_id);")
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS pages (
                    id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    page_number INTEGER NOT NULL,
                    width_points REAL NOT NULL,
                    height_points REAL NOT NULL,
                    rotation_degrees INTEGER NOT NULL DEFAULT 0,
                    route TEXT NOT NULL,
                    status TEXT NOT NULL,
                    native_char_count INTEGER NOT NULL DEFAULT 0,
                    warning_details TEXT,
                    UNIQUE(document_id, page_number)
                );
                """)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS text_regions (
                    id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    page_id TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    raw_text TEXT NOT NULL,
                    normalized_text TEXT NOT NULL,
                    bbox_x REAL NOT NULL,
                    bbox_y REAL NOT NULL,
                    bbox_width REAL NOT NULL,
                    bbox_height REAL NOT NULL,
                    confidence REAL NOT NULL,
                    reading_order INTEGER NOT NULL DEFAULT 0,
                    region_kind TEXT
                );
                """)
                cursor.execute("PRAGMA table_info(text_regions);")
                tr_cols = {col["name"] if isinstance(col, sqlite3.Row) else col[1] for col in cursor.fetchall()}
                if "region_kind" not in tr_cols:
                    cursor.execute("ALTER TABLE text_regions ADD COLUMN region_kind TEXT;")
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS idempotency_keys (
                    scope_key TEXT PRIMARY KEY,
                    request_hash TEXT NOT NULL,
                    status TEXT NOT NULL,
                    response_status INTEGER,
                    response_body TEXT,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );
                """)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS audit_logs (
                    id TEXT PRIMARY KEY,
                    actor_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    organization_id TEXT NOT NULL,
                    workstation_id TEXT,
                    action TEXT NOT NULL,
                    resource_type TEXT NOT NULL,
                    resource_id TEXT,
                    metadata TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );
                """)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    attempt INTEGER NOT NULL DEFAULT 1,
                    last_error TEXT,
                    started_at TEXT,
                    completed_at TEXT,
                    created_at TEXT NOT NULL
                );
                """)
                cursor.execute("PRAGMA table_info(pages);")
                pg_cols = {col["name"] if isinstance(col, sqlite3.Row) else col[1] for col in cursor.fetchall()}
                if "token_count" not in pg_cols:
                    cursor.execute("ALTER TABLE pages ADD COLUMN token_count INTEGER NOT NULL DEFAULT 0;")
                cursor.execute("DROP INDEX IF EXISTS idx_regions_doc;")
                cursor.execute("DROP INDEX IF EXISTS idx_regions_page;")
                cursor.execute("DROP INDEX IF EXISTS idx_regions_doc_kind;")
                cursor.execute("DROP INDEX IF EXISTS idx_regions_doc_norm;")
                cursor.execute("DROP INDEX IF EXISTS idx_regions_doc_raw;")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_regions_doc_page ON text_regions(document_id, page_id, reading_order);")
                try:
                    cursor.execute("""
                    CREATE VIRTUAL TABLE IF NOT EXISTS text_regions_fts USING fts5(
                        raw_text,
                        normalized_text,
                        document_id UNINDEXED,
                        page_number UNINDEXED,
                        region_id UNINDEXED,
                        tokenize='trigram'
                    );
                    """)
                except Exception as fts_err:
                    logger.debug("fts5_table_init_info", info=str(fts_err))
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS exports (
                    export_id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    status TEXT NOT NULL,
                    output_pages INTEGER NOT NULL,
                    source_sha256 TEXT NOT NULL,
                    output_sha256 TEXT NOT NULL,
                    integrity_verified INTEGER NOT NULL DEFAULT 1,
                    download_url TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    expires_at TEXT,
                    organization_id TEXT NOT NULL DEFAULT 'org_default',
                    workstation_id TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
                """)
                cursor.execute("PRAGMA table_info(exports);")
                exp_cols = {col["name"] if isinstance(col, sqlite3.Row) else col[1] for col in cursor.fetchall()}
                if "organization_id" not in exp_cols:
                    cursor.execute("ALTER TABLE exports ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'org_default';")
                if "workstation_id" not in exp_cols:
                    cursor.execute("ALTER TABLE exports ADD COLUMN workstation_id TEXT;")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_exports_workstation ON exports(workstation_id);")
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS hit_verifications (
                    id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    page_number INTEGER NOT NULL,
                    hit_text TEXT NOT NULL,
                    decision TEXT NOT NULL,
                    reviewer TEXT NOT NULL,
                    notes TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
                """)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS schema_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                """)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS search_term_pages (
                    document_id TEXT    NOT NULL,
                    term_norm   TEXT    NOT NULL,
                    page_number INTEGER NOT NULL,
                    hit_count   INTEGER NOT NULL DEFAULT 1,
                    source_mask INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY (document_id, term_norm, page_number)
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_stp_doc_page ON search_term_pages(document_id, page_number);")
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS search_terms (
                    document_id   TEXT    NOT NULL,
                    term_norm     TEXT    NOT NULL,
                    term_compact  TEXT    NOT NULL,
                    term_skeleton TEXT    NOT NULL DEFAULT '',
                    display_term  TEXT    NOT NULL,
                    term_kind     TEXT    NOT NULL,
                    hit_count     INTEGER NOT NULL DEFAULT 1,
                    page_count    INTEGER NOT NULL DEFAULT 1,
                    source_mask   INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY (document_id, term_norm)
                );
                """)
                # Safe column migration for existing DBs created before v3
                cursor.execute("PRAGMA table_info(search_terms);")
                st_cols = {col["name"] if isinstance(col, sqlite3.Row) else col[1] for col in cursor.fetchall()}
                if "term_skeleton" not in st_cols:
                    cursor.execute("ALTER TABLE search_terms ADD COLUMN term_skeleton TEXT NOT NULL DEFAULT '';")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_st_doc_prefix ON search_terms(document_id, term_norm COLLATE BINARY);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_st_global_prefix ON search_terms(term_norm COLLATE BINARY, document_id);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_st_doc_compact ON search_terms(document_id, term_compact COLLATE BINARY);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_st_global_compact ON search_terms(term_compact COLLATE BINARY, document_id);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_st_doc_skeleton ON search_terms(document_id, term_skeleton COLLATE BINARY);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_st_global_skeleton ON search_terms(term_skeleton COLLATE BINARY, document_id);")

                cursor.execute("""
                CREATE TABLE IF NOT EXISTS search_bigram_pages (
                    document_id TEXT    NOT NULL,
                    phrase_norm TEXT    NOT NULL,
                    page_number INTEGER NOT NULL,
                    hit_count   INTEGER NOT NULL DEFAULT 1,
                    source_mask INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY (document_id, phrase_norm, page_number)
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_sbp_doc_page ON search_bigram_pages(document_id, page_number);")
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS search_bigrams (
                    document_id    TEXT    NOT NULL,
                    phrase_norm    TEXT    NOT NULL,
                    phrase_compact TEXT    NOT NULL,
                    display_phrase TEXT    NOT NULL,
                    first_term     TEXT    NOT NULL,
                    second_term    TEXT    NOT NULL,
                    hit_count      INTEGER NOT NULL DEFAULT 1,
                    page_count     INTEGER NOT NULL DEFAULT 1,
                    source_mask    INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY (document_id, phrase_norm)
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_sb_doc_prefix ON search_bigrams(document_id, phrase_norm COLLATE BINARY);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_sb_global_prefix ON search_bigrams(phrase_norm COLLATE BINARY, document_id);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_sb_doc_first ON search_bigrams(document_id, first_term COLLATE BINARY, second_term COLLATE BINARY);")

                cursor.execute("""
                CREATE TABLE IF NOT EXISTS search_term_deletes (
                    document_id TEXT NOT NULL,
                    delete_key  TEXT NOT NULL,
                    term_norm   TEXT NOT NULL,
                    PRIMARY KEY (document_id, delete_key, term_norm)
                );
                """)
                # PK (document_id, delete_key, term_norm) already serves (document_id, delete_key) prefix lookups;
                # keep only the global index so writes maintain 2 B-trees instead of 3.
                cursor.execute("DROP INDEX IF EXISTS idx_std_doc_del;")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_std_global_del ON search_term_deletes(delete_key COLLATE BINARY, document_id);")

                cursor.execute("""
                CREATE TABLE IF NOT EXISTS search_specs (
                    id              TEXT PRIMARY KEY,
                    document_id     TEXT NOT NULL,
                    page_number     INTEGER NOT NULL,
                    region_id       TEXT NOT NULL,
                    dimension       TEXT NOT NULL,
                    canonical_value REAL NOT NULL,
                    raw_unit        TEXT NOT NULL,
                    raw_text        TEXT NOT NULL,
                    source_type     TEXT NOT NULL
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_specs_doc_dim_val ON search_specs(document_id, dimension, canonical_value);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_specs_global_dim_val ON search_specs(dimension, canonical_value, document_id);")

                cursor.execute("""
                CREATE TABLE IF NOT EXISTS doc_search_stats (
                    document_id     TEXT PRIMARY KEY,
                    total_pages     INTEGER NOT NULL DEFAULT 0,
                    total_tokens    INTEGER NOT NULL DEFAULT 0,
                    avg_page_tokens REAL NOT NULL DEFAULT 0.0
                );
                """)

                # Re-backfill documents when lexicon_version changes (new tokenizer / SymSpell / specs rules)
                cursor.execute("SELECT value FROM schema_meta WHERE key = 'lexicon_version'")
                meta_row = cursor.fetchone()
                current_lex_ver = meta_row["value"] if meta_row else None
                if current_lex_ver != LEXICON_SCHEMA_VERSION:
                    self._backfill_missing_search_terms_with_conn(conn, force_all=True)
                    cursor.execute(
                        "INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('lexicon_version', ?)",
                        (LEXICON_SCHEMA_VERSION,),
                    )

                # Force reindex when indexing pipeline version changes
                expected_pipe_ver = get_indexing_pipeline_version()
                cursor.execute("SELECT value FROM schema_meta WHERE key = 'pipeline_version'")
                pipe_row = cursor.fetchone()
                current_pipe_ver = pipe_row["value"] if pipe_row else None
                if current_pipe_ver != expected_pipe_ver:
                    self._invalidate_stale_pipeline_documents_with_conn(conn, expected_pipe_ver)
                    cursor.execute(
                        "INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('pipeline_version', ?)",
                        (expected_pipe_ver,),
                    )

                conn.commit()
        except Exception as e:
            logger.error("durable_db_init_failed", error=str(e))

    def _hydrate_cache(self) -> None:
        """Loads existing state from database into in-memory lookup cache on startup."""
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(f"SELECT {DOCUMENT_COLUMNS} FROM documents")
                for row in cursor.fetchall():
                    doc_id = UUID(row["id"])
                    details = json.loads(row["status_details"]) if row["status_details"] else {}
                    row_keys = row.keys()
                    org_id = row["organization_id"] if "organization_id" in row_keys else "org_default"
                    up_by = row["uploaded_by"] if "uploaded_by" in row_keys else "pdfpack_engineer"
                    ws_id = row["workstation_id"] if "workstation_id" in row_keys else None
                    self.documents[doc_id] = {
                        "id": doc_id,
                        "original_filename": row["original_filename"],
                        "storage_path": row["storage_path"],
                        "sha256_hash": row["sha256_hash"],
                        "file_size_bytes": row["file_size_bytes"],
                        "total_pages": row["total_pages"],
                        "status": DocStatus(row["status"]) if row["status"] in DocStatus.__members__.values() else row["status"],
                        "status_details": details,
                        "unindexed_pages": details.get("unindexed_pages", []),
                        "organization_id": org_id,
                        "uploaded_by": up_by,
                        "workstation_id": ws_id,
                    }
                    self.pages[doc_id] = []
                    self.regions[doc_id] = []

                cursor.execute(f"SELECT {PAGE_COLUMNS} FROM pages ORDER BY page_number ASC")
                for row in cursor.fetchall():
                    doc_id = UUID(row["document_id"])
                    if doc_id in self.pages:
                        self.pages[doc_id].append({
                            "id": UUID(row["id"]),
                            "document_id": doc_id,
                            "page_number": row["page_number"],
                            "width_points": row["width_points"],
                            "height_points": row["height_points"],
                            "rotation_degrees": row["rotation_degrees"],
                            "route": PageRoute(row["route"]) if row["route"] in PageRoute.__members__.values() else row["route"],
                            "status": PageStatus(row["status"]) if row["status"] in PageStatus.__members__.values() else row["status"],
                            "native_char_count": row["native_char_count"],
                            "warning_details": row["warning_details"],
                        })

                cursor.execute(f"SELECT {EXPORT_COLUMNS} FROM exports")
                for row in cursor.fetchall():
                    exp_id = UUID(row["export_id"])
                    row_keys = row.keys()
                    self.exports[exp_id] = {
                        "export_id": exp_id,
                        "document_id": UUID(row["document_id"]),
                        "file_path": row["file_path"],
                        "status": row["status"],
                        "output_pages": row["output_pages"],
                        "source_sha256": row["source_sha256"],
                        "output_sha256": row["output_sha256"],
                        "integrity_verified": bool(row["integrity_verified"]),
                        "download_url": row["download_url"],
                        "filename": row["filename"],
                        "expires_at": row["expires_at"],
                        "organization_id": row["organization_id"] if "organization_id" in row_keys else "org_default",
                        "workstation_id": row["workstation_id"] if "workstation_id" in row_keys else None,
                    }

                logger.info(
                    "durable_cache_hydrated",
                    documents_count=len(self.documents),
                    exports_count=len(self.exports),
                )
        except Exception as e:
            logger.warning("hydrate_cache_failed", error=str(e))

    def refresh_document(self, doc_id: UUID) -> Optional[dict]:
        """Refreshes a document and its pages in memory directly from SQLite."""
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(f"SELECT {DOCUMENT_COLUMNS} FROM documents WHERE id = ?", (str(doc_id),))
                row = cursor.fetchone()
                if not row:
                    return None

                details = json.loads(row["status_details"]) if row["status_details"] else {}
                row_keys = row.keys()
                org_id = row["organization_id"] if "organization_id" in row_keys else "org_default"
                up_by = row["uploaded_by"] if "uploaded_by" in row_keys else "pdfpack_engineer"
                ws_id = row["workstation_id"] if "workstation_id" in row_keys else None
                doc_record = {
                    "id": doc_id,
                    "original_filename": row["original_filename"],
                    "storage_path": row["storage_path"],
                    "sha256_hash": row["sha256_hash"],
                    "file_size_bytes": row["file_size_bytes"],
                    "total_pages": row["total_pages"],
                    "status": DocStatus(row["status"]) if row["status"] in DocStatus.__members__.values() else row["status"],
                    "status_details": details,
                    "unindexed_pages": details.get("unindexed_pages", []),
                    "organization_id": org_id,
                    "uploaded_by": up_by,
                    "workstation_id": ws_id,
                }
                self.documents[doc_id] = doc_record

                # Fast path: only reload all page dicts when page count or indexed count changed
                prev_pages = self.pages.get(doc_id)
                if prev_pages is not None and len(prev_pages) > 0:
                    prev_indexed = 0
                    prev_failed = 0
                    for p_item in prev_pages:
                        raw_st = p_item.get("status")
                        st_val = raw_st.value if hasattr(raw_st, "value") else str(raw_st)
                        if st_val == "INDEXED":
                            prev_indexed += 1
                        elif st_val in ("PARTIAL_WARNING", "FAILED", "SKIPPED"):
                            prev_failed += 1
                    cursor.execute(
                        """
                        SELECT COUNT(*) AS cnt,
                               SUM(CASE WHEN status = 'INDEXED' THEN 1 ELSE 0 END) AS idx_cnt,
                               SUM(CASE WHEN status IN ('PARTIAL_WARNING', 'FAILED', 'SKIPPED') THEN 1 ELSE 0 END) AS fin_cnt
                        FROM pages WHERE document_id = ?
                        """,
                        (str(doc_id),),
                    )
                    stat = cursor.fetchone()
                    if (
                        stat
                        and int(stat["cnt"] or 0) == len(prev_pages)
                        and int(stat["idx_cnt"] or 0) == prev_indexed
                        and int(stat["fin_cnt"] or 0) == prev_failed
                    ):
                        return doc_record

                # Refresh pages
                cursor.execute(
                    f"SELECT {PAGE_COLUMNS} FROM pages WHERE document_id = ? ORDER BY page_number ASC",
                    (str(doc_id),),
                )
                pages = []
                for p_row in cursor.fetchall():
                    pages.append({
                        "id": UUID(p_row["id"]),
                        "document_id": doc_id,
                        "page_number": p_row["page_number"],
                        "width_points": p_row["width_points"],
                        "height_points": p_row["height_points"],
                        "rotation_degrees": p_row["rotation_degrees"],
                        "route": PageRoute(p_row["route"]) if p_row["route"] in PageRoute.__members__.values() else p_row["route"],
                        "status": PageStatus(p_row["status"]) if p_row["status"] in PageStatus.__members__.values() else p_row["status"],
                        "native_char_count": p_row["native_char_count"],
                        "warning_details": p_row["warning_details"],
                    })
                prev_pages = self.pages.get(doc_id, [])
                prev_indexed_count = sum(1 for p in prev_pages if (p.get("status").value if hasattr(p.get("status"), "value") else str(p.get("status"))) == "INDEXED")
                new_indexed_count = sum(1 for p in pages if (p.get("status").value if hasattr(p.get("status"), "value") else str(p.get("status"))) == "INDEXED")
                if new_indexed_count != prev_indexed_count or len(pages) != len(prev_pages):
                    # Invalidate stale per-process region/word caches when worker finishes indexing new pages
                    self.regions.pop(doc_id, None)
                    self.regions_by_page_cache.pop(doc_id, None)
                    self.doc_word_index.pop(doc_id, None)
                self.pages[doc_id] = pages
                return doc_record
        except Exception as e:
            logger.error("refresh_document_failed", document_id=str(doc_id), error=str(e))
            return self.documents.get(doc_id)

    def create_document(
        self,
        doc_id: UUID,
        filename: str,
        storage_path: str,
        sha256: str,
        file_size: int,
        organization_id: str = "org_default",
        uploaded_by: str = "pdfpack_engineer",
        workstation_id: Optional[str] = None,
    ) -> dict:
        now_iso = datetime.now(timezone.utc).isoformat()
        doc = {
            "id": doc_id,
            "original_filename": filename,
            "storage_path": storage_path,
            "sha256_hash": sha256,
            "file_size_bytes": file_size,
            "total_pages": 0,
            "status": DocStatus.CREATED,
            "status_details": {},
            "unindexed_pages": [],
            "organization_id": organization_id,
            "uploaded_by": uploaded_by,
            "workstation_id": workstation_id,
            "created_at": now_iso,
        }
        self.documents[doc_id] = doc
        self.deleted_documents.discard(doc_id)
        self.deleted_documents.discard(str(doc_id))
        self.pages[doc_id] = []
        self.regions[doc_id] = []
        self.uncancel_document(doc_id)

        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO documents 
                    (id, original_filename, storage_path, sha256_hash, file_size_bytes, total_pages, status, status_details, organization_id, uploaded_by, workstation_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(doc_id),
                        filename,
                        storage_path,
                        sha256,
                        file_size,
                        0,
                        DocStatus.CREATED.value,
                        "{}",
                        organization_id,
                        uploaded_by,
                        workstation_id,
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.error("durable_create_document_failed", error=str(e))

        return doc

    def get_document(self, doc_id: UUID) -> Optional[dict]:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        if doc_uuid in self.deleted_documents or str(doc_uuid) in self.deleted_documents:
            self.documents.pop(doc_uuid, None)
            self.documents.pop(str(doc_id), None)
            return None

        # Refresh document metadata (pages refreshed lazily/only when status changed)
        refreshed = self.refresh_document(doc_uuid)
        if refreshed:
            return refreshed

        # If not in SQLite, evict from in-memory cache and return None
        self.documents.pop(doc_uuid, None)
        self.documents.pop(str(doc_id), None)
        return None

    def get_pages(self, doc_id: UUID) -> List[dict]:
        """Returns page metadata list for a document without exposing internal cache dict."""
        return list(self.pages.get(doc_id, []))

    def _run_write_tx(self, op_name: str, fn: Any, max_attempts: int = 8) -> Any:
        """Executes a SQLite write transaction with exponential backoff on lock/busy; fails loud on exhaustion."""
        import random
        import time

        for attempt in range(max_attempts):
            try:
                with self._write_lock:
                    with self._get_connection() as conn:
                        res = fn(conn)
                        conn.commit()
                        return res
            except sqlite3.OperationalError as e:
                msg = str(e).lower()
                is_lock = ("locked" in msg) or ("busy" in msg)
                if is_lock and attempt + 1 < max_attempts:
                    delay = min(10.0, 0.25 * (2 ** attempt)) + random.uniform(0.0, 0.15)
                    logger.warning(
                        "sqlite_write_locked_retrying",
                        op=op_name,
                        attempt=attempt + 1,
                        max_attempts=max_attempts,
                        delay_sec=round(delay, 2),
                        error=str(e),
                    )
                    time.sleep(delay)
                    continue
                logger.error("sqlite_write_failed", op=op_name, attempt=attempt + 1, error=str(e))
                raise
            except Exception as e:
                logger.error("sqlite_write_failed", op=op_name, attempt=attempt + 1, error=str(e))
                raise

    def update_document_total_pages(self, doc_id: UUID, total_pages: int) -> None:
        """Persists total_pages to SQLite and keeps in-memory cache consistent."""
        doc = self.documents.get(doc_id)
        if doc is not None:
            doc["total_pages"] = int(total_pages)

        def _tx(conn: sqlite3.Connection) -> None:
            conn.execute(
                "UPDATE documents SET total_pages = ? WHERE id = ?",
                (int(total_pages), str(doc_id)),
            )

        self._run_write_tx("update_document_total_pages", _tx)

    def get_scope_storage_bytes(
        self,
        organization_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
    ) -> int:
        """Computes total stored PDF bytes owned by an isolated organization/workstation scope."""
        clauses: List[str] = []
        params: List[Any] = []
        if organization_id is not None:
            clauses.append("organization_id = ?")
            params.append(organization_id)
        if workstation_id is not None:
            clauses.append("workstation_id = ?")
            params.append(workstation_id)
        where_sql = " AND ".join(clauses) if clauses else "1=1"
        try:
            with self._get_connection() as conn:
                row = conn.execute(
                    f"SELECT COALESCE(SUM(file_size_bytes), 0) AS total_bytes FROM documents WHERE {where_sql}",
                    tuple(params),
                ).fetchone()
                return int(row["total_bytes"]) if row else 0
        except Exception as e:
            logger.debug("get_scope_storage_bytes_failed", error=str(e))
            return 0

    def check_health(self) -> bool:
        """Runs a lightweight SELECT 1 probe against SQLite."""
        try:
            with self._get_connection() as conn:
                conn.execute("SELECT 1").fetchone()
            return True
        except Exception as e:
            logger.debug("sqlite_health_check_failed", error=str(e))
            return False

    def list_documents(
        self,
        org_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
    ) -> List[dict]:
        """
        Returns all documents, strictly isolated by organization and workstation session, newest first.
        Synchronizes directly with SQLite to eliminate ghost/lingering documents across multi-worker setups.
        """
        docs_by_id: Dict[UUID, dict] = {}

        # 1. Pull durable, persisted records directly from SQLite WAL
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                query = f"SELECT {DOCUMENT_COLUMNS} FROM documents WHERE 1=1"
                params: List[Any] = []
                if org_id is not None:
                    query += " AND organization_id = ?"
                    params.append(org_id)
                if workstation_id is not None:
                    query += " AND workstation_id = ?"
                    params.append(workstation_id)
                query += " ORDER BY created_at DESC"
                cursor.execute(query, tuple(params))
                for row in cursor.fetchall():
                    d_id = UUID(str(row["id"]))
                    if d_id in self.deleted_documents or str(d_id) in self.deleted_documents:
                        continue
                    cached = self.documents.get(d_id)
                    if cached:
                        docs_by_id[d_id] = cached
                    else:
                        details = json.loads(row["status_details"]) if row["status_details"] else {}
                        row_keys = row.keys()
                        status_str = row["status"]
                        doc_dict = {
                            "id": d_id,
                            "original_filename": row["original_filename"],
                            "storage_path": row["storage_path"],
                            "sha256_hash": row["sha256_hash"],
                            "file_size_bytes": row["file_size_bytes"],
                            "total_pages": row["total_pages"],
                            "status": DocStatus(status_str) if status_str in DocStatus.__members__.values() else status_str,
                            "status_details": details,
                            "unindexed_pages": details.get("unindexed_pages", []),
                            "organization_id": row["organization_id"] if "organization_id" in row_keys else "org_default",
                            "uploaded_by": row["uploaded_by"] if "uploaded_by" in row_keys else "pdfpack_engineer",
                            "workstation_id": row["workstation_id"] if "workstation_id" in row_keys else None,
                            "created_at": row["created_at"] if "created_at" in row_keys else None,
                        }
                        self.documents[d_id] = doc_dict
                        docs_by_id[d_id] = doc_dict
        except Exception as e:
            logger.error("list_documents_sqlite_sync_failed", error=str(e))

        # 2. Evict any documents from memory that are no longer in SQLite for this query scope
        for d_id, doc in list(self.documents.items()):
            uuid_id = UUID(str(d_id)) if not isinstance(d_id, UUID) else d_id
            match_org = org_id is None or doc.get("organization_id") == org_id
            match_ws = workstation_id is None or doc.get("workstation_id") == workstation_id
            if match_org and match_ws and uuid_id not in docs_by_id:
                # Document was deleted from SQLite by another worker process: evict immediately
                self.documents.pop(d_id, None)

        return sorted(
            list(docs_by_id.values()),
            key=lambda d: str(d.get("created_at") or d.get("id")),
            reverse=True,
        )

    def update_document_status(
        self,
        doc_id: UUID,
        status: DocStatus,
        details: Optional[dict] = None,
        *,
        persist: bool = True,
    ) -> None:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        status_val = status.value if hasattr(status, "value") else str(status)
        doc_entry = self.documents.get(doc_uuid) or self.documents.get(str(doc_uuid))
        if doc_entry:
            doc_entry["status"] = status
            if details:
                doc_entry.setdefault("status_details", {}).update(details)
                if "pipeline_version" in details:
                    doc_entry["status_details"].pop("needs_reindex", None)
                    doc_entry["status_details"].pop("stale_pipeline_version", None)
                if "unindexed_pages" in details:
                    doc_entry["unindexed_pages"] = details["unindexed_pages"]

        if not persist:
            return

        total_pages = doc_entry.get("total_pages", 0) if doc_entry else 0
        details_json = json.dumps(doc_entry.get("status_details", {})) if doc_entry else "{}"

        def _tx(conn: sqlite3.Connection) -> None:
            nonlocal total_pages
            cursor = conn.cursor()
            if total_pages == 0:
                cursor.execute("SELECT total_pages FROM documents WHERE id = ?", (str(doc_uuid),))
                row = cursor.fetchone()
                if row and row["total_pages"]:
                    total_pages = row["total_pages"]
                    if doc_entry:
                        doc_entry["total_pages"] = total_pages

            cursor.execute(
                """
                UPDATE documents 
                SET status = ?, status_details = ?, total_pages = ?
                WHERE id = ?
                """,
                (status_val, details_json, total_pages, str(doc_uuid)),
            )

        self._run_write_tx("update_document_status", _tx)

    @staticmethod
    def _deterministic_page_id(doc_uuid: UUID, page_number: int) -> UUID:
        return uuid5(NAMESPACE_OID, f"{doc_uuid}:page:{page_number}")

    def add_page(self, doc_id: UUID, page_record: PageInventoryRecord) -> UUID:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        page_id = self._deterministic_page_id(doc_uuid, page_record.page_number)
        record = {
            "id": page_id,
            "document_id": doc_uuid,
            "page_number": page_record.page_number,
            "width_points": page_record.width_points,
            "height_points": page_record.height_points,
            "rotation_degrees": page_record.rotation_degrees,
            "route": page_record.route,
            "status": PageStatus.PENDING,
            "native_char_count": page_record.native_char_count,
            "warning_details": None,
        }
        existing = self.pages.setdefault(doc_uuid, [])
        self.pages[doc_uuid] = [p for p in existing if p.get("page_number") != page_record.page_number]
        self.pages[doc_uuid].append(record)

        route_val = page_record.route.value if hasattr(page_record.route, "value") else str(page_record.route)
        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO pages 
                    (id, document_id, page_number, width_points, height_points, rotation_degrees, route, status, native_char_count, warning_details)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(page_id),
                        str(doc_uuid),
                        page_record.page_number,
                        page_record.width_points,
                        page_record.height_points,
                        page_record.rotation_degrees,
                        route_val,
                        PageStatus.PENDING.value,
                        page_record.native_char_count,
                        None,
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.error("durable_add_page_failed", error=str(e))

        return page_id

    def add_pages_bulk(self, doc_id: UUID, page_records: List[PageInventoryRecord]) -> Dict[int, UUID]:
        """Inserts all inventoried pages in a single SQLite transaction."""
        if not page_records:
            return {}
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        page_id_map: Dict[int, UUID] = {}
        new_cached: List[dict] = []
        rows: List[tuple] = []

        for page_record in page_records:
            page_id = self._deterministic_page_id(doc_uuid, page_record.page_number)
            page_id_map[page_record.page_number] = page_id
            new_cached.append({
                "id": page_id,
                "document_id": doc_uuid,
                "page_number": page_record.page_number,
                "width_points": page_record.width_points,
                "height_points": page_record.height_points,
                "rotation_degrees": page_record.rotation_degrees,
                "route": page_record.route,
                "status": PageStatus.PENDING,
                "native_char_count": page_record.native_char_count,
                "warning_details": None,
            })
            route_val = page_record.route.value if hasattr(page_record.route, "value") else str(page_record.route)
            rows.append((
                str(page_id),
                str(doc_uuid),
                page_record.page_number,
                page_record.width_points,
                page_record.height_points,
                page_record.rotation_degrees,
                route_val,
                PageStatus.PENDING.value,
                page_record.native_char_count,
                None,
            ))

        self.pages[doc_uuid] = new_cached

        def _tx(conn: sqlite3.Connection) -> None:
            conn.executemany(
                """
                INSERT OR REPLACE INTO pages
                (id, document_id, page_number, width_points, height_points, rotation_degrees, route, status, native_char_count, warning_details)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )

        self._run_write_tx("add_pages_bulk", _tx)
        return page_id_map

    def update_page_statuses_bulk(
        self,
        doc_id: UUID,
        updates: List[Tuple[int, PageStatus, Optional[str]]],
    ) -> None:
        """Updates multiple page statuses in a single SQLite transaction."""
        if not updates:
            return
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        update_map = {p_num: (st, warn) for p_num, st, warn in updates}
        for p in self.pages.get(doc_uuid, []) or self.pages.get(str(doc_uuid), []):
            hit = update_map.get(p["page_number"])
            if hit is not None:
                p["status"] = hit[0]
                p["warning_details"] = hit[1]

        rows = [
            (st.value if hasattr(st, "value") else str(st), warn, str(doc_uuid), p_num)
            for p_num, st, warn in updates
        ]

        def _tx(conn: sqlite3.Connection) -> None:
            conn.executemany(
                """
                UPDATE pages
                SET status = ?, warning_details = ?
                WHERE document_id = ? AND page_number = ?
                """,
                rows,
            )

        self._run_write_tx("update_page_statuses_bulk", _tx)

    @classmethod
    def _finalize_document_search_stats_with_conn(cls, conn: sqlite3.Connection, doc_id_str: str) -> None:
        stat_row = conn.execute(
            """
            SELECT COUNT(*) AS cnt, COALESCE(SUM(token_count), 0) AS total_tok,
                   COALESCE(AVG(NULLIF(token_count, 0)), 0.0) AS avg_tok
            FROM pages
            WHERE document_id = ? AND token_count > 0
            """,
            (doc_id_str,),
        ).fetchone()
        if stat_row:
            conn.execute(
                """
                INSERT OR REPLACE INTO doc_search_stats
                    (document_id, total_pages, total_tokens, avg_page_tokens)
                VALUES (?, ?, ?, ?)
                """,
                (
                    doc_id_str,
                    int(stat_row["cnt"] or 0),
                    int(stat_row["total_tok"] or 0),
                    float(stat_row["avg_tok"] or 0.0),
                ),
            )

    def finalize_document_search_stats(self, doc_id: UUID) -> None:
        """Computes and stores doc-level BM25 stats once after bulk ingestion, then checkpoints WAL."""
        doc_id_str = str(doc_id)

        def _tx(conn: sqlite3.Connection) -> None:
            self._finalize_document_search_stats_with_conn(conn, doc_id_str)
            try:
                conn.execute("PRAGMA wal_checkpoint(PASSIVE);")
            except Exception:
                pass

        self._run_write_tx("finalize_document_search_stats", _tx)

    def commit_document_ready(
        self,
        doc_id: UUID,
        inventory: List[PageInventoryRecord],
        page_id_map: Dict[int, UUID],
        regions: List[PageTextRegion],
        page_statuses: List[Tuple[int, PageStatus, Optional[str]]],
        final_status: DocStatus,
        details: Optional[dict] = None,
        *,
        seen_terms: Optional[Set[str]] = None,
        defer_stats: bool = True,
        update_memory_cache: bool = False,
        include_lexicon: bool = False,
    ) -> None:
        """
        Commits pages, text_regions, FTS rows, BM25 stats, and final READY_FOR_SEARCH document status
        in ONE single SQLite transaction.
        """
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        doc_id_str = str(doc_uuid)
        status_map = {p_num: (st, warn) for p_num, st, warn in page_statuses}
        page_meta_map: Dict[UUID, int] = {p_id: p_num for p_num, p_id in page_id_map.items()}

        new_cached_pages: List[dict] = []
        page_rows: List[tuple] = []
        for rec in inventory:
            page_id = page_id_map[rec.page_number]
            st, warn = status_map.get(rec.page_number, (PageStatus.PENDING, None))
            route_val = rec.route.value if hasattr(rec.route, "value") else str(rec.route)
            st_val = st.value if hasattr(st, "value") else str(st)
            new_cached_pages.append({
                "id": page_id,
                "document_id": doc_uuid,
                "page_number": rec.page_number,
                "width_points": rec.width_points,
                "height_points": rec.height_points,
                "rotation_degrees": rec.rotation_degrees,
                "route": rec.route,
                "status": st,
                "native_char_count": rec.native_char_count,
                "warning_details": warn,
            })
            page_rows.append((
                str(page_id),
                doc_id_str,
                rec.page_number,
                rec.width_points,
                rec.height_points,
                rec.rotation_degrees,
                route_val,
                st_val,
                rec.native_char_count,
                warn,
            ))

        self.pages[doc_uuid] = new_cached_pages
        if regions and update_memory_cache:
            self.regions[doc_uuid] = list(regions)
            self._evict_region_cache_if_needed()
            p_cache: Dict[int, List[PageTextRegion]] = {}
            self.regions_by_page_cache[doc_uuid] = p_cache
            w_index: Dict[str, Set[int]] = {}
            self.doc_word_index[doc_uuid] = w_index
            for r in regions:
                p_num = page_meta_map.get(r.page_id, 1)
                p_cache.setdefault(p_num, []).append(r)
                if r.normalized_text:
                    w_index.setdefault(r.normalized_text, set()).add(p_num)
                    for sub in re.split(r"[\s\-_/.]+", r.normalized_text):
                        if sub and len(sub) >= 2:
                            w_index.setdefault(sub, set()).add(p_num)
                if r.raw_text:
                    w_index.setdefault(r.raw_text.upper().strip(), set()).add(p_num)

        total_pages = len(inventory)
        status_val = final_status.value if hasattr(final_status, "value") else str(final_status)
        doc_entry = self.documents.get(doc_uuid) or self.documents.get(doc_id_str)
        if doc_entry:
            doc_entry["total_pages"] = total_pages
            doc_entry["status"] = final_status
            if details:
                doc_entry.setdefault("status_details", {}).update(details)
                if "pipeline_version" in details:
                    doc_entry["status_details"].pop("needs_reindex", None)
                    doc_entry["status_details"].pop("stale_pipeline_version", None)
                if "unindexed_pages" in details:
                    doc_entry["unindexed_pages"] = details["unindexed_pages"]
        details_json = json.dumps(doc_entry.get("status_details", {}) if doc_entry else (details or {}))

        def _tx(conn: sqlite3.Connection) -> None:
            if page_rows:
                conn.executemany(
                    """
                    INSERT OR REPLACE INTO pages
                    (id, document_id, page_number, width_points, height_points, rotation_degrees, route, status, native_char_count, warning_details)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    page_rows,
                )
            if regions:
                cur = conn.execute("DELETE FROM text_regions WHERE document_id = ?", (doc_id_str,))
                if (cur.rowcount or 0) > 0:
                    conn.execute("DELETE FROM text_regions_fts WHERE document_id = ?", (doc_id_str,))
                self._add_regions_with_conn(
                    conn,
                    doc_uuid,
                    regions,
                    page_meta_map,
                    seen_terms=seen_terms,
                    defer_stats=defer_stats,
                    include_lexicon=include_lexicon,
                )
            self._finalize_document_search_stats_with_conn(conn, doc_id_str)
            conn.execute(
                """
                UPDATE documents
                SET status = ?, status_details = ?, total_pages = ?
                WHERE id = ?
                """,
                (status_val, details_json, total_pages, doc_id_str),
            )

        self._run_write_tx("commit_document_ready", _tx)

    _INDEX_TABLES = (
        "text_regions",
        "text_regions_fts",
        "search_term_pages",
        "search_terms",
        "search_term_deletes",
        "search_specs",
        "doc_search_stats",
        "search_bigram_pages",
        "search_bigrams",
    )

    def _clear_document_index_with_conn(self, conn: sqlite3.Connection, doc_id_str: str) -> None:
        """Removes derived index rows for a document before reindexing."""
        for tbl in self._INDEX_TABLES:
            try:
                conn.execute(f"DELETE FROM {tbl} WHERE document_id = ?", (doc_id_str,))
            except sqlite3.OperationalError:
                pass

    def clear_document_index(self, document_id: UUID) -> None:
        """Removes derived index rows for a single document before reindexing."""
        doc_id_str = str(document_id)

        def _tx(conn: sqlite3.Connection) -> None:
            self._clear_document_index_with_conn(conn, doc_id_str)
            conn.commit()

        self._run_write_tx("clear_document_index", _tx)

    def _invalidate_stale_pipeline_documents_with_conn(
        self,
        conn: sqlite3.Connection,
        expected_version: str,
    ) -> int:
        """Marks indexed documents from an older pipeline version for forced reindexing."""
        rows = conn.execute(
            """
            SELECT id, status_details
            FROM documents
            WHERE status IN (?, ?)
            """,
            (DocStatus.READY_FOR_SEARCH.value, DocStatus.COMPLETED_WITH_WARNINGS.value),
        ).fetchall()
        stale_updates: list[tuple[str, str]] = []
        for row in rows:
            details = json.loads(row["status_details"]) if row["status_details"] else {}
            if details.get("indexing_bypassed"):
                continue
            if details.get("pipeline_version") == expected_version:
                continue
            doc_id_str = str(row["id"])
            details["needs_reindex"] = True
            details["stale_pipeline_version"] = details.get("pipeline_version")
            stale_updates.append((doc_id_str, json.dumps(details)))

        if not stale_updates:
            return 0

        # Only mark stale documents for reindex here; derived index rows are cleared
        # lazily per-document when the worker reindexes them, avoiding multi-GB startup locks.
        conn.executemany(
            "UPDATE documents SET status = ?, status_details = ? WHERE id = ?",
            [(DocStatus.CREATED.value, details_json, doc_id_str) for doc_id_str, details_json in stale_updates],
        )
        invalidated = len(stale_updates)
        logger.info(
            "pipeline_version_changed_forced_reindex",
            expected_version=expected_version,
            invalidated_documents=invalidated,
        )
        return invalidated

    def list_documents_needing_reindex(self, limit: int = 100) -> List[dict]:
        """Returns pending documents flagged with needs_reindex after a pipeline version change."""
        results: List[dict] = []
        try:
            with self._get_connection() as conn:
                rows = conn.execute(
                    """
                    SELECT id, storage_path, status_details
                    FROM documents
                    WHERE status = ?
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (DocStatus.CREATED.value, int(limit)),
                ).fetchall()
                for row in rows:
                    details = json.loads(row["status_details"]) if row["status_details"] else {}
                    if details.get("needs_reindex") and not details.get("indexing_bypassed"):
                        results.append({
                            "id": UUID(str(row["id"])),
                            "storage_path": row["storage_path"],
                            "status_details": details,
                        })
        except Exception as e:
            logger.debug("list_documents_needing_reindex_failed", error=str(e))
        return results

    def find_indexed_document_by_sha256(
        self,
        sha256_hash: str,
        organization_id: str,
        workstation_id: Optional[str],
        exclude_doc_id: Optional[UUID] = None,
        pipeline_version: Optional[str] = None,
    ) -> Optional[UUID]:
        """
        Finds an already-READY_FOR_SEARCH document with identical SHA-256 and matching
        pipeline version strictly within the same organization (and workstation when set)
        to avoid cross-tenant leaks or stale index reuse.
        """
        if not sha256_hash:
            return None
        expected_version = pipeline_version or get_indexing_pipeline_version()
        clauses = ["sha256_hash = ?", "status = ?", "organization_id = ?"]
        params: List[Any] = [sha256_hash, DocStatus.READY_FOR_SEARCH.value, organization_id]
        if workstation_id is not None:
            clauses.append("workstation_id = ?")
            params.append(workstation_id)
        else:
            clauses.append("workstation_id IS NULL")
        if exclude_doc_id is not None:
            clauses.append("id != ?")
            params.append(str(exclude_doc_id))
        where_sql = " AND ".join(clauses)
        try:
            with self._get_connection() as conn:
                row = conn.execute(
                    f"""
                    SELECT id, total_pages, status_details
                    FROM documents
                    WHERE {where_sql}
                    ORDER BY created_at DESC
                    LIMIT 20
                    """,
                    tuple(params),
                ).fetchall()
                for r in row:
                    details = json.loads(r["status_details"]) if r["status_details"] else {}
                    if details.get("indexing_bypassed"):
                        continue
                    if details.get("needs_reindex"):
                        continue
                    if details.get("pipeline_version") != expected_version:
                        continue
                    if int(r["total_pages"] or 0) > 0:
                        return UUID(str(r["id"]))
        except Exception as e:
            logger.debug("find_indexed_document_by_sha256_failed", error=str(e))
        return None

    def clone_document_index(self, source_doc_id: UUID, target_doc_id: UUID) -> Optional[int]:
        """
        Clones completed pages, regions, and precomputed search indexes from an identical
        same-scope document in a single SQLite transaction. Returns cloned total_pages or None.
        """
        src_str = str(source_doc_id)
        dst_str = str(target_doc_id)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"SELECT {PAGE_COLUMNS}, token_count FROM pages WHERE document_id = ? ORDER BY page_number ASC",
                    (src_str,),
                )
                src_pages = cur.fetchall()
                if not src_pages:
                    return None

                page_remap: Dict[str, str] = {}
                new_page_rows: List[tuple] = []
                for p in src_pages:
                    old_pid = str(p["id"])
                    new_pid = str(uuid4())
                    page_remap[old_pid] = new_pid
                    new_page_rows.append((
                        new_pid,
                        dst_str,
                        int(p["page_number"]),
                        float(p["width_points"]),
                        float(p["height_points"]),
                        int(p["rotation_degrees"]),
                        p["route"],
                        p["status"],
                        int(p["native_char_count"]),
                        p["warning_details"],
                        int(p["token_count"] or 0),
                    ))

                cur.executemany(
                    """
                    INSERT OR REPLACE INTO pages
                    (id, document_id, page_number, width_points, height_points, rotation_degrees, route, status, native_char_count, warning_details, token_count)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    new_page_rows,
                )

                # Remap text_regions IDs and page_ids in deterministic namespace so PKs stay unique
                region_rows_out: List[tuple] = []
                fts_rows_out: List[tuple] = []
                page_num_by_old_pid = {str(p["id"]): int(p["page_number"]) for p in src_pages}
                cur.execute(
                    """
                    SELECT id, page_id, source_type, raw_text, normalized_text,
                           bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind
                    FROM text_regions WHERE document_id = ?
                    """,
                    (src_str,),
                )
                while True:
                    batch = cur.fetchmany(2000)
                    if not batch:
                        break
                    region_rows_out.clear()
                    fts_rows_out.clear()
                    for r in batch:
                        old_rid = str(r["id"])
                        old_pid = str(r["page_id"])
                        new_pid = page_remap.get(old_pid)
                        if not new_pid:
                            continue
                        new_rid = str(uuid5(NAMESPACE_OID, f"{dst_str}:{old_rid}"))
                        region_rows_out.append((
                            new_rid,
                            dst_str,
                            new_pid,
                            r["source_type"],
                            r["raw_text"],
                            r["normalized_text"],
                            r["bbox_x"],
                            r["bbox_y"],
                            r["bbox_width"],
                            r["bbox_height"],
                            r["confidence"],
                            r["reading_order"],
                            r["region_kind"],
                        ))
                        if (r["raw_text"] and r["raw_text"].strip()) or (r["normalized_text"] and r["normalized_text"].strip()):
                            fts_rows_out.append((
                                r["raw_text"],
                                r["normalized_text"],
                                dst_str,
                                page_num_by_old_pid.get(old_pid, 1),
                                new_rid,
                            ))
                    if region_rows_out:
                        conn.executemany(
                            """
                            INSERT OR REPLACE INTO text_regions
                            (id, document_id, page_id, source_type, raw_text, normalized_text, bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            region_rows_out,
                        )
                    if fts_rows_out:
                        try:
                            conn.executemany(
                                """
                                INSERT INTO text_regions_fts (raw_text, normalized_text, document_id, page_number, region_id)
                                VALUES (?, ?, ?, ?, ?)
                                """,
                                fts_rows_out,
                            )
                        except Exception:
                            pass

                # Copy document-scoped derived index tables directly inside SQLite
                conn.execute(
                    """
                    INSERT OR REPLACE INTO search_term_pages (document_id, term_norm, page_number, hit_count, source_mask)
                    SELECT ?, term_norm, page_number, hit_count, source_mask FROM search_term_pages WHERE document_id = ?
                    """,
                    (dst_str, src_str),
                )
                conn.execute(
                    """
                    INSERT OR REPLACE INTO search_terms
                        (document_id, term_norm, term_compact, term_skeleton, display_term, term_kind, hit_count, page_count, source_mask)
                    SELECT ?, term_norm, term_compact, term_skeleton, display_term, term_kind, hit_count, page_count, source_mask
                    FROM search_terms WHERE document_id = ?
                    """,
                    (dst_str, src_str),
                )
                conn.execute(
                    """
                    INSERT OR REPLACE INTO search_bigram_pages (document_id, phrase_norm, page_number, hit_count, source_mask)
                    SELECT ?, phrase_norm, page_number, hit_count, source_mask FROM search_bigram_pages WHERE document_id = ?
                    """,
                    (dst_str, src_str),
                )
                conn.execute(
                    """
                    INSERT OR REPLACE INTO search_bigrams
                        (document_id, phrase_norm, phrase_compact, display_phrase, first_term, second_term, hit_count, page_count, source_mask)
                    SELECT ?, phrase_norm, phrase_compact, display_phrase, first_term, second_term, hit_count, page_count, source_mask
                    FROM search_bigrams WHERE document_id = ?
                    """,
                    (dst_str, src_str),
                )
                spec_rows_to_clone = conn.execute(
                    """
                    SELECT page_number, region_id, dimension, canonical_value, raw_unit, raw_text, source_type
                    FROM search_specs WHERE document_id = ?
                    """,
                    (src_str,),
                ).fetchall()
                if spec_rows_to_clone:
                    cloned_spec_rows = [
                        (
                            str(uuid4()),
                            dst_str,
                            int(sr["page_number"]),
                            str(uuid5(NAMESPACE_OID, f"{dst_str}:{sr['region_id']}")),
                            sr["dimension"],
                            sr["canonical_value"],
                            sr["raw_unit"],
                            sr["raw_text"],
                            sr["source_type"],
                        )
                        for sr in spec_rows_to_clone
                    ]
                    conn.executemany(
                        """
                        INSERT OR REPLACE INTO search_specs
                            (id, document_id, page_number, region_id, dimension, canonical_value, raw_unit, raw_text, source_type)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        cloned_spec_rows,
                    )
                conn.execute(
                    """
                    INSERT OR REPLACE INTO doc_search_stats (document_id, total_pages, total_tokens, avg_page_tokens)
                    SELECT ?, total_pages, total_tokens, avg_page_tokens FROM doc_search_stats WHERE document_id = ?
                    """,
                    (dst_str, src_str),
                )
                total_pages = len(src_pages)
                conn.execute(
                    "UPDATE documents SET total_pages = ? WHERE id = ?",
                    (total_pages, dst_str),
                )
                conn.commit()

            # Refresh caches cleanly from SQLite
            self.regions.pop(target_doc_id, None)
            self.regions_by_page_cache.pop(target_doc_id, None)
            self.doc_word_index.pop(target_doc_id, None)
            self.pages.pop(target_doc_id, None)
            self.refresh_document(target_doc_id)
            return total_pages
        except Exception as e:
            logger.error("clone_document_index_failed", source=src_str, target=dst_str, error=str(e))
            return None

    def update_page_status(
        self,
        doc_id: UUID,
        page_number: int,
        status: PageStatus,
        warning: Optional[str] = None,
    ) -> None:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        status_val = status.value if hasattr(status, "value") else str(status)
        for p in self.pages.get(doc_uuid, []) or self.pages.get(str(doc_uuid), []):
            if p["page_number"] == page_number:
                p["status"] = status
                p["warning_details"] = warning
                break

        self._run_write_tx(
            "update_page_status",
            lambda conn: conn.execute(
                """
                UPDATE pages 
                SET status = ?, warning_details = ?
                WHERE document_id = ? AND page_number = ?
                """,
                (status_val, warning, str(doc_uuid), page_number),
            ),
        )

    def _resolve_page_map(
        self,
        conn: sqlite3.Connection,
        doc_id: UUID,
        regions: List[PageTextRegion],
        page_meta_map: Dict[Any, int],
    ) -> Dict[str, int]:
        missing_pids = {str(r.page_id) for r in regions if r.page_id not in page_meta_map}
        resolved_page_map: Dict[str, int] = {str(k): int(v) for k, v in page_meta_map.items()}
        if missing_pids:
            missing_list = list(missing_pids)
            cur = conn.cursor()
            for i in range(0, len(missing_list), 500):
                chunk = missing_list[i : i + 500]
                placeholders = ",".join("?" for _ in chunk)
                cur.execute(
                    f"SELECT id, page_number FROM pages WHERE document_id = ? AND id IN ({placeholders})",
                    (str(doc_id), *chunk),
                )
                for row in cur.fetchall():
                    resolved_page_map[str(row["id"])] = int(row["page_number"])
        return resolved_page_map

    def _add_regions_with_conn(
        self,
        conn: sqlite3.Connection,
        doc_id: UUID,
        new_regions: List[PageTextRegion],
        page_meta_map: Dict[Any, int],
        *,
        seen_terms: Optional[Set[str]] = None,
        seen_phrases: Optional[Set[str]] = None,
        defer_stats: bool = False,
        include_lexicon: bool = True,
    ) -> None:
        data = [
            (
                str(r.id),
                str(doc_id),
                str(r.page_id),
                r.source_type,
                r.raw_text,
                r.normalized_text,
                r.bbox.x,
                r.bbox.y,
                r.bbox.width,
                r.bbox.height,
                r.confidence if r.confidence is not None else 1.0,
                r.reading_order,
                r.region_kind,
            )
            for r in new_regions
        ]
        conn.executemany(
            """
            INSERT OR REPLACE INTO text_regions
            (id, document_id, page_id, source_type, raw_text, normalized_text, bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            data,
        )

        try:
            fts_data = [
                (
                    r.raw_text,
                    r.normalized_text,
                    str(doc_id),
                    page_meta_map.get(r.page_id, 1),
                    str(r.id),
                )
                for r in new_regions
                if (r.raw_text and r.raw_text.strip()) or (r.normalized_text and r.normalized_text.strip())
            ]
            if fts_data:
                conn.executemany(
                    """
                    INSERT INTO text_regions_fts (raw_text, normalized_text, document_id, page_number, region_id)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    fts_data,
                )
        except Exception as fts_insert_err:
            logger.warning("fts_insert_skipped", document_id=str(doc_id), error=str(fts_insert_err))

        if include_lexicon:
            resolved_page_map = self._resolve_page_map(conn, doc_id, new_regions, page_meta_map)
            self._upsert_search_terms_with_conn(
                conn,
                str(doc_id),
                new_regions,
                resolved_page_map,
                seen_terms=seen_terms,
                seen_phrases=seen_phrases,
                defer_stats=defer_stats,
            )

    def add_regions(
        self,
        doc_id: UUID,
        new_regions: List[PageTextRegion],
        *,
        seen_terms: Optional[Set[str]] = None,
        seen_phrases: Optional[Set[str]] = None,
        defer_stats: bool = False,
        update_memory_cache: bool = True,
        include_lexicon: bool = True,
    ) -> None:
        if not new_regions:
            return
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        page_meta_map = {
            p["id"]: p.get("page_number", 1)
            for p in self.pages.get(doc_uuid, []) or self.pages.get(str(doc_uuid), [])
        }
        if update_memory_cache:
            if doc_uuid not in self.regions:
                self.regions[doc_uuid] = []
            self.regions[doc_uuid].extend(new_regions)
            self._evict_region_cache_if_needed()

            # Update fast in-memory page and inverted word index caches
            p_cache = self.regions_by_page_cache.setdefault(doc_uuid, {})
            w_index = self.doc_word_index.setdefault(doc_uuid, {})

            for r in new_regions:
                p_num = page_meta_map.get(r.page_id, 1)
                p_cache.setdefault(p_num, []).append(r)
                if r.normalized_text:
                    w_index.setdefault(r.normalized_text, set()).add(p_num)
                    for sub in re.split(r"[\s\-_/.]+", r.normalized_text):
                        if sub and len(sub) >= 2:
                            w_index.setdefault(sub, set()).add(p_num)
                if r.raw_text:
                    raw_u = r.raw_text.upper().strip()
                    w_index.setdefault(raw_u, set()).add(p_num)

        self._run_write_tx(
            "add_regions",
            lambda conn: self._add_regions_with_conn(
                conn,
                doc_id,
                new_regions,
                page_meta_map,
                seen_terms=seen_terms,
                seen_phrases=seen_phrases,
                defer_stats=defer_stats,
                include_lexicon=include_lexicon,
            ),
        )

    def upsert_search_terms(
        self,
        doc_id: UUID,
        regions: List[PageTextRegion],
        *,
        seen_terms: Optional[Set[str]] = None,
        seen_phrases: Optional[Set[str]] = None,
        defer_stats: bool = False,
    ) -> None:
        """Upserts search_terms / SymSpell / bigrams for regions in a single SQLite transaction."""
        if not regions:
            return
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        page_meta_map = {
            p["id"]: p.get("page_number", 1)
            for p in self.pages.get(doc_uuid, []) or self.pages.get(str(doc_uuid), [])
        }
        def _tx(conn: sqlite3.Connection) -> None:
            resolved_page_map = self._resolve_page_map(conn, doc_id, regions, page_meta_map)
            self._upsert_search_terms_with_conn(
                conn,
                str(doc_id),
                regions,
                resolved_page_map,
                seen_terms=seen_terms,
                seen_phrases=seen_phrases,
                defer_stats=defer_stats,
            )

        self._run_write_tx("upsert_search_terms", _tx)

    @staticmethod
    def _delete_page_regions_with_conn(
        conn: sqlite3.Connection,
        doc_id_str: str,
        page_ids: List[str],
        page_numbers: List[int],
    ) -> None:
        """Deletes prior regions (and FTS rows only if prior regions existed) for the given pages."""
        if not page_ids:
            return
        deleted = 0
        for i in range(0, len(page_ids), 500):
            chunk = page_ids[i : i + 500]
            placeholders = ",".join("?" for _ in chunk)
            cur = conn.execute(
                f"DELETE FROM text_regions WHERE document_id = ? AND page_id IN ({placeholders})",
                [doc_id_str, *chunk],
            )
            deleted += cur.rowcount or 0
        if deleted > 0 and page_numbers:
            for i in range(0, len(page_numbers), 500):
                chunk = page_numbers[i : i + 500]
                placeholders = ",".join("?" for _ in chunk)
                try:
                    conn.execute(
                        f"DELETE FROM text_regions_fts WHERE document_id = ? AND page_number IN ({placeholders})",
                        [doc_id_str, *chunk],
                    )
                except Exception:
                    pass

    def add_regions_and_statuses_batch(
        self,
        doc_id: UUID,
        regions: List[PageTextRegion],
        page_statuses: List[Tuple[int, PageStatus, Optional[str]]],
        *,
        seen_terms: Optional[Set[str]] = None,
        defer_stats: bool = True,
        update_memory_cache: bool = True,
        include_lexicon: bool = True,
        defer_wal_checkpoint: bool = True,
    ) -> None:
        """
        Atomically replaces prior regions for the batch's pages and writes new text regions,
        FTS rows, optional lexicon entries, and page statuses in ONE single SQLite transaction.
        """
        if not regions and not page_statuses:
            return
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        doc_pages = self.pages.get(doc_uuid, []) or self.pages.get(str(doc_uuid), [])
        page_meta_map = {p["id"]: p.get("page_number", 1) for p in doc_pages}
        page_num_to_id = {p.get("page_number", 1): p["id"] for p in doc_pages}

        batch_page_id_set: Set[UUID] = {r.page_id for r in regions}
        batch_page_num_set: Set[int] = {page_meta_map[r.page_id] for r in regions if r.page_id in page_meta_map}
        for p_num, _, _ in page_statuses:
            batch_page_num_set.add(p_num)
            pid = page_num_to_id.get(p_num)
            if pid is not None:
                batch_page_id_set.add(pid)

        if regions and update_memory_cache:
            existing_regs = self.regions.get(doc_uuid)
            if existing_regs:
                self.regions[doc_uuid] = [r for r in existing_regs if r.page_id not in batch_page_id_set]
            else:
                self.regions[doc_uuid] = []
            self.regions[doc_uuid].extend(regions)
            self._evict_region_cache_if_needed()
            p_cache = self.regions_by_page_cache.setdefault(doc_uuid, {})
            for p_num in batch_page_num_set:
                p_cache.pop(p_num, None)
            w_index = self.doc_word_index.setdefault(doc_uuid, {})
            for r in regions:
                p_num = page_meta_map.get(r.page_id, 1)
                p_cache.setdefault(p_num, []).append(r)
                if r.normalized_text:
                    w_index.setdefault(r.normalized_text, set()).add(p_num)
                    for sub in re.split(r"[\s\-_/.]+", r.normalized_text):
                        if sub and len(sub) >= 2:
                            w_index.setdefault(sub, set()).add(p_num)
                if r.raw_text:
                    w_index.setdefault(r.raw_text.upper().strip(), set()).add(p_num)

        if page_statuses:
            update_map = {p_num: (st, warn) for p_num, st, warn in page_statuses}
            for p in doc_pages:
                hit = update_map.get(p["page_number"])
                if hit is not None:
                    p["status"] = hit[0]
                    p["warning_details"] = hit[1]

        batch_page_ids = [str(pid) for pid in batch_page_id_set]
        batch_page_nums = sorted(batch_page_num_set)

        def _tx(conn: sqlite3.Connection) -> None:
            if defer_wal_checkpoint:
                conn.execute("PRAGMA wal_autocheckpoint = 0;")
            self._delete_page_regions_with_conn(conn, str(doc_uuid), batch_page_ids, batch_page_nums)
            if regions:
                self._add_regions_with_conn(
                    conn,
                    doc_uuid,
                    regions,
                    page_meta_map,
                    seen_terms=seen_terms,
                    defer_stats=defer_stats,
                    include_lexicon=include_lexicon,
                )
            if page_statuses:
                rows = [
                    (st.value if hasattr(st, "value") else str(st), warn, str(doc_uuid), p_num)
                    for p_num, st, warn in page_statuses
                ]
                conn.executemany(
                    """
                    UPDATE pages
                    SET status = ?, warning_details = ?
                    WHERE document_id = ? AND page_number = ?
                    """,
                    rows,
                )

        self._run_write_tx("add_regions_and_statuses_batch", _tx)

    @staticmethod
    def _prefix_upper_bound(prefix: str) -> str:
        """Computes the exclusive upper bound string for a binary B-tree prefix range scan."""
        return prefix_upper_bound(prefix)

    @classmethod
    def _aggregate_lexicon_from_regions(
        cls,
        regions: List[PageTextRegion],
        page_map: Dict[str, int],
    ) -> Tuple[Dict[Tuple[str, int], Dict[str, Any]], Dict[str, Dict[str, Any]]]:
        """Delegates to shared search_lexicon helper (kept for callers expecting 2-tuple)."""
        per_term_page, term_meta, _page_tokens = aggregate_lexicon_from_regions(regions, page_map)
        return per_term_page, term_meta

    @classmethod
    def _aggregate_bigrams_from_regions(
        cls,
        regions: List[PageTextRegion],
        page_map: Dict[str, int],
    ) -> Tuple[Dict[Tuple[str, int], Dict[str, Any]], Dict[str, Dict[str, Any]]]:
        """Delegates to shared search_lexicon helper."""
        return aggregate_bigrams_from_regions(regions, page_map)

    @classmethod
    def _upsert_search_terms_with_conn(
        cls,
        conn: sqlite3.Connection,
        doc_id_str: str,
        regions: List[PageTextRegion],
        page_map: Dict[str, int],
        *,
        seen_terms: Optional[Set[str]] = None,
        seen_phrases: Optional[Set[str]] = None,
        defer_stats: bool = False,
    ) -> int:
        """Atomically upserts lexicon, SymSpell deletes (deduped via seen_terms), bigrams, specs, and BM25 stats."""
        per_term_page, term_meta, page_token_counts = aggregate_lexicon_from_regions(regions, page_map)
        if not per_term_page:
            return 0

        stp_rows = [
            (doc_id_str, t_norm, p_num, stats["hit_count"], stats["source_mask"])
            for (t_norm, p_num), stats in per_term_page.items()
        ]
        conn.executemany(
            """
            INSERT INTO search_term_pages (document_id, term_norm, page_number, hit_count, source_mask)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(document_id, term_norm, page_number) DO UPDATE SET
                hit_count = search_term_pages.hit_count + excluded.hit_count,
                source_mask = search_term_pages.source_mask | excluded.source_mask
            """,
            stp_rows,
        )

        # Refresh exact aggregated counts for touched terms in this document
        touched_terms = list(term_meta.keys())
        cur = conn.cursor()
        agg_rows: List[Tuple[str, str, str, str, str, str, int, int, int]] = []
        chunk_size = 400
        for i in range(0, len(touched_terms), chunk_size):
            chunk = touched_terms[i : i + chunk_size]
            placeholders = ",".join("?" for _ in chunk)
            cur.execute(
                f"""
                SELECT term_norm, hit_count, source_mask
                FROM search_term_pages
                WHERE document_id = ? AND term_norm IN ({placeholders})
                """,
                (doc_id_str, *chunk),
            )
            totals: Dict[str, List[int]] = {}
            for row in cur.fetchall():
                t = row["term_norm"]
                acc = totals.get(t)
                if acc is None:
                    totals[t] = [int(row["hit_count"]), 1, int(row["source_mask"])]
                else:
                    acc[0] += int(row["hit_count"])
                    acc[1] += 1
                    acc[2] |= int(row["source_mask"])

            for t, (total_hits, total_pages, combined_mask) in totals.items():
                meta = term_meta[t]
                agg_rows.append((
                    doc_id_str,
                    t,
                    meta["term_compact"],
                    meta["term_skeleton"],
                    meta["display_term"],
                    meta["term_kind"],
                    total_hits,
                    total_pages,
                    combined_mask,
                ))

        if agg_rows:
            conn.executemany(
                """
                INSERT INTO search_terms
                    (document_id, term_norm, term_compact, term_skeleton, display_term, term_kind, hit_count, page_count, source_mask)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(document_id, term_norm) DO UPDATE SET
                    term_skeleton = excluded.term_skeleton,
                    hit_count = excluded.hit_count,
                    page_count = excluded.page_count,
                    source_mask = search_terms.source_mask | excluded.source_mask
                """,
                agg_rows,
            )

        if seen_terms is not None:
            seen_terms.update(term_meta.keys())

        # Upsert canonical engineering specs for O(log N) range/unit queries
        spec_records = aggregate_specs_from_regions(regions, page_map)
        if spec_records:
            spec_rows = [
                (
                    str(uuid5(NAMESPACE_OID, f"{doc_id_str}:{rec.region_id}:{rec.dimension.value}:{rec.canonical_value}")),
                    doc_id_str,
                    rec.page_number,
                    rec.region_id,
                    rec.dimension.value,
                    rec.canonical_value,
                    rec.raw_unit,
                    rec.raw_text,
                    rec.source_type,
                )
                for rec in spec_records
            ]
            conn.executemany(
                """
                INSERT OR REPLACE INTO search_specs
                    (id, document_id, page_number, region_id, dimension, canonical_value, raw_unit, raw_text, source_type)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                spec_rows,
            )

        # Update per-page token counts and (unless deferred) doc-level BM25 stats
        if page_token_counts:
            conn.executemany(
                """
                UPDATE pages
                SET token_count = token_count + ?
                WHERE document_id = ? AND page_number = ?
                """,
                [(cnt, doc_id_str, p_num) for p_num, cnt in page_token_counts.items()],
            )
            if not defer_stats:
                cur.execute(
                    """
                    SELECT COUNT(*) AS cnt, COALESCE(SUM(token_count), 0) AS total_tok,
                           COALESCE(AVG(NULLIF(token_count, 0)), 0.0) AS avg_tok
                    FROM pages
                    WHERE document_id = ? AND token_count > 0
                    """,
                    (doc_id_str,),
                )
                stat_row = cur.fetchone()
                if stat_row:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO doc_search_stats
                            (document_id, total_pages, total_tokens, avg_page_tokens)
                        VALUES (?, ?, ?, ?)
                        """,
                        (
                            doc_id_str,
                            int(stat_row["cnt"] or 0),
                            int(stat_row["total_tok"] or 0),
                            float(stat_row["avg_tok"] or 0.0),
                        ),
                    )

        # Upsert real phrase / bigram index atomically in the same transaction
        per_phrase_page, phrase_meta = aggregate_bigrams_from_regions(regions, page_map)
        if per_phrase_page:
            sbp_rows = [
                (doc_id_str, p_norm, p_num, stats["hit_count"], stats["source_mask"])
                for (p_norm, p_num), stats in per_phrase_page.items()
            ]
            conn.executemany(
                """
                INSERT INTO search_bigram_pages (document_id, phrase_norm, page_number, hit_count, source_mask)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(document_id, phrase_norm, page_number) DO UPDATE SET
                    hit_count = search_bigram_pages.hit_count + excluded.hit_count,
                    source_mask = search_bigram_pages.source_mask | excluded.source_mask
                """,
                sbp_rows,
            )
            touched_phrases = list(phrase_meta.keys())
            bg_rows: List[Tuple[str, str, str, str, str, str, int, int, int]] = []
            for i in range(0, len(touched_phrases), chunk_size):
                chunk = touched_phrases[i : i + chunk_size]
                placeholders = ",".join("?" for _ in chunk)
                cur.execute(
                    f"""
                    SELECT phrase_norm, hit_count, source_mask
                    FROM search_bigram_pages
                    WHERE document_id = ? AND phrase_norm IN ({placeholders})
                    """,
                    (doc_id_str, *chunk),
                )
                p_totals: Dict[str, List[int]] = {}
                for row in cur.fetchall():
                    pn = row["phrase_norm"]
                    acc = p_totals.get(pn)
                    if acc is None:
                        p_totals[pn] = [int(row["hit_count"]), 1, int(row["source_mask"])]
                    else:
                        acc[0] += int(row["hit_count"])
                        acc[1] += 1
                        acc[2] |= int(row["source_mask"])
                for pn, (th, tp, mask) in p_totals.items():
                    pm = phrase_meta[pn]
                    bg_rows.append((
                        doc_id_str,
                        pn,
                        pm["phrase_compact"],
                        pm["display_phrase"],
                        pm["first_term"],
                        pm["second_term"],
                        th,
                        tp,
                        mask,
                    ))
            if bg_rows:
                conn.executemany(
                    """
                    INSERT INTO search_bigrams
                        (document_id, phrase_norm, phrase_compact, display_phrase, first_term, second_term, hit_count, page_count, source_mask)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(document_id, phrase_norm) DO UPDATE SET
                        hit_count = excluded.hit_count,
                        page_count = excluded.page_count,
                        source_mask = search_bigrams.source_mask | excluded.source_mask
                    """,
                    bg_rows,
                )

        return len(agg_rows)

    def _backfill_missing_search_terms_with_conn(
        self,
        conn: sqlite3.Connection,
        doc_id_str: Optional[str] = None,
        force_all: bool = False,
    ) -> int:
        """Backfills search_terms & search_term_pages from existing text_regions rows."""
        cur = conn.cursor()
        if doc_id_str:
            target_docs = [doc_id_str]
        elif force_all:
            cur.execute("SELECT DISTINCT document_id FROM text_regions")
            target_docs = [str(row["document_id"]) for row in cur.fetchall()]
        else:
            cur.execute(
                """
                SELECT d.id AS document_id
                FROM documents d
                WHERE EXISTS (
                    SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1
                )
                  AND NOT EXISTS (
                    SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1
                )
                """
            )
            target_docs = [str(row["document_id"]) for row in cur.fetchall()]

        total_terms = 0
        for d_id in target_docs:
            cur.execute("DELETE FROM search_term_pages WHERE document_id = ?", (d_id,))
            cur.execute("DELETE FROM search_terms WHERE document_id = ?", (d_id,))
            cur.execute("DELETE FROM search_term_deletes WHERE document_id = ?", (d_id,))
            cur.execute("DELETE FROM search_specs WHERE document_id = ?", (d_id,))
            cur.execute("DELETE FROM doc_search_stats WHERE document_id = ?", (d_id,))
            cur.execute("DELETE FROM search_bigram_pages WHERE document_id = ?", (d_id,))
            cur.execute("DELETE FROM search_bigrams WHERE document_id = ?", (d_id,))
            cur.execute("UPDATE pages SET token_count = 0 WHERE document_id = ?", (d_id,))
            cur.execute(
                """
                SELECT tr.id, tr.page_id, tr.source_type, tr.raw_text, tr.normalized_text,
                       tr.bbox_x, tr.bbox_y, tr.bbox_width, tr.bbox_height, tr.reading_order,
                       tr.region_kind,
                       COALESCE(p.page_number, 1) AS page_number
                FROM text_regions tr
                LEFT JOIN pages p ON p.id = tr.page_id
                WHERE tr.document_id = ?
                """,
                (d_id,),
            )
            rows = cur.fetchall()
            if not rows:
                continue

            page_map: Dict[str, int] = {}
            regions_batch: List[PageTextRegion] = []
            for row in rows:
                p_id_str = str(row["page_id"])
                page_map[p_id_str] = int(row["page_number"])
                try:
                    p_uuid = UUID(p_id_str)
                    r_uuid = UUID(str(row["id"]))
                    d_uuid = UUID(d_id)
                except ValueError:
                    continue
                bw = float(row["bbox_width"]) if row["bbox_width"] and float(row["bbox_width"]) > 0 else 1.0
                bh = float(row["bbox_height"]) if row["bbox_height"] and float(row["bbox_height"]) > 0 else 1.0
                regions_batch.append(
                    PageTextRegion(
                        id=r_uuid,
                        page_id=p_uuid,
                        document_id=d_uuid,
                        source_type="OCR" if str(row["source_type"]).upper() == "OCR" else "NATIVE",
                        raw_text=row["raw_text"] or "",
                        normalized_text=row["normalized_text"] or "",
                        bbox=BoundingBox(x=float(row["bbox_x"]), y=float(row["bbox_y"]), width=bw, height=bh),
                        reading_order=int(row["reading_order"] or 0),
                        region_kind=row["region_kind"],
                    )
                )

            if regions_batch:
                total_terms += self._upsert_search_terms_with_conn(conn, d_id, regions_batch, page_map)
        return total_terms

    def backfill_search_terms(self, doc_id: Optional[UUID] = None) -> int:
        """Public helper to rebuild persistent lexicon tables for one or all un-indexed documents."""
        try:
            with self._get_connection() as conn:
                count = self._backfill_missing_search_terms_with_conn(
                    conn,
                    str(doc_id) if doc_id else None,
                )
                conn.commit()
                return count
        except Exception as e:
            logger.error("backfill_search_terms_failed", error=str(e), doc_id=str(doc_id) if doc_id else None)
            return 0

    def ensure_search_terms_indexed(self, doc_id: UUID) -> None:
        """Lazily backfills a document if it has text_regions but no search_terms yet."""
        doc_str = str(doc_id)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute("SELECT 1 FROM search_terms WHERE document_id = ? LIMIT 1", (doc_str,))
                if cur.fetchone():
                    return
                cur.execute("SELECT 1 FROM text_regions WHERE document_id = ? LIMIT 1", (doc_str,))
                if not cur.fetchone():
                    return
                self._backfill_missing_search_terms_with_conn(conn, doc_str)
                conn.commit()
        except Exception as e:
            logger.debug("ensure_search_terms_failed", error=str(e), doc_id=doc_str)

    def suggest_terms(
        self,
        document_ids: List[UUID],
        query: str,
        limit: Optional[int] = None,
        source_types: Optional[List[str]] = None,
    ) -> Tuple[List[dict], int]:
        """
        Ranked autocomplete across one document (ACTIVE_DOC) or many (ALL_VAULT),
        unifying all PDFpack search algorithms:
        1. Exact & binary B-tree prefix scan (term_norm)
        2. Compact delimiter-agnostic prefix scan (term_compact: PT001 / PT 001 -> PT-001A)
        3. Wildcard (* and ?) matching
        4. Safe ReDoS-guarded Regex (/pattern/ or regex:pattern) matching
        5. Substring / component containment (CONTAINS, >=3 chars: 001A -> PT-001A)
        6. OCR visual confusion & ISA-5.1 disambiguation (O<->0, I<->1, etc.)
        7. Fuzzy Levenshtein distance <= 1 (for >=3 chars)

        When limit is None (or <= 0), returns ALL matched terms found.
        """
        import time as _time
        from pdfpack_common.matching import is_confusion_match

        if not document_ids:
            return ([], 0)

        raw_q = (query or "").strip()
        if not raw_q:
            return ([], 0)

        is_regex_q = (
            raw_q.lower().startswith("regex:")
            or (raw_q.startswith("/") and raw_q.endswith("/") and len(raw_q) >= 3)
        )
        is_wildcard_q = (not is_regex_q) and ("*" in raw_q or "?" in raw_q)

        safe_limit: Optional[int] = None
        if limit is not None and int(limit) > 0:
            safe_limit = int(limit)

        doc_strs = [str(d) for d in document_ids]
        placeholders = ",".join("?" for _ in doc_strs)
        allowed_source_mask = resolve_source_mask(source_types)

        # Aggregated candidates keyed by term_norm
        candidates: Dict[str, Dict[str, Any]] = {}

        def _merge_rows(
            rows: List[sqlite3.Row],
            match_type: str,
            match_rank: int,
            exact_norm: str = "",
            exact_compact: str = "",
        ) -> None:
            merge_suggest_rows(
                candidates,
                rows,
                match_type,
                match_rank,
                exact_norm,
                exact_compact,
                allowed_source_mask=allowed_source_mask,
            )

        is_tag_like = False
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()

                # Mode A: Regex (/pattern/ or regex:pattern)
                if is_regex_q:
                    try:
                        pattern = TagNormalizer.build_regex_pattern(raw_q)
                    except Exception:
                        return ([], 0)
                    t_budget = _time.perf_counter()
                    cur.execute(
                        f"""
                        SELECT document_id, term_norm, term_compact, display_term, term_kind,
                               hit_count, page_count, source_mask
                        FROM search_terms
                        WHERE document_id IN ({placeholders})
                        """,
                        (*doc_strs,),
                    )
                    matched_rows = []
                    for row in cur.fetchall():
                        if _time.perf_counter() - t_budget > 0.35:
                            break
                        if pattern.search(row["term_norm"]) or pattern.search(row["display_term"]):
                            matched_rows.append(row)
                    _merge_rows(matched_rows, "REGEX", 5)

                # Mode B: Wildcard (* and ?)
                elif is_wildcard_q:
                    wildcard_like = (
                        raw_q.upper()
                        .replace("\\", "\\\\")
                        .replace("%", "\\%")
                        .replace("_", "\\_")
                        .replace("*", "%")
                        .replace("?", "_")
                    )
                    wildcard_rx = TagNormalizer.build_wildcard_regex(raw_q)
                    # Convert * -> % and ? -> _ for fast SQL pre-filter, then verify with boundary regex
                    cur.execute(
                        f"""
                        SELECT document_id, term_norm, term_compact, display_term, term_kind,
                               hit_count, page_count, source_mask
                        FROM search_terms
                        WHERE document_id IN ({placeholders})
                          AND term_norm LIKE ? ESCAPE '\\'
                        """,
                        (*doc_strs, wildcard_like),
                    )
                    matched_rows = [
                        row for row in cur.fetchall()
                        if wildcard_rx.search(row["term_norm"]) or wildcard_like.strip("%_") == ""
                    ]
                    # Also match separator-agnostic compact form if user typed wildcard across separators
                    if not matched_rows:
                        compact_like = TagNormalizer.compact_suggest_term(raw_q.replace("*", "\x01").replace("?", "\x02"))
                        compact_like = (
                            compact_like
                            .replace("\\", "\\\\")
                            .replace("%", "\\%")
                            .replace("_", "\\_")
                            .replace("\x01", "%")
                            .replace("\x02", "_")
                        )
                        cur.execute(
                            f"""
                            SELECT document_id, term_norm, term_compact, display_term, term_kind,
                                   hit_count, page_count, source_mask
                            FROM search_terms
                            WHERE document_id IN ({placeholders})
                              AND term_compact LIKE ? ESCAPE '\\'
                            """,
                            (*doc_strs, compact_like),
                        )
                        matched_rows = cur.fetchall()
                    _merge_rows(matched_rows, "WILDCARD", 5)

                # Mode C: Unified Standard + Tag + Substring + OCR Confusion + Fuzzy
                else:
                    q_clean = TagNormalizer.normalize_suggest_term(raw_q)
                    if not q_clean:
                        raw_upper = raw_q.upper()
                        if len(raw_upper) < 2:
                            return ([], 0)
                        q_clean = raw_upper

                    q_compact = TagNormalizer.compact_suggest_term(q_clean)
                    if len(q_clean) < 2 and len(q_compact) < 2:
                        return ([], 0)

                    is_tag_like = any(ch.isdigit() for ch in q_clean) or any(ch in q_clean for ch in "-_/.#")
                    prefix_upper = self._prefix_upper_bound(q_clean)
                    compact_upper = self._prefix_upper_bound(q_compact) if q_compact else "\uffff"

                    # 1. Exact / Binary B-tree prefix scan on term_norm
                    cur.execute(
                        f"""
                        SELECT document_id, term_norm, term_compact, display_term, term_kind,
                               hit_count, page_count, source_mask
                        FROM search_terms
                        WHERE document_id IN ({placeholders})
                          AND term_norm COLLATE BINARY >= ?
                          AND term_norm COLLATE BINARY < ?
                        ORDER BY hit_count DESC, page_count DESC
                        """,
                        (*doc_strs, q_clean, prefix_upper),
                    )
                    _merge_rows(cur.fetchall(), "PREFIX", 5, exact_norm=q_clean, exact_compact=q_compact)

                    # 2. Separator-agnostic compact prefix scan (e.g. 'PT001' or 'PT 001' -> 'PT-001A')
                    if q_compact and len(q_compact) >= 2:
                        cur.execute(
                            f"""
                            SELECT document_id, term_norm, term_compact, display_term, term_kind,
                                   hit_count, page_count, source_mask
                            FROM search_terms
                            WHERE document_id IN ({placeholders})
                              AND term_compact COLLATE BINARY >= ?
                              AND term_compact COLLATE BINARY < ?
                            ORDER BY hit_count DESC, page_count DESC
                            """,
                            (*doc_strs, q_compact, compact_upper),
                        )
                        _merge_rows(cur.fetchall(), "COMPACT_PREFIX", 4, exact_norm=q_clean, exact_compact=q_compact)

                    # 3. Substring / component containment (>=3 chars: e.g. '001A' -> 'PT-001A')
                    if len(q_compact) >= 3:
                        escaped_like = (
                            q_compact
                            .replace("\\", "\\\\")
                            .replace("%", "\\%")
                            .replace("_", "\\_")
                        )
                        cur.execute(
                            f"""
                            SELECT document_id, term_norm, term_compact, display_term, term_kind,
                                   hit_count, page_count, source_mask
                            FROM search_terms
                            WHERE document_id IN ({placeholders})
                              AND term_compact LIKE ? ESCAPE '\\'
                            ORDER BY hit_count DESC, page_count DESC
                            """,
                            (*doc_strs, f"%{escaped_like}%"),
                        )
                        _merge_rows(cur.fetchall(), "CONTAINS", 3, exact_norm=q_clean, exact_compact=q_compact)

                    # 4. O(log V) OCR visual confusion lookup via term_skeleton index
                    if len(q_compact) >= 3:
                        q_skel = TagNormalizer.ocr_skeleton(q_clean)
                        confusion_rx = TagNormalizer.build_confusion_boundary_regex(q_clean)
                        if q_skel:
                            cur.execute(
                                f"""
                                SELECT document_id, term_norm, term_compact, display_term, term_kind,
                                       hit_count, page_count, source_mask
                                FROM search_terms
                                WHERE document_id IN ({placeholders})
                                  AND term_skeleton COLLATE BINARY = ?
                                """,
                                (*doc_strs, q_skel),
                            )
                            ocr_rows = [
                                row for row in cur.fetchall()
                                if row["term_norm"] not in candidates
                                and (
                                    confusion_rx.search(row["term_norm"])
                                    or is_confusion_match(q_clean, row["term_norm"])
                                )
                            ]
                            if ocr_rows:
                                _merge_rows(ocr_rows, "OCR_CONFUSION", 2, exact_norm=q_clean, exact_compact=q_compact)

                        # 5. In-memory RapidFuzz OSA fuzzy lookup (Damerau-Levenshtein <= 1) over search_terms
                        from pdfpack_common.fuzzy import damerau_levenshtein_distance

                        q_len = len(q_compact)
                        fuzzy_rows: List[sqlite3.Row] = []
                        if q_len >= 2:
                            cur.execute(
                                f"""
                                SELECT document_id, term_norm, term_compact, display_term,
                                       term_kind, hit_count, page_count, source_mask
                                FROM search_terms
                                WHERE document_id IN ({placeholders})
                                  AND LENGTH(term_compact) BETWEEN ? AND ?
                                """,
                                (*doc_strs, max(1, q_len - 1), q_len + 1),
                            )
                            seen_fuzzy: Set[Tuple[str, str]] = set()
                            for row in cur.fetchall():
                                rk = (row["document_id"], row["term_norm"])
                                if rk in seen_fuzzy or row["term_norm"] in candidates:
                                    continue
                                if damerau_levenshtein_distance(q_compact, row["term_compact"], max_dist=1) <= 1:
                                    seen_fuzzy.add(rk)
                                    fuzzy_rows.append(row)
                        if fuzzy_rows:
                            _merge_rows(fuzzy_rows, "FUZZY", 1, exact_norm=q_clean, exact_compact=q_compact)
        except Exception as e:
            logger.error("suggest_terms_failed", error=str(e))
            return ([], 0)

        return rank_suggest_candidates(candidates, is_tag_like=is_tag_like, limit=safe_limit)

    def suggest_phrases(
        self,
        document_ids: List[UUID],
        query: str,
        limit: Optional[int] = None,
        source_types: Optional[List[str]] = None,
    ) -> Tuple[List[dict], int]:
        """
        Sub-2ms real phrase autocomplete backed by search_bigrams.
        Matches e.g. 'BALL VA' -> 'BALL VALVE', 'FEEDWATER P' -> 'FEEDWATER PUMP'.
        """
        if not document_ids:
            return ([], 0)
        parts = [p for p in re.split(r"\s+", (query or "").strip()) if p]
        if len(parts) < 2:
            return ([], 0)

        p1 = TagNormalizer.normalize_suggest_term(parts[-2])
        p2 = TagNormalizer.normalize_suggest_term(parts[-1])
        if not p1 or not p2:
            return ([], 0)

        prefix = f"{p1} {p2}"
        upper = self._prefix_upper_bound(prefix)
        doc_strs = [str(d) for d in document_ids]
        placeholders = ",".join("?" for _ in doc_strs)
        allowed_source_mask = resolve_source_mask(source_types)
        merged: Dict[str, Dict[str, Any]] = {}

        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT document_id, phrase_norm, display_phrase, hit_count, page_count, source_mask
                    FROM search_bigrams
                    WHERE document_id IN ({placeholders})
                      AND phrase_norm COLLATE BINARY >= ?
                      AND phrase_norm COLLATE BINARY < ?
                    ORDER BY hit_count DESC, page_count DESC
                    """,
                    (*doc_strs, prefix, upper),
                )
                for row in cur.fetchall():
                    row_mask = int(row["source_mask"])
                    if (row_mask & allowed_source_mask) == 0:
                        continue
                    pn = row["phrase_norm"]
                    m_type = "EXACT" if pn == prefix else "PREFIX"
                    existing = merged.get(pn)
                    if existing is None:
                        merged[pn] = {
                            "term": pn,
                            "display_term": row["display_phrase"],
                            "term_kind": "PHRASE",
                            "match_type": m_type,
                            "hit_count": int(row["hit_count"]),
                            "page_count": int(row["page_count"]),
                            "doc_ids": {row["document_id"]},
                            "source_mask": row_mask,
                        }
                    elif row["document_id"] not in existing["doc_ids"]:
                        existing["doc_ids"].add(row["document_id"])
                        existing["hit_count"] += int(row["hit_count"])
                        existing["page_count"] += int(row["page_count"])
                        existing["source_mask"] |= row_mask
        except Exception as e:
            logger.debug("suggest_phrases_failed", error=str(e))
            return ([], 0)

        ranked = sorted(
            merged.values(),
            key=lambda it: (
                -(1 if it["match_type"] == "EXACT" else 0),
                -len(it["doc_ids"]),
                -it["page_count"],
                -it["hit_count"],
                len(it["term"]),
                it["term"],
            ),
        )
        total = len(ranked)
        sliced = ranked if (limit is None or limit <= 0) else ranked[: int(limit)]
        items = []
        for entry in sliced:
            mask = entry["source_mask"]
            sources: List[str] = []
            if mask & 1:
                sources.append("NATIVE")
            if mask & 2:
                sources.append("OCR")
            items.append({
                "term": entry["term"],
                "display_term": entry["display_term"],
                "term_kind": "PHRASE",
                "match_type": entry["match_type"],
                "hit_count": entry["hit_count"],
                "page_count": entry["page_count"],
                "doc_count": len(entry["doc_ids"]),
                "source_types": sources or ["NATIVE"],
            })
        return (items, total)

    def get_vault_candidate_pages(
        self,
        document_ids: List[UUID],
        lookup_tokens: Set[str],
        skeleton_tokens: Optional[Set[str]] = None,
        match_any: bool = True,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """
        Single-round-trip candidate page pruning across multiple vault documents.
        Uses persistent search_term_pages and search_terms.term_skeleton so zero-match
        documents are skipped without opening per-doc SQLite connections or hydrating regions.
        Returns None if any document lacks a persisted lexicon (safe fallback).
        """
        if not document_ids or not lookup_tokens:
            return None

        norm_tokens = list({t.upper().strip() for t in lookup_tokens if t and t.strip()})
        if not norm_tokens:
            return None

        doc_strs = [str(d) for d in document_ids]
        doc_placeholders = ",".join("?" for _ in doc_strs)
        tok_placeholders = ",".join("?" for _ in norm_tokens)

        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                # Fast O(docs) check using EXISTS / NOT EXISTS instead of a Cartesian LEFT JOIN
                cur.execute(
                    f"""
                    SELECT d.id
                    FROM documents d
                    WHERE d.id IN ({doc_placeholders})
                      AND EXISTS (
                          SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1
                      )
                    LIMIT 1
                    """,
                    (*doc_strs,),
                )
                if cur.fetchone():
                    return None

                result: Dict[UUID, Set[int]] = {}

                if match_any:
                    cur.execute(
                        f"""
                        SELECT document_id, page_number
                        FROM search_term_pages
                        WHERE document_id IN ({doc_placeholders})
                          AND term_norm IN ({tok_placeholders})
                        """,
                        (*doc_strs, *norm_tokens),
                    )
                    for row in cur.fetchall():
                        d_uuid = UUID(str(row["document_id"]))
                        result.setdefault(d_uuid, set()).add(int(row["page_number"]))

                    if skeleton_tokens:
                        skels = [s for s in skeleton_tokens if s and len(s) >= 2]
                        if skels:
                            sk_clauses = ["st.term_skeleton COLLATE BINARY = ?"] * len(skels)
                            sk_params: List[Any] = list(skels)
                            for s in skels:
                                if len(s) >= 3:
                                    esc = s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                                    sk_clauses.append("st.term_skeleton LIKE ? ESCAPE '\\'")
                                    sk_params.append(f"%{esc}%")
                            cur.execute(
                                f"""
                                SELECT stp.document_id, stp.page_number
                                FROM search_terms st
                                CROSS JOIN search_term_pages stp
                                  ON stp.document_id = st.document_id AND stp.term_norm = st.term_norm
                                WHERE st.document_id IN ({doc_placeholders})
                                  AND ({' OR '.join(sk_clauses)})
                                """,
                                (*doc_strs, *sk_params),
                            )
                            for row in cur.fetchall():
                                d_uuid = UUID(str(row["document_id"]))
                                result.setdefault(d_uuid, set()).add(int(row["page_number"]))
                else:
                    cur.execute(
                        f"""
                        SELECT document_id, page_number
                        FROM search_term_pages
                        WHERE document_id IN ({doc_placeholders})
                          AND term_norm IN ({tok_placeholders})
                        GROUP BY document_id, page_number
                        HAVING COUNT(DISTINCT term_norm) >= ?
                        """,
                        (*doc_strs, *norm_tokens, len(norm_tokens)),
                    )
                    for row in cur.fetchall():
                        d_uuid = UUID(str(row["document_id"]))
                        result.setdefault(d_uuid, set()).add(int(row["page_number"]))

                return result
        except Exception as e:
            logger.debug("vault_candidate_pages_fallback", error=str(e))
            return None

    def get_regions_for_pages(
        self,
        doc_id: UUID,
        page_numbers: Set[int],
    ) -> Dict[int, List[PageTextRegion]]:
        """
        Selectively hydrates text_regions ONLY for surviving candidate pages.
        Avoids pulling an entire multi-thousand-page PDF into API worker RAM.
        """
        if not page_numbers:
            return {}
        cached_pages = self.regions_by_page_cache.get(doc_id)
        if cached_pages is not None and len(cached_pages) > 0:
            return {p: cached_pages[p] for p in page_numbers if p in cached_pages}

        result: Dict[int, List[PageTextRegion]] = {}
        sorted_pages = sorted(int(p) for p in page_numbers if int(p) >= 1)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                for i in range(0, len(sorted_pages), 400):
                    chunk = sorted_pages[i : i + 400]
                    ph = ",".join("?" for _ in chunk)
                    cur.execute(
                        f"""
                        SELECT tr.id, tr.page_id, tr.source_type, tr.raw_text, tr.normalized_text,
                               tr.bbox_x, tr.bbox_y, tr.bbox_width, tr.bbox_height,
                               tr.confidence, tr.reading_order, tr.region_kind,
                               p.page_number AS page_number
                        FROM text_regions tr
                        JOIN pages p ON p.id = tr.page_id
                        WHERE tr.document_id = ? AND p.page_number IN ({ph})
                        ORDER BY p.page_number ASC, tr.reading_order ASC
                        """,
                        (str(doc_id), *chunk),
                    )
                    for row in cur.fetchall():
                        p_num = int(row["page_number"])
                        result.setdefault(p_num, []).append(
                            PageTextRegion(
                                id=UUID(row["id"]),
                                document_id=doc_id,
                                page_id=UUID(row["page_id"]),
                                source_type=row["source_type"],
                                raw_text=row["raw_text"],
                                normalized_text=row["normalized_text"],
                                bbox=BoundingBox(
                                    x=float(row["bbox_x"]),
                                    y=float(row["bbox_y"]),
                                    width=float(row["bbox_width"]),
                                    height=float(row["bbox_height"]),
                                ),
                                confidence=float(row["confidence"]),
                                reading_order=int(row["reading_order"]),
                                region_kind=row["region_kind"],
                            )
                        )
        except Exception as e:
            logger.error("get_regions_for_pages_failed", document_id=str(doc_id), error=str(e))
        return result

    def has_complete_lexicon(self, document_ids: List[UUID]) -> bool:
        """True iff every document with indexed regions has persisted search_terms."""
        if not document_ids:
            return True
        doc_strs = [str(d) for d in document_ids]
        ph = ",".join("?" for _ in doc_strs)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT d.id
                    FROM documents d
                    WHERE d.id IN ({ph})
                      AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                      AND NOT EXISTS (SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1)
                    LIMIT 1
                    """,
                    (*doc_strs,),
                )
                return cur.fetchone() is None
        except Exception:
            return False

    def get_fuzzy_candidate_pages(
        self,
        document_ids: List[UUID],
        compact_queries: Set[str],
        max_dist: int = 2,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """In-memory RapidFuzz OSA candidate page lookup over search_terms -> search_term_pages."""
        if not document_ids or not compact_queries:
            return None
        queries = sorted(q for q in compact_queries if q and len(q) >= 3)
        if not queries:
            return None
        doc_strs = [str(d) for d in document_ids]
        doc_ph = ",".join("?" for _ in doc_strs)
        result: Dict[UUID, Set[int]] = {}
        try:
            from pdfpack_common.fuzzy import damerau_levenshtein_distance

            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT document_id, term_norm, term_compact
                    FROM search_terms
                    WHERE document_id IN ({doc_ph})
                    """,
                    (*doc_strs,),
                )
                matched_by_doc: Dict[str, List[str]] = {}
                for row in cur.fetchall():
                    t_norm = row["term_norm"] or ""
                    tc = row["term_compact"] or ""
                    candidates_for_row: List[str] = [tc] if tc else []
                    if any(ch in t_norm for ch in ("/", "=", "-", "_", ".")):
                        for sub in re.split(r"[^A-Z0-9]+", t_norm.upper()):
                            if len(sub) >= 3:
                                candidates_for_row.append(sub)
                    matched = False
                    for q in queries:
                        q_len = len(q)
                        for cand in candidates_for_row:
                            if abs(len(cand) - q_len) <= max_dist and damerau_levenshtein_distance(q, cand, max_dist=max_dist) <= max_dist:
                                matched_by_doc.setdefault(row["document_id"], []).append(t_norm)
                                matched = True
                                break
                        if matched:
                            break

                for d_str, t_norms in matched_by_doc.items():
                    d_uuid = UUID(str(d_str))
                    unique_norms = list(dict.fromkeys(t_norms))
                    for i in range(0, len(unique_norms), 400):
                        chunk = unique_norms[i : i + 400]
                        t_ph = ",".join("?" for _ in chunk)
                        cur.execute(
                            f"""
                            SELECT DISTINCT page_number
                            FROM search_term_pages
                            WHERE document_id = ? AND term_norm IN ({t_ph})
                            """,
                            (d_str, *chunk),
                        )
                        for p_row in cur.fetchall():
                            result.setdefault(d_uuid, set()).add(int(p_row["page_number"]))

                if not result:
                    cur.execute(
                        f"""
                        SELECT d.id
                        FROM documents d
                        WHERE d.id IN ({doc_ph})
                          AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                          AND NOT EXISTS (SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1)
                        LIMIT 1
                        """,
                        (*doc_strs,),
                    )
                    if cur.fetchone() is not None:
                        return None
            return result
        except Exception as e:
            logger.debug("fuzzy_candidate_pages_fallback", error=str(e))
            return None

    def get_symspell_candidate_pages(
        self,
        document_ids: List[UUID],
        delete_keys: Set[str],
    ) -> Optional[Dict[UUID, Set[int]]]:
        """O(k) SymSpell candidate page lookup via search_term_deletes -> search_term_pages."""
        if not document_ids or not delete_keys:
            return None
        doc_strs = [str(d) for d in document_ids]
        keys = sorted(k for k in delete_keys if k and len(k) >= 2)
        if not keys:
            return None
        result: Dict[UUID, Set[int]] = {}
        doc_ph = ",".join("?" for _ in doc_strs)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                for i in range(0, len(keys), 350):
                    chunk = keys[i : i + 350]
                    dk_ph = ",".join("?" for _ in chunk)
                    cur.execute(
                        f"""
                        SELECT DISTINCT stp.document_id, stp.page_number
                        FROM search_term_deletes std
                        CROSS JOIN search_term_pages stp
                          ON stp.document_id = std.document_id AND stp.term_norm = std.term_norm
                        WHERE std.document_id IN ({doc_ph})
                          AND std.delete_key COLLATE BINARY IN ({dk_ph})
                        """,
                        (*doc_strs, *chunk),
                    )
                    for row in cur.fetchall():
                        result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
                if not result:
                    cur.execute(
                        f"""
                        SELECT d.id
                        FROM documents d
                        WHERE d.id IN ({doc_ph})
                          AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                          AND NOT EXISTS (SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1)
                        LIMIT 1
                        """,
                        (*doc_strs,),
                    )
                    if cur.fetchone() is not None:
                        return None
            return result
        except Exception as e:
            logger.debug("symspell_candidate_pages_fallback", error=str(e))
            return None

    def get_bigram_candidate_pages(
        self,
        document_ids: List[UUID],
        bigrams: List[str],
    ) -> Optional[Dict[UUID, Set[int]]]:
        """Intersects page postings across adjacent phrase bigrams."""
        if not document_ids or not bigrams:
            return None
        if not self.has_complete_lexicon(document_ids):
            return None
        doc_strs = [str(d) for d in document_ids]
        doc_ph = ",".join("?" for _ in doc_strs)
        bg_norm = list(dict.fromkeys(b.upper().strip() for b in bigrams if b and b.strip()))
        if not bg_norm:
            return None
        bg_ph = ",".join("?" for _ in bg_norm)
        result: Dict[UUID, Set[int]] = {}
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT document_id, page_number
                    FROM search_bigram_pages
                    WHERE document_id IN ({doc_ph})
                      AND phrase_norm IN ({bg_ph})
                    GROUP BY document_id, page_number
                    HAVING COUNT(DISTINCT phrase_norm) >= ?
                    """,
                    (*doc_strs, *bg_norm, len(bg_norm)),
                )
                for row in cur.fetchall():
                    result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
            return result
        except Exception as e:
            logger.debug("bigram_candidate_pages_fallback", error=str(e))
            return None

    def get_spec_candidate_pages(
        self,
        document_ids: List[UUID],
        dimension: str,
        min_value: Optional[float],
        max_value: Optional[float],
        inclusive_min: bool = True,
        inclusive_max: bool = True,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """B-tree range scan over search_specs returning matching pages per document."""
        if not document_ids:
            return None
        doc_strs = [str(d) for d in document_ids]
        doc_ph = ",".join("?" for _ in doc_strs)
        clauses = [f"document_id IN ({doc_ph})", "dimension = ?"]
        params: List[Any] = [*doc_strs, dimension]
        if min_value is not None:
            clauses.append(f"canonical_value {'>=' if inclusive_min else '>'} ?")
            params.append(float(min_value))
        if max_value is not None:
            clauses.append(f"canonical_value {'<=' if inclusive_max else '<'} ?")
            params.append(float(max_value))
        result: Dict[UUID, Set[int]] = {}
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"SELECT DISTINCT document_id, page_number FROM search_specs WHERE {' AND '.join(clauses)}",
                    tuple(params),
                )
                for row in cur.fetchall():
                    result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
            return result
        except Exception as e:
            logger.debug("spec_candidate_pages_fallback", error=str(e))
            return None

    def get_skeleton_candidate_pages(
        self,
        document_ids: List[UUID],
        skeleton_tokens: Set[str],
    ) -> Optional[Dict[UUID, Set[int]]]:
        """O(log V) OCR visual confusion candidate lookup via term_skeleton index."""
        if not document_ids or not skeleton_tokens:
            return None
        doc_strs = [str(d) for d in document_ids]
        skels = sorted(s for s in skeleton_tokens if s and len(s) >= 2)
        if not skels:
            return None
        doc_ph = ",".join("?" for _ in doc_strs)
        sk_clauses = ["st.term_skeleton COLLATE BINARY = ?"] * len(skels)
        sk_params: List[Any] = list(skels)
        for s in skels:
            if len(s) >= 3:
                esc = s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                sk_clauses.append("st.term_skeleton LIKE ? ESCAPE '\\'")
                sk_params.append(f"%{esc}%")
        result: Dict[UUID, Set[int]] = {}
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT DISTINCT stp.document_id, stp.page_number
                    FROM search_terms st
                    CROSS JOIN search_term_pages stp
                      ON stp.document_id = st.document_id AND stp.term_norm = st.term_norm
                    WHERE st.document_id IN ({doc_ph})
                      AND ({' OR '.join(sk_clauses)})
                    """,
                    (*doc_strs, *sk_params),
                )
                for row in cur.fetchall():
                    result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
                if not result:
                    # Only verify lexicon completeness on zero-match (avoids extra scan on hits)
                    cur.execute(
                        f"""
                        SELECT d.id
                        FROM documents d
                        WHERE d.id IN ({doc_ph})
                          AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                          AND NOT EXISTS (SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1)
                        LIMIT 1
                        """,
                        (*doc_strs,),
                    )
                    if cur.fetchone() is not None:
                        return None
            return result
        except Exception as e:
            logger.debug("skeleton_candidate_pages_fallback", error=str(e))
            return None

    def has_complete_fts_index(self, document_ids: List[UUID]) -> bool:
        """True iff every document with text_regions also has rows in text_regions_fts."""
        if not document_ids:
            return True
        doc_strs = [str(d) for d in document_ids]
        ph = ",".join("?" for _ in doc_strs)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT d.id
                    FROM documents d
                    WHERE d.id IN ({ph})
                      AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                      AND NOT EXISTS (SELECT 1 FROM text_regions_fts f WHERE f.document_id = d.id LIMIT 1)
                    LIMIT 1
                    """,
                    (*doc_strs,),
                )
                return cur.fetchone() is None
        except Exception:
            return False

    def get_regex_term_candidate_pages(
        self,
        document_ids: List[UUID],
        patterns: List[re.Pattern[str]],
    ) -> Optional[Dict[UUID, Set[int]]]:
        """
        Matches pre-compiled regexes (e.g. wildcard, confusion wildcard, or confusion boundary
        for compound tags like NAO331/U16/001) against persisted search_terms, returning exact
        candidate page numbers without hydrating text_regions.
        Returns None if any document lacks a complete lexicon (safe FULL_SCAN fallback).
        """
        if not document_ids or not patterns:
            return None
        if not self.has_complete_lexicon(document_ids):
            return None
        doc_strs = [str(d) for d in document_ids]
        doc_ph = ",".join("?" for _ in doc_strs)
        result: Dict[UUID, Set[int]] = {}
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT document_id, term_norm
                    FROM search_terms
                    WHERE document_id IN ({doc_ph})
                    """,
                    (*doc_strs,),
                )
                matched_by_doc: Dict[str, Set[str]] = {}
                for row in cur.fetchall():
                    t_norm = row["term_norm"]
                    if not t_norm:
                        continue
                    t_folded = TagNormalizer.fold_punctuation(t_norm)
                    if any(pat.search(t_folded) for pat in patterns):
                        matched_by_doc.setdefault(str(row["document_id"]), set()).add(t_norm)

                for d_str, terms in matched_by_doc.items():
                    d_uuid = UUID(d_str)
                    term_list = list(terms)
                    for i in range(0, len(term_list), 400):
                        chunk = term_list[i : i + 400]
                        t_ph = ",".join("?" for _ in chunk)
                        cur.execute(
                            f"""
                            SELECT DISTINCT page_number
                            FROM search_term_pages
                            WHERE document_id = ? AND term_norm IN ({t_ph})
                            """,
                            (d_str, *chunk),
                        )
                        for row in cur.fetchall():
                            result.setdefault(d_uuid, set()).add(int(row["page_number"]))
            return result
        except Exception as e:
            logger.debug("regex_term_candidate_pages_fallback", error=str(e))
            return None

    def search_fts_literal_pages(
        self,
        document_ids: List[UUID],
        literals: List[str],
        match_any: bool = False,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """Uses SQLite FTS5 trigram index to prune wildcard/regex/symbol queries across docs."""
        clean_lits = [lit.strip() for lit in literals if lit and len(lit.strip()) >= 3]
        if not document_ids or not clean_lits:
            return None
        doc_strs = [str(d) for d in document_ids]
        doc_ph = ",".join("?" for _ in doc_strs)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                # Fail-safe: never trust FTS5 as proof of zero hits if any indexed doc lacks FTS rows
                cur.execute(
                    f"""
                    SELECT d.id
                    FROM documents d
                    WHERE d.id IN ({doc_ph})
                      AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                      AND NOT EXISTS (SELECT 1 FROM text_regions_fts f WHERE f.document_id = d.id LIMIT 1)
                    LIMIT 1
                    """,
                    (*doc_strs,),
                )
                if cur.fetchone() is not None:
                    return None

                per_doc_sets: Optional[Dict[UUID, Set[int]]] = None if not match_any else {}
                for lit in clean_lits:
                    safe = lit.replace('"', '""')
                    cur.execute(
                        f"""
                        SELECT DISTINCT document_id, page_number
                        FROM text_regions_fts
                        WHERE document_id IN ({doc_ph})
                          AND (normalized_text MATCH ? OR raw_text MATCH ?)
                        """,
                        (*doc_strs, f'"{safe}"', f'"{safe}"'),
                    )
                    lit_map: Dict[UUID, Set[int]] = {}
                    for row in cur.fetchall():
                        lit_map.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
                    if match_any:
                        assert per_doc_sets is not None
                        for d_u, p_set in lit_map.items():
                            per_doc_sets.setdefault(d_u, set()).update(p_set)
                    else:
                        if per_doc_sets is None:
                            per_doc_sets = lit_map
                        else:
                            for d_u in list(per_doc_sets.keys()):
                                if d_u not in lit_map:
                                    del per_doc_sets[d_u]
                                else:
                                    per_doc_sets[d_u].intersection_update(lit_map[d_u])
                                    if not per_doc_sets[d_u]:
                                        del per_doc_sets[d_u]
                            if not per_doc_sets:
                                break
                return per_doc_sets or {}
        except Exception as e:
            logger.debug("fts_literal_pages_fallback", error=str(e))
            return None

    def get_posting_df_and_stats(
        self,
        doc_id: UUID,
        terms: Set[str],
        page_numbers: Optional[Set[int]] = None,
    ) -> Dict[str, Any]:
        """Fetches document-level BM25 stats, per-page token counts (scoped when provided), and term DFs."""
        doc_str = str(doc_id)
        out: Dict[str, Any] = {
            "total_pages": max(1, len(self.pages.get(doc_id, []))),
            "avg_page_tokens": 50.0,
            "page_tokens": {},
            "doc_freqs": {},
            "page_term_tf": {},
        }
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    "SELECT total_pages, avg_page_tokens FROM doc_search_stats WHERE document_id = ?",
                    (doc_str,),
                )
                s_row = cur.fetchone()
                if s_row and int(s_row["total_pages"] or 0) > 0:
                    out["total_pages"] = int(s_row["total_pages"])
                    out["avg_page_tokens"] = max(1.0, float(s_row["avg_page_tokens"] or 50.0))

                if page_numbers:
                    pg_list = sorted(int(p) for p in page_numbers if int(p) >= 1)
                    for i in range(0, len(pg_list), 400):
                        chunk = pg_list[i : i + 400]
                        ph = ",".join("?" for _ in chunk)
                        cur.execute(
                            f"SELECT page_number, token_count FROM pages WHERE document_id = ? AND page_number IN ({ph}) AND token_count > 0",
                            (doc_str, *chunk),
                        )
                        for row in cur.fetchall():
                            out["page_tokens"][int(row["page_number"])] = int(row["token_count"])
                else:
                    cur.execute(
                        "SELECT page_number, token_count FROM pages WHERE document_id = ? AND token_count > 0",
                        (doc_str,),
                    )
                    for row in cur.fetchall():
                        out["page_tokens"][int(row["page_number"])] = int(row["token_count"])

                norm_terms = sorted({t.upper().strip() for t in terms if t and t.strip()})
                for i in range(0, len(norm_terms), 400):
                    term_chunk = norm_terms[i : i + 400]
                    ph = ",".join("?" for _ in term_chunk)
                    cur.execute(
                        f"SELECT term_norm, page_count FROM search_terms WHERE document_id = ? AND term_norm IN ({ph})",
                        (doc_str, *term_chunk),
                    )
                    for row in cur.fetchall():
                        out["doc_freqs"][row["term_norm"]] = int(row["page_count"])
                    cur.execute(
                        f"SELECT term_norm, page_number, hit_count FROM search_term_pages WHERE document_id = ? AND term_norm IN ({ph})",
                        (doc_str, *term_chunk),
                    )
                    for row in cur.fetchall():
                        out["page_term_tf"][(row["term_norm"], int(row["page_number"]))] = int(row["hit_count"])
        except Exception as e:
            logger.debug("posting_df_stats_fallback", error=str(e))
        return out

    def get_regions(self, doc_id: UUID) -> List[PageTextRegion]:
        cached = self.regions.get(doc_id)
        if cached:
            self.regions.move_to_end(doc_id)
            return cached

        # Re-hydrate regions on-demand from SQLite
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(
                    """
                    SELECT id, page_id, source_type, raw_text, normalized_text,
                           bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind
                    FROM text_regions WHERE document_id = ?
                    """,
                    (str(doc_id),),
                )
                regions: List[PageTextRegion] = []
                for row in cursor.fetchall():
                    row_keys = row.keys()
                    regions.append(
                        PageTextRegion(
                            id=UUID(row["id"]),
                            document_id=doc_id,
                            page_id=UUID(row["page_id"]),
                            source_type=row["source_type"],
                            raw_text=row["raw_text"],
                            normalized_text=row["normalized_text"],
                            bbox=BoundingBox(
                                x=row["bbox_x"],
                                y=row["bbox_y"],
                                width=row["bbox_width"],
                                height=row["bbox_height"],
                            ),
                            confidence=row["confidence"],
                            reading_order=row["reading_order"],
                            region_kind=row["region_kind"] if "region_kind" in row_keys else None,
                        )
                    )
                self.regions[doc_id] = regions
                self.regions.move_to_end(doc_id)

                # Populate fast access caches
                pages_meta = {p["id"]: p.get("page_number", 1) for p in self.pages.get(doc_id, [])}
                p_cache: Dict[int, List[PageTextRegion]] = {}
                w_index: Dict[str, Set[int]] = {}
                for r in regions:
                    p_num = pages_meta.get(r.page_id, 1)
                    p_cache.setdefault(p_num, []).append(r)
                    if r.normalized_text:
                        w_index.setdefault(r.normalized_text, set()).add(p_num)
                        for sub in re.split(r"[\s\-_/.=]+", r.normalized_text):
                            if sub and len(sub) >= 2:
                                w_index.setdefault(sub, set()).add(p_num)
                    if r.raw_text:
                        raw_u = r.raw_text.upper().strip()
                        w_index.setdefault(raw_u, set()).add(p_num)

                self.regions_by_page_cache[doc_id] = p_cache
                self.doc_word_index[doc_id] = w_index
                self._evict_region_cache_if_needed()

                return regions
        except Exception as e:
            logger.error("get_regions_failed", document_id=str(doc_id), error=str(e))
            return []

    def get_regions_by_page(self, doc_id: UUID) -> Dict[int, List[PageTextRegion]]:
        """
        Returns regions grouped by page_number, utilizing in-memory cache when available.
        Ensures O(1) page access for sub-second search dispatch across 1,000+ page documents.
        """
        cached = self.regions_by_page_cache.get(doc_id)
        if cached is not None and len(cached) > 0:
            return cached

        # Warm cache by hydrating regions
        self.get_regions(doc_id)
        return self.regions_by_page_cache.get(doc_id, {})

    def search_fts_candidate_pages(
        self,
        doc_id: UUID,
        query_tokens: Set[str],
        match_any: bool = True,
    ) -> Optional[Set[int]]:
        """
        Uses native SQLite C trigram FTS5 index to find matching pages in sub-millisecond time.
        """
        if not query_tokens:
            return None

        matched_pages: Optional[Set[int]] = set() if match_any else None

        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                for tok in query_tokens:
                    clean_tok = tok.strip().strip('"').strip("'")
                    # SQLite FTS5 trigram tokenizer cannot match substrings shorter than 3 chars
                    if len(clean_tok) < 3:
                        continue
                    safe_tok = clean_tok.replace('"', '""')
                    cursor.execute(
                        """
                        SELECT DISTINCT page_number 
                        FROM text_regions_fts 
                        WHERE document_id = ? AND (normalized_text MATCH ? OR raw_text MATCH ?)
                        """,
                        (str(doc_id), f'"{safe_tok}"', f'"{safe_tok}"'),
                    )
                    pages_for_tok = {int(row["page_number"]) for row in cursor.fetchall()}
                    if match_any:
                        assert matched_pages is not None
                        matched_pages.update(pages_for_tok)
                    else:
                        if matched_pages is None:
                            matched_pages = set(pages_for_tok)
                        else:
                            matched_pages.intersection_update(pages_for_tok)
            return matched_pages
        except Exception as e:
            logger.debug("fts_candidate_search_fallback", error=str(e))
            return None

    def get_candidate_pages(
        self,
        doc_id: UUID,
        candidate_tokens: Set[str],
        match_any: bool = True,
    ) -> Optional[Set[int]]:
        """
        Returns the subset of page numbers containing any (or all) of the candidate tokens.
        Uses warm in-memory inverted index when available; otherwise queries persisted
        search_term_pages / FTS5 directly without hydrating the full document into RAM.
        """
        if not candidate_tokens:
            return None

        w_index = self.doc_word_index.get(doc_id)
        if not w_index:
            persisted_pages = self._search_term_pages_candidates(doc_id, candidate_tokens, match_any=match_any)
            if persisted_pages is not None and (persisted_pages or self.has_complete_lexicon([doc_id])):
                return persisted_pages
            return self.search_fts_candidate_pages(doc_id, candidate_tokens, match_any=match_any)

        matched_pages: Optional[Set[int]] = set() if match_any else None

        for tok in candidate_tokens:
            tok_norm = tok.upper().strip()
            pages_for_tok = w_index.get(tok_norm, set())

            if match_any:
                assert matched_pages is not None
                matched_pages.update(pages_for_tok)
            else:
                if matched_pages is None:
                    matched_pages = set(pages_for_tok)
                else:
                    matched_pages.intersection_update(pages_for_tok)

        return matched_pages

    def _search_term_pages_candidates(
        self,
        doc_id: UUID,
        candidate_tokens: Set[str],
        match_any: bool = True,
    ) -> Optional[Set[int]]:
        """Persistent cross-process candidate page lookup backed by search_term_pages."""
        if not candidate_tokens:
            return None
        norm_tokens = [t.upper().strip() for t in candidate_tokens if t and t.strip()]
        if not norm_tokens:
            return None
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                if match_any:
                    placeholders = ",".join("?" for _ in norm_tokens)
                    cur.execute(
                        f"SELECT DISTINCT page_number FROM search_term_pages WHERE document_id = ? AND term_norm IN ({placeholders})",
                        (str(doc_id), *norm_tokens),
                    )
                    return {int(row["page_number"]) for row in cur.fetchall()}

                matched_pages: Optional[Set[int]] = None
                for tok in norm_tokens:
                    cur.execute(
                        "SELECT DISTINCT page_number FROM search_term_pages WHERE document_id = ? AND term_norm = ?",
                        (str(doc_id), tok),
                    )
                    pages_for_tok = {int(row["page_number"]) for row in cur.fetchall()}
                    if matched_pages is None:
                        matched_pages = pages_for_tok
                    else:
                        matched_pages.intersection_update(pages_for_tok)
                    if not matched_pages:
                        break
                return matched_pages
        except Exception as e:
            logger.debug("search_term_pages_candidate_fallback", error=str(e))
            return None

    def save_export(self, export_data: dict) -> None:
        exp_id = export_data["export_id"]
        self.exports[exp_id] = export_data

        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO exports 
                    (export_id, document_id, file_path, status, output_pages, source_sha256, output_sha256, integrity_verified, download_url, filename, expires_at, organization_id, workstation_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(exp_id),
                        str(export_data["document_id"]),
                        str(export_data["file_path"]),
                        str(export_data["status"]),
                        export_data["output_pages"],
                        str(export_data["source_sha256"]),
                        str(export_data.get("output_sha256", "")),
                        1 if export_data.get("integrity_verified", True) else 0,
                        str(export_data["download_url"]),
                        str(export_data["filename"]),
                        export_data.get("expires_at"),
                        str(export_data.get("organization_id", "org_default")),
                        export_data.get("workstation_id"),
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.error("durable_save_export_failed", error=str(e))

    def get_export(self, export_id: UUID | str) -> Optional[dict]:
        try:
            uuid_key = UUID(str(export_id))
        except Exception:
            uuid_key = None
        rec = self.exports.get(export_id) or (self.exports.get(uuid_key) if uuid_key else None)
        if rec:
            return rec
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(
                    """
                    SELECT export_id, document_id, file_path, status, output_pages,
                           source_sha256, output_sha256, integrity_verified, download_url,
                           filename, expires_at, organization_id, workstation_id
                    FROM exports WHERE export_id = ?
                    """,
                    (str(export_id),),
                )
                row = cursor.fetchone()
                if row:
                    rec = {
                        "export_id": UUID(row["export_id"]),
                        "document_id": UUID(row["document_id"]),
                        "file_path": row["file_path"],
                        "status": row["status"],
                        "output_pages": row["output_pages"],
                        "source_sha256": row["source_sha256"],
                        "output_sha256": row["output_sha256"],
                        "integrity_verified": bool(row["integrity_verified"]),
                        "download_url": row["download_url"],
                        "filename": row["filename"],
                        "expires_at": row["expires_at"],
                        "organization_id": row["organization_id"],
                        "workstation_id": row["workstation_id"],
                    }
                    if uuid_key:
                        self.exports[uuid_key] = rec
                    return rec
        except Exception as e:
            logger.error("durable_get_export_failed", error=str(e))
        return None

    def mark_expired_exports(self, file_paths: List[str]) -> int:
        """Marks purged export rows as EXPIRED in SQLite and evicts them from cache."""
        if not file_paths:
            return 0
        updated = 0
        try:
            with self._get_connection() as conn:
                placeholders = ",".join("?" for _ in file_paths)
                cur = conn.cursor()
                cur.execute(
                    f"UPDATE exports SET status = 'EXPIRED' WHERE file_path IN ({placeholders}) AND status != 'EXPIRED'",
                    tuple(file_paths),
                )
                updated = cur.rowcount
                conn.commit()
            for _exp_id, rec in list(self.exports.items()):
                if rec.get("file_path") in file_paths:
                    rec["status"] = "EXPIRED"
        except Exception as e:
            logger.error("mark_expired_exports_failed", error=str(e))
        return updated

    def claim_indexing_lock(self, doc_id: UUID) -> bool:
        """Atomically transitions a document to VALIDATING only if not already actively indexing."""
        doc_str = str(doc_id)
        active = ("VALIDATING", "INVENTORYING", "EXTRACTING", "INDEXING")
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    UPDATE documents
                    SET status = ?
                    WHERE id = ? AND status NOT IN ({",".join("?" for _ in active)})
                    """,
                    (DocStatus.VALIDATING.value, doc_str, *active),
                )
                won = cur.rowcount == 1
                conn.commit()
                if won and doc_id in self.documents:
                    self.documents[doc_id]["status"] = DocStatus.VALIDATING
                return won
        except Exception as e:
            logger.error("claim_indexing_lock_failed", document_id=doc_str, error=str(e))
            return False

    def claim_idempotency_key(
        self,
        scope_key: str,
        request_hash: str,
        ttl_days: int = 14,
    ) -> Tuple[str, Optional[dict]]:
        """
        Atomically claims an idempotency key via PRIMARY KEY uniqueness.
        Returns one of:
          ('CLAIMED', None)
          ('MISMATCH', None)      -- same key reused with a different payload hash
          ('IN_PROGRESS', None)   -- concurrent duplicate currently running
          ('COMPLETED', {'status': int, 'body': dict})
        """
        from datetime import timedelta

        now = datetime.now(timezone.utc)
        exp = now + timedelta(days=ttl_days)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                # Clean expired entry for this exact key if past retention
                cur.execute(
                    "DELETE FROM idempotency_keys WHERE scope_key = ? AND expires_at < ?",
                    (scope_key, now.isoformat()),
                )
                cur.execute(
                    """
                    INSERT OR IGNORE INTO idempotency_keys
                    (scope_key, request_hash, status, created_at, expires_at)
                    VALUES (?, ?, 'IN_PROGRESS', ?, ?)
                    """,
                    (scope_key, request_hash, now.isoformat(), exp.isoformat()),
                )
                if cur.rowcount == 1:
                    conn.commit()
                    return ("CLAIMED", None)
                cur.execute(
                    "SELECT request_hash, status, response_status, response_body FROM idempotency_keys WHERE scope_key = ?",
                    (scope_key,),
                )
                row = cur.fetchone()
                conn.commit()
                if not row:
                    return ("IN_PROGRESS", None)
                if row["request_hash"] != request_hash:
                    return ("MISMATCH", None)
                if row["status"] == "COMPLETED" and row["response_body"] is not None:
                    return (
                        "COMPLETED",
                        {
                            "status": int(row["response_status"] or 200),
                            "body": json.loads(row["response_body"]),
                        },
                    )
                return ("IN_PROGRESS", None)
        except Exception as e:
            logger.error("claim_idempotency_key_failed", scope_key=scope_key, error=str(e))
            raise

    def complete_idempotency_key(self, scope_key: str, response_status: int, response_body: Any) -> None:
        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    UPDATE idempotency_keys
                    SET status = 'COMPLETED', response_status = ?, response_body = ?
                    WHERE scope_key = ?
                    """,
                    (response_status, json.dumps(response_body, default=str), scope_key),
                )
                conn.commit()
        except Exception as e:
            logger.error("complete_idempotency_key_failed", scope_key=scope_key, error=str(e))

    def release_idempotency_key(self, scope_key: str) -> None:
        """Releases an IN_PROGRESS claim if handler failed before completing."""
        try:
            with self._get_connection() as conn:
                conn.execute(
                    "DELETE FROM idempotency_keys WHERE scope_key = ? AND status = 'IN_PROGRESS'",
                    (scope_key,),
                )
                conn.commit()
        except Exception as e:
            logger.debug("release_idempotency_key_failed", scope_key=scope_key, error=str(e))

    def record_audit_log(
        self,
        actor_id: str,
        role: str,
        organization_id: str,
        action: str,
        resource_type: str,
        resource_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
        metadata: Optional[dict] = None,
    ) -> None:
        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO audit_logs
                    (id, actor_id, role, organization_id, workstation_id, action, resource_type, resource_id, metadata, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid4()),
                        actor_id,
                        role,
                        organization_id,
                        workstation_id,
                        action,
                        resource_type,
                        resource_id,
                        json.dumps(metadata or {}, default=str),
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.error("record_audit_log_failed", action=action, error=str(e))

    def record_hit_verification(
        self,
        document_id: UUID,
        page_number: int,
        hit_text: str,
        decision: str,
        reviewer: str,
        notes: Optional[str] = None,
    ) -> UUID:
        verif_id = uuid4()
        verif_entry = {
            "id": verif_id,
            "document_id": document_id,
            "page_number": page_number,
            "hit_text": hit_text,
            "decision": decision,
            "reviewer": reviewer,
            "notes": notes,
        }
        self.verifications.setdefault(document_id, []).append(verif_entry)

        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO hit_verifications (id, document_id, page_number, hit_text, decision, reviewer, notes)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(verif_id), str(document_id), page_number, hit_text, decision, reviewer, notes),
                )
                conn.commit()
        except Exception as e:
            logger.error("record_hit_verification_failed", error=str(e))

        return verif_id

    def offload_document(self, doc_id: UUID, purge_vault: bool = False) -> dict:
        """
        Offloads a document from active memory and worker cache.
        If purge_vault is True, also unlinks the master PDF and purges database records.
        If purge_vault is False, evicts in-memory cached regions, pages, and objects to reclaim RAM.
        """
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        doc_entry = self.documents.get(doc_uuid) or self.documents.get(str(doc_id))
        storage_path = doc_entry.get("storage_path") if doc_entry else None

        # 0. Immediately mark document as cancelled to abort all background/worker indexing pipelines
        self.cancel_document(doc_uuid)

        # 1. Evict from in-memory lookup cache to immediately reclaim RAM
        evicted_pages = len(self.pages.pop(doc_uuid, []))
        evicted_regions = len(self.regions.pop(doc_uuid, []))
        self.regions_by_page_cache.pop(doc_uuid, None)
        self.doc_word_index.pop(doc_uuid, None)
        self.verifications.pop(doc_uuid, None)

        purged_file = False
        deleted_records = 0

        if purge_vault:
            self.deleted_documents.add(doc_uuid)
            self.deleted_documents.add(str(doc_id))
            self._bound_tombstones()
            self.documents.pop(doc_uuid, None)
            self.documents.pop(str(doc_id), None)
            try:
                # Atomic CAS ref-count check + delete inside single BEGIN IMMEDIATE transaction
                should_unlink = False
                with self._cas_lock:
                    with self._get_connection() as conn:
                        conn.isolation_level = None
                        cursor = conn.cursor()
                        cursor.execute("BEGIN IMMEDIATE")
                        try:
                            cursor.execute("SELECT storage_path FROM documents WHERE id = ?", (str(doc_id),))
                            row = cursor.fetchone()
                            if row and row["storage_path"]:
                                storage_path = row["storage_path"]

                            cursor.execute("DELETE FROM text_regions WHERE document_id = ?", (str(doc_id),))
                            deleted_records += cursor.rowcount
                            try:
                                cursor.execute("DELETE FROM text_regions_fts WHERE document_id = ?", (str(doc_id),))
                            except Exception:
                                pass
                            try:
                                cursor.execute("DELETE FROM search_term_pages WHERE document_id = ?", (str(doc_id),))
                                cursor.execute("DELETE FROM search_terms WHERE document_id = ?", (str(doc_id),))
                                cursor.execute("DELETE FROM search_term_deletes WHERE document_id = ?", (str(doc_id),))
                                cursor.execute("DELETE FROM search_specs WHERE document_id = ?", (str(doc_id),))
                                cursor.execute("DELETE FROM doc_search_stats WHERE document_id = ?", (str(doc_id),))
                                cursor.execute("DELETE FROM search_bigram_pages WHERE document_id = ?", (str(doc_id),))
                                cursor.execute("DELETE FROM search_bigrams WHERE document_id = ?", (str(doc_id),))
                            except Exception:
                                pass
                            cursor.execute("DELETE FROM pages WHERE document_id = ?", (str(doc_id),))
                            deleted_records += cursor.rowcount
                            cursor.execute("DELETE FROM hit_verifications WHERE document_id = ?", (str(doc_id),))
                            deleted_records += cursor.rowcount
                            cursor.execute("DELETE FROM documents WHERE id = ?", (str(doc_id),))
                            deleted_records += cursor.rowcount

                            if storage_path:
                                cursor.execute(
                                    "SELECT COUNT(*) AS cnt FROM documents WHERE storage_path = ? AND id != ?",
                                    (storage_path, str(doc_id)),
                                )
                                cnt_row = cursor.fetchone()
                                other_refs = cnt_row["cnt"] if cnt_row else 0
                                should_unlink = other_refs == 0

                            cursor.execute("COMMIT")
                        except Exception:
                            cursor.execute("ROLLBACK")
                            raise

                    if should_unlink and storage_path:
                        p = Path(storage_path)
                        if p.exists() and p.is_file() and "tests/corpus" not in str(p):
                            p.unlink()
                            purged_file = True
            except Exception as e:
                logger.error("purge_vault_failed", document_id=str(doc_id), error=str(e))

        return {
            "document_id": str(doc_id),
            "status": "OFFLOADED",
            "evicted_pages": evicted_pages,
            "evicted_regions": evicted_regions,
            "purged_file": purged_file,
            "purge_vault": purge_vault,
            "deleted_records": deleted_records,
        }

    def wipe_scope_data(
        self,
        org_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
    ) -> dict:
        """
        Permanently erases all persisted records for the given (org_id, workstation_id) scope,
        including documents, pages, regions, FTS/lexicon indexes, hit verifications, jobs,
        exports, idempotency keys, and audit logs.
        Uses PRAGMA secure_delete=ON, WAL truncation, and VACUUM so deleted bytes are not
        left recoverable in SQLite pages or WAL frames.
        """
        doc_ids: List[str] = []
        candidate_storage_paths: Set[str] = set()
        export_ids: List[str] = []
        export_file_paths: Set[str] = set()
        unreferenced_storage_paths: List[str] = []
        remaining_documents = 0
        remaining_exports = 0

        # Build parameterized WHERE clauses matching list_documents isolation semantics
        scope_clauses: List[str] = []
        scope_params: List[Any] = []
        if org_id is not None:
            scope_clauses.append("organization_id = ?")
            scope_params.append(org_id)
        if workstation_id is not None:
            scope_clauses.append("workstation_id = ?")
            scope_params.append(workstation_id)
        scope_where = " AND ".join(scope_clauses) if scope_clauses else "1=1"

        with self._cas_lock:
            try:
                with self._get_connection() as conn:
                    conn.isolation_level = None
                    conn.execute("PRAGMA secure_delete = ON;")
                    cursor = conn.cursor()
                    cursor.execute("BEGIN IMMEDIATE")
                    try:
                        # 1. Collect all matching documents (authoritative from SQLite)
                        cursor.execute(
                            f"SELECT id, storage_path FROM documents WHERE {scope_where}",
                            tuple(scope_params),
                        )
                        for row in cursor.fetchall():
                            doc_ids.append(str(row["id"]))
                            if row["storage_path"]:
                                candidate_storage_paths.add(str(row["storage_path"]))

                        # 2. Collect all matching exports (by scope or linked document_id)
                        export_clauses = [f"({scope_where})"]
                        export_params = list(scope_params)
                        if doc_ids:
                            placeholders = ",".join("?" for _ in doc_ids)
                            export_clauses.append(f"document_id IN ({placeholders})")
                            export_params.extend(doc_ids)
                        cursor.execute(
                            f"SELECT export_id, file_path FROM exports WHERE {' OR '.join(export_clauses)}",
                            tuple(export_params),
                        )
                        for row in cursor.fetchall():
                            export_ids.append(str(row["export_id"]))
                            if row["file_path"]:
                                export_file_paths.add(str(row["file_path"]))

                        # 3. Delete all document-linked data across every table
                        if doc_ids:
                            for i in range(0, len(doc_ids), 500):
                                batch = doc_ids[i : i + 500]
                                ph = ",".join("?" for _ in batch)
                                t_params = tuple(batch)
                                for tbl in (
                                    "text_regions",
                                    "text_regions_fts",
                                    "search_term_pages",
                                    "search_terms",
                                    "search_term_deletes",
                                    "search_specs",
                                    "doc_search_stats",
                                    "search_bigram_pages",
                                    "search_bigrams",
                                    "pages",
                                    "hit_verifications",
                                    "jobs",
                                ):
                                    try:
                                        cursor.execute(f"DELETE FROM {tbl} WHERE document_id IN ({ph})", t_params)
                                    except Exception:
                                        pass
                                cursor.execute(f"DELETE FROM documents WHERE id IN ({ph})", t_params)

                        # 4. Delete matching exports
                        if export_ids:
                            for i in range(0, len(export_ids), 500):
                                batch = export_ids[i : i + 500]
                                ph = ",".join("?" for _ in batch)
                                cursor.execute(f"DELETE FROM exports WHERE export_id IN ({ph})", tuple(batch))

                        # 5. Purge idempotency keys for this scope (escape SQL LIKE wildcards _ and %)
                        if org_id is None and workstation_id is None:
                            cursor.execute("DELETE FROM idempotency_keys")
                        elif org_id is not None and workstation_id is not None:
                            pattern = f"{_escape_like_sql(org_id)}:{_escape_like_sql(workstation_id)}:%"
                            cursor.execute(
                                "DELETE FROM idempotency_keys WHERE scope_key LIKE ? ESCAPE '\\'",
                                (pattern,),
                            )
                        elif org_id is not None:
                            pattern = f"{_escape_like_sql(org_id)}:%"
                            cursor.execute(
                                "DELETE FROM idempotency_keys WHERE scope_key LIKE ? ESCAPE '\\'",
                                (pattern,),
                            )
                        else:
                            pattern = f"%:{_escape_like_sql(workstation_id)}:%"
                            cursor.execute(
                                "DELETE FROM idempotency_keys WHERE scope_key LIKE ? ESCAPE '\\'",
                                (pattern,),
                            )

                        # 6. Purge audit logs for this scope (zero evidence)
                        cursor.execute(
                            f"DELETE FROM audit_logs WHERE {scope_where}",
                            tuple(scope_params),
                        )

                        # 7. Check which storage paths are now completely unreferenced
                        for sp in candidate_storage_paths:
                            cursor.execute(
                                "SELECT COUNT(*) AS cnt FROM documents WHERE storage_path = ?",
                                (sp,),
                            )
                            cnt_row = cursor.fetchone()
                            if not cnt_row or cnt_row["cnt"] == 0:
                                unreferenced_storage_paths.append(sp)

                        # 8. Capture remaining global counts to know if orphaned artifacts can be swept
                        cursor.execute("SELECT COUNT(*) AS cnt FROM documents")
                        remaining_documents = int(cursor.fetchone()["cnt"])
                        cursor.execute("SELECT COUNT(*) AS cnt FROM exports")
                        remaining_exports = int(cursor.fetchone()["cnt"])

                        cursor.execute("COMMIT")
                    except Exception:
                        cursor.execute("ROLLBACK")
                        raise

                # 9. Physically reclaim & zero freed pages and truncate WAL (must run outside tx)
                with self._get_connection() as vac_conn:
                    vac_conn.isolation_level = None
                    vac_conn.execute("PRAGMA secure_delete = ON;")
                    try:
                        vac_conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
                    except Exception:
                        pass
                    try:
                        vac_conn.execute("VACUUM;")
                    except Exception:
                        pass
            except Exception as e:
                logger.error("wipe_scope_data_failed", error=str(e))
                raise

            # 10. Evict wiped records from all in-memory caches and cancel racing workers
            wiped_doc_set: Set[Any] = set()
            for did in doc_ids:
                wiped_doc_set.add(did)
                try:
                    u = UUID(did)
                    wiped_doc_set.add(u)
                    self.cancelled_documents.add(u)
                    self.deleted_documents.add(u)
                    self.deleted_documents.add(did)
                    self.pages.pop(u, None)
                    self.regions.pop(u, None)
                    self.regions_by_page_cache.pop(u, None)
                    self.doc_word_index.pop(u, None)
                    self.verifications.pop(u, None)
                except ValueError:
                    pass
                self.documents.pop(did, None)
                try:
                    self.documents.pop(UUID(did), None)
                except ValueError:
                    pass

            # Also evict any stale cached-only docs matching scope
            for k, doc in list(self.documents.items()):
                match_org = org_id is None or doc.get("organization_id") == org_id
                match_ws = workstation_id is None or doc.get("workstation_id") == workstation_id
                if match_org and match_ws:
                    self.documents.pop(k, None)
                    try:
                        u = UUID(str(k))
                        self.pages.pop(u, None)
                        self.regions.pop(u, None)
                        self.regions_by_page_cache.pop(u, None)
                        self.doc_word_index.pop(u, None)
                        self.verifications.pop(u, None)
                    except ValueError:
                        pass

            for eid in export_ids:
                self.exports.pop(eid, None)
                try:
                    self.exports.pop(UUID(eid), None)
                except ValueError:
                    pass
            for k, exp in list(self.exports.items()):
                match_org = org_id is None or exp.get("organization_id") == org_id
                match_ws = workstation_id is None or exp.get("workstation_id") == workstation_id
                if match_org and match_ws:
                    self.exports.pop(k, None)

            self._bound_tombstones()

        return {
            "doc_ids": doc_ids,
            "unreferenced_storage_paths": unreferenced_storage_paths,
            "export_file_paths": list(export_file_paths),
            "purged_documents": len(doc_ids),
            "purged_exports": len(export_ids),
            "remaining_documents": remaining_documents,
            "remaining_exports": remaining_exports,
        }


repo = DurableRepository()
