"""
PDFpack Storage Repository Layer with Persistent Storage & Fast In-Memory Caching.
Persists document records, page metadata, indexed text regions, and export manifests
to durable database storage on the vault volume, surviving container reboots.
Shared across API and Worker fleet for unified persistence.
"""

from __future__ import annotations

import gc
import json
import os
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Any, Set
from uuid import UUID, uuid4
import structlog

from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageTextRegion,
    PageInventoryRecord,
    BoundingBox,
    ExportResponse,
)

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
        self.documents: Dict[UUID, dict] = {}
        self.pages: Dict[UUID, List[dict]] = {}
        self.regions: Dict[UUID, List[PageTextRegion]] = {}
        self.doc_word_index: Dict[UUID, Dict[str, Set[int]]] = {}
        self.regions_by_page_cache: Dict[UUID, Dict[int, List[PageTextRegion]]] = {}
        self.exports: Dict[UUID, dict] = {}
        self.verifications: Dict[UUID, List[dict]] = {}
        self.cancelled_documents: Set[UUID] = set()
        self.deleted_documents: Set[Any] = set()

        if db_path:
            self.db_path = db_path
        else:
            vault_dir = Path(os.getenv("VAULT_DIR", "/data/vault"))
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

    def cancel_document(self, doc_id: UUID) -> None:
        """Marks a document as cancelled to halt active and pending background pipelines."""
        self.cancelled_documents.add(doc_id)
        logger.info("repository_document_cancelled", document_id=str(doc_id))

    def uncancel_document(self, doc_id: UUID) -> None:
        """Removes cancellation state for document re-ingestion."""
        self.cancelled_documents.discard(doc_id)

    def is_cancelled(self, doc_id: UUID) -> bool:
        """Checks if document has been cancelled."""
        return doc_id in self.cancelled_documents

    def _get_connection(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 30000;")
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
                    reading_order INTEGER NOT NULL DEFAULT 0
                );
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_regions_doc ON text_regions(document_id);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_regions_doc_norm ON text_regions(document_id, normalized_text);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_regions_doc_raw ON text_regions(document_id, raw_text);")
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_regions_page ON text_regions(page_id);")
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
                conn.commit()
        except Exception as e:
            logger.error("durable_db_init_failed", error=str(e))

    def _hydrate_cache(self) -> None:
        """Loads existing state from database into in-memory lookup cache on startup."""
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM documents")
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

                cursor.execute("SELECT * FROM pages ORDER BY page_number ASC")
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

                cursor.execute("SELECT * FROM exports")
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
                cursor.execute("SELECT * FROM documents WHERE id = ?", (str(doc_id),))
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

                # Refresh pages
                cursor.execute("SELECT * FROM pages WHERE document_id = ? ORDER BY page_number ASC", (str(doc_id),))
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

        # Verify against SQLite to guarantee cross-process deletion consistency across all workers
        refreshed = self.refresh_document(doc_uuid)
        if refreshed:
            return refreshed

        # If not in SQLite, evict from in-memory cache and return None
        self.documents.pop(doc_uuid, None)
        self.documents.pop(str(doc_id), None)
        return None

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
                query = "SELECT * FROM documents WHERE 1=1"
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
    ) -> None:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        status_val = status.value if hasattr(status, "value") else str(status)
        doc_entry = self.documents.get(doc_uuid) or self.documents.get(str(doc_uuid))
        if doc_entry:
            doc_entry["status"] = status
            if details:
                doc_entry.setdefault("status_details", {}).update(details)
                if "unindexed_pages" in details:
                    doc_entry["unindexed_pages"] = details["unindexed_pages"]

        try:
            total_pages = doc_entry.get("total_pages", 0) if doc_entry else 0
            details_json = json.dumps(doc_entry.get("status_details", {})) if doc_entry else "{}"
            with self._get_connection() as conn:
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
                conn.commit()
        except Exception as e:
            logger.error("durable_update_document_status_failed", error=str(e))

    def add_page(self, doc_id: UUID, page_record: PageInventoryRecord) -> UUID:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        page_id = uuid4()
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
        if doc_uuid not in self.pages:
            self.pages[doc_uuid] = []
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

        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    UPDATE pages 
                    SET status = ?, warning_details = ?
                    WHERE document_id = ? AND page_number = ?
                    """,
                    (status_val, warning, str(doc_uuid), page_number),
                )
                conn.commit()
        except Exception as e:
            logger.error("durable_update_page_status_failed", error=str(e))

    def add_regions(self, doc_id: UUID, new_regions: List[PageTextRegion]) -> None:
        doc_uuid = UUID(str(doc_id)) if not isinstance(doc_id, UUID) else doc_id
        if doc_uuid not in self.regions:
            self.regions[doc_uuid] = []
        self.regions[doc_uuid].extend(new_regions)

        # Update fast in-memory page and inverted word index caches
        page_meta_map = {p["id"]: p.get("page_number", 1) for p in self.pages.get(doc_uuid, []) or self.pages.get(str(doc_uuid), [])}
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

        try:
            with self._get_connection() as conn:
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
                    )
                    for r in new_regions
                ]
                conn.executemany(
                    """
                    INSERT OR REPLACE INTO text_regions
                    (id, document_id, page_id, source_type, raw_text, normalized_text, bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    ]
                    conn.executemany(
                        """
                        INSERT INTO text_regions_fts (raw_text, normalized_text, document_id, page_number, region_id)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        fts_data,
                    )
                except Exception as fts_insert_err:
                    logger.debug("fts_insert_skipped", info=str(fts_insert_err))

                conn.commit()
        except Exception as e:
            logger.error("durable_add_regions_failed", error=str(e))

    def get_regions(self, doc_id: UUID) -> List[PageTextRegion]:
        cached = self.regions.get(doc_id)
        if cached:
            return cached

        # Re-hydrate regions on-demand from SQLite
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM text_regions WHERE document_id = ?", (str(doc_id),))
                regions: List[PageTextRegion] = []
                for row in cursor.fetchall():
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
                        )
                    )
                self.regions[doc_id] = regions

                # Populate fast access caches
                pages_meta = {p["id"]: p.get("page_number", 1) for p in self.pages.get(doc_id, [])}
                p_cache: Dict[int, List[PageTextRegion]] = {}
                w_index: Dict[str, Set[int]] = {}
                for r in regions:
                    p_num = pages_meta.get(r.page_id, 1)
                    p_cache.setdefault(p_num, []).append(r)
                    if r.normalized_text:
                        w_index.setdefault(r.normalized_text, set()).add(p_num)
                        for sub in re.split(r"[\s\-_/.]+", r.normalized_text):
                            if sub and len(sub) >= 2:
                                w_index.setdefault(sub, set()).add(p_num)
                    if r.raw_text:
                        raw_u = r.raw_text.upper().strip()
                        w_index.setdefault(raw_u, set()).add(p_num)

                self.regions_by_page_cache[doc_id] = p_cache
                self.doc_word_index[doc_id] = w_index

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
                    if len(clean_tok) < 2:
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
        Combines ultra-fast in-memory index with C-level SQLite FTS5 trigram acceleration.
        """
        if doc_id not in self.doc_word_index:
            self.get_regions_by_page(doc_id)

        w_index = self.doc_word_index.get(doc_id)
        if not w_index or not candidate_tokens:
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
                conn.row_factory = sqlite3.Row
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM exports WHERE export_id = ?", (str(export_id),))
                row = cursor.fetchone()
                if row:
                    rec = dict(row)
                    if uuid_key:
                        self.exports[uuid_key] = rec
                    self.exports[str(export_id)] = rec
                    return rec
        except Exception as e:
            logger.error("durable_get_export_failed", error=str(e))
        return None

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
            self.documents.pop(doc_uuid, None)
            self.documents.pop(str(doc_id), None)
            try:
                with self._get_connection() as conn:
                    cursor = conn.cursor()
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
                    cursor.execute("DELETE FROM pages WHERE document_id = ?", (str(doc_id),))
                    deleted_records += cursor.rowcount
                    cursor.execute("DELETE FROM hit_verifications WHERE document_id = ?", (str(doc_id),))
                    deleted_records += cursor.rowcount
                    cursor.execute("DELETE FROM documents WHERE id = ?", (str(doc_id),))
                    deleted_records += cursor.rowcount
                    conn.commit()

                if storage_path:
                    p = Path(storage_path)
                    # CAS Ref-Count Protection: Only unlink physical PDF if no other document references it
                    other_refs = 0
                    try:
                        with self._get_connection() as check_conn:
                            check_cur = check_conn.cursor()
                            check_cur.execute(
                                "SELECT COUNT(*) AS cnt FROM documents WHERE storage_path = ? AND id != ?",
                                (storage_path, str(doc_id)),
                            )
                            cnt_row = check_cur.fetchone()
                            other_refs = cnt_row["cnt"] if cnt_row else 0
                    except Exception:
                        other_refs = 0

                    # Safety guard: never unlink permanent test corpus fixtures or files still referenced
                    if other_refs == 0 and p.exists() and p.is_file() and "tests/corpus" not in str(p):
                        p.unlink()
                        purged_file = True
            except Exception as e:
                logger.error("purge_vault_failed", document_id=str(doc_id), error=str(e))

        gc.collect()

        return {
            "document_id": str(doc_id),
            "status": "OFFLOADED",
            "evicted_pages": evicted_pages,
            "evicted_regions": evicted_regions,
            "purged_file": purged_file,
            "purge_vault": purge_vault,
            "deleted_records": deleted_records,
        }


repo = DurableRepository()
