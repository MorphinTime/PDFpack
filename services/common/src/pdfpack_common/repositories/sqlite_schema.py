from __future__ import annotations

from pdfpack_common.repositories.sqlite_common import *  # noqa: F401,F403


class SqliteSchemaMixin:
    def _invalidate_page_regions_lru(self, doc_id: Optional[UUID] = None) -> None:
        """Invalidates per-page LRU entries for a document (or all documents if None)."""
        lock = getattr(self, "_page_regions_lru_lock", None)
        lru = getattr(self, "_page_regions_lru", None)
        if lock is None or lru is None:
            return
        with lock:
            if doc_id is None:
                lru.clear()
            else:
                for k in [k for k in lru.keys() if k[0] == doc_id]:
                    lru.pop(k, None)

    def _evict_region_cache_if_needed(self) -> None:
        while len(self.regions) > MAX_CACHED_DOCS:
            oldest_id, _ = self.regions.popitem(last=False)
            self.regions_by_page_cache.pop(oldest_id, None)
            self.doc_word_index.pop(oldest_id, None)
            self._invalidate_page_regions_lru(oldest_id)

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
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_audit_action_created ON audit_logs(action, created_at DESC);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_audit_actor_created ON audit_logs(actor_id, created_at DESC);")

                # Auth, 2-role RBAC, workspaces, and app settings (strictly additive)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
                    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'disabled')),
                    workspace_id TEXT UNIQUE,
                    pin_hash TEXT,
                    failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
                    locked_until TEXT,
                    admin_locked INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    approved_at TEXT,
                    approved_by TEXT,
                    last_login_at TEXT
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at DESC);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);")
                # Safe migration: drop retired notified_at column from existing databases.
                # Ignore OperationalError when another worker process drops the column concurrently.
                cursor.execute("PRAGMA table_info(users);")
                user_cols = {col["name"] if isinstance(col, sqlite3.Row) else col[1] for col in cursor.fetchall()}
                if "notified_at" in user_cols:
                    try:
                        cursor.execute("ALTER TABLE users DROP COLUMN notified_at;")
                    except sqlite3.OperationalError as exc:
                        if "no such column" not in str(exc).lower():
                            raise
                if "admin_locked" not in user_cols:
                    try:
                        cursor.execute("ALTER TABLE users ADD COLUMN admin_locked INTEGER NOT NULL DEFAULT 0;")
                    except sqlite3.OperationalError as exc:
                        if "duplicate column name" not in str(exc).lower():
                            raise
                # Safe migration: collapse legacy 'disabled' rows into 'rejected' (3 visible states: Waiting/Approved/Rejected).
                # The CHECK constraint still allows 'disabled' so rolling upgrades remain non-breaking for old readers/writers.
                cursor.execute(
                    "UPDATE users SET status = 'rejected', updated_at = ? WHERE status = 'disabled'",
                    (datetime.now(timezone.utc).isoformat(),),
                )
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS workspaces (
                    id TEXT PRIMARY KEY,
                    owner_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """)
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS pin_reset_tokens (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    token_hash TEXT NOT NULL UNIQUE,
                    source TEXT NOT NULL CHECK (source IN ('user_request', 'admin_issue')),
                    status TEXT NOT NULL CHECK (status IN ('pending_issue', 'issued', 'used', 'revoked', 'expired')),
                    requested_at TEXT NOT NULL,
                    issued_by TEXT,
                    issued_at TEXT,
                    expires_at TEXT,
                    used_at TEXT,
                    failed_attempts INTEGER NOT NULL DEFAULT 0,
                    request_ip TEXT
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_pin_reset_user_status ON pin_reset_tokens(user_id, status);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_pin_reset_expires ON pin_reset_tokens(expires_at);")
                # Remove retired legacy credential table without affecting users, PINs, or workspaces.
                legacy_cred_indexes = cursor.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_web%_user';"
                ).fetchall()
                for idx_row in legacy_cred_indexes:
                    idx_name = idx_row["name"] if isinstance(idx_row, sqlite3.Row) else idx_row[0]
                    cursor.execute(f'DROP INDEX IF EXISTS "{idx_name}";')
                legacy_cred_tables = cursor.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'web%_credentials';"
                ).fetchall()
                for tbl_row in legacy_cred_tables:
                    tbl_name = tbl_row["name"] if isinstance(tbl_row, sqlite3.Row) else tbl_row[0]
                    cursor.execute(f'DROP TABLE IF EXISTS "{tbl_name}";')
                cursor.execute("""
                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_by TEXT,
                    updated_at TEXT NOT NULL
                );
                """)
                cursor.execute(
                    """
                    INSERT OR IGNORE INTO app_settings (key, value, updated_by, updated_at)
                    VALUES ('require_approval', 'true', 'system', ?)
                    """,
                    (datetime.now(timezone.utc).isoformat(),),
                )
                # Remove retired external notification number setting without affecting other app settings.
                cursor.execute("DELETE FROM app_settings WHERE key LIKE 'admin_%_number'")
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
            if hasattr(self, "backfill_missing_sha256"):
                self.backfill_missing_sha256()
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
                        "created_at": row["created_at"] if "created_at" in row_keys else None,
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

