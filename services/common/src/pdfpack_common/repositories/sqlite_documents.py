from __future__ import annotations

import time

from pdfpack_common.repositories.sqlite_common import *  # noqa: F401,F403


class SqliteDocumentsMixin:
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
                created_at = row["created_at"] if "created_at" in row_keys else None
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
                    "created_at": created_at,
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
                    self._invalidate_page_regions_lru(doc_id)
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

    def backfill_missing_sha256(self) -> int:
        """Computes and stores SHA-256 digests for any existing document rows missing one."""
        import hashlib

        updated = 0
        try:
            with self._get_connection() as conn:
                rows = conn.execute(
                    """
                    SELECT id, storage_path
                    FROM documents
                    WHERE sha256_hash IS NULL OR TRIM(sha256_hash) = ''
                    """
                ).fetchall()
                if not rows:
                    return 0
                updates: List[Tuple[str, str]] = []
                for row in rows:
                    sp = row["storage_path"]
                    if not sp:
                        continue
                    p = Path(sp)
                    if not p.exists() or not p.is_file():
                        continue
                    hasher = hashlib.sha256()
                    try:
                        with open(p, "rb") as f:
                            while chunk := f.read(4 * 1024 * 1024):
                                hasher.update(chunk)
                        digest = hasher.hexdigest().lower()
                        updates.append((digest, str(row["id"])))
                    except OSError:
                        continue
                if updates:
                    conn.executemany(
                        "UPDATE documents SET sha256_hash = ? WHERE id = ?",
                        updates,
                    )
                    conn.commit()
                    updated = len(updates)
                    for digest, doc_id_str in updates:
                        try:
                            d_uuid = UUID(doc_id_str)
                            if d_uuid in self.documents:
                                self.documents[d_uuid]["sha256_hash"] = digest
                        except ValueError:
                            pass
                    logger.info("sha256_backfill_completed", updated_documents=updated)
        except Exception as e:
            logger.warning("sha256_backfill_failed", error=str(e))
        return updated

    def find_document_by_sha256(
        self,
        sha256_hash: str,
        organization_id: str,
        workstation_id: Optional[str],
        exclude_doc_id: Optional[UUID] = None,
    ) -> Optional[UUID]:
        """
        Finds any existing same-scope document with identical SHA-256 regardless of
        filename or indexing status, preferring READY_FOR_SEARCH documents and newest first.
        """
        if not sha256_hash:
            return None
        normalized_sha = sha256_hash.strip().lower()
        clauses = ["LOWER(sha256_hash) = ?", "organization_id = ?"]
        params: List[Any] = [normalized_sha, organization_id]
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
                rows = conn.execute(
                    f"""
                    SELECT id, status, total_pages
                    FROM documents
                    WHERE {where_sql}
                    ORDER BY
                        CASE WHEN status = 'READY_FOR_SEARCH' AND total_pages > 0 THEN 0
                             WHEN status = 'COMPLETED_WITH_WARNINGS' THEN 1
                             ELSE 2 END ASC,
                        created_at DESC
                    LIMIT 20
                    """,
                    tuple(params),
                ).fetchall()
                for r in rows:
                    d_uuid = UUID(str(r["id"]))
                    if d_uuid in self.deleted_documents or str(d_uuid) in self.deleted_documents:
                        continue
                    return d_uuid
        except Exception as e:
            logger.debug("find_document_by_sha256_failed", error=str(e))
        return None

    def count_documents_by_sha256(
        self,
        sha256_hash: str,
        organization_id: str,
        workstation_id: Optional[str],
    ) -> int:
        """Counts documents sharing the same SHA-256 within the caller's scope."""
        if not sha256_hash:
            return 0
        normalized_sha = sha256_hash.strip().lower()
        clauses = ["LOWER(sha256_hash) = ?", "organization_id = ?"]
        params: List[Any] = [normalized_sha, organization_id]
        if workstation_id is not None:
            clauses.append("workstation_id = ?")
            params.append(workstation_id)
        else:
            clauses.append("workstation_id IS NULL")
        where_sql = " AND ".join(clauses)
        try:
            with self._get_connection() as conn:
                row = conn.execute(
                    f"SELECT COUNT(*) AS cnt FROM documents WHERE {where_sql}",
                    tuple(params),
                ).fetchone()
                return int(row["cnt"]) if row else 0
        except Exception:
            return 0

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
            self._invalidate_page_regions_lru(target_doc_id)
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
        self._invalidate_page_regions_lru(doc_uuid)

        purged_file = False
        deleted_records = 0
        remaining_copies = 0

        if purge_vault:
            self.deleted_documents.add(doc_uuid)
            self.deleted_documents.add(str(doc_id))
            self._bound_tombstones()
            self.documents.pop(doc_uuid, None)
            self.documents.pop(str(doc_id), None)
            try:
                # Atomic CAS ref-count check + delete inside single BEGIN IMMEDIATE transaction
                should_unlink = False
                deleted_sha: Optional[str] = None
                deleted_org: Optional[str] = None
                deleted_ws: Optional[str] = None
                with self._cas_lock:
                    with self._get_connection() as conn:
                        conn.isolation_level = None
                        cursor = conn.cursor()
                        cursor.execute("BEGIN IMMEDIATE")
                        try:
                            cursor.execute(
                                "SELECT storage_path, sha256_hash, organization_id, workstation_id FROM documents WHERE id = ?",
                                (str(doc_id),),
                            )
                            row = cursor.fetchone()
                            if row:
                                if row["storage_path"]:
                                    storage_path = row["storage_path"]
                                deleted_sha = row["sha256_hash"]
                                deleted_org = row["organization_id"]
                                deleted_ws = row["workstation_id"]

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

                            other_path_refs = 0
                            if storage_path:
                                cursor.execute(
                                    "SELECT COUNT(*) AS cnt FROM documents WHERE storage_path = ? AND id != ?",
                                    (storage_path, str(doc_id)),
                                )
                                cnt_row = cursor.fetchone()
                                other_path_refs = int(cnt_row["cnt"]) if cnt_row else 0
                                should_unlink = other_path_refs == 0

                            if deleted_sha and deleted_org is not None:
                                if deleted_ws is not None:
                                    rc_row = cursor.execute(
                                        "SELECT COUNT(*) AS cnt FROM documents WHERE LOWER(sha256_hash) = ? AND organization_id = ? AND workstation_id = ?",
                                        (deleted_sha.strip().lower(), deleted_org, deleted_ws),
                                    ).fetchone()
                                else:
                                    rc_row = cursor.execute(
                                        "SELECT COUNT(*) AS cnt FROM documents WHERE LOWER(sha256_hash) = ? AND organization_id = ? AND workstation_id IS NULL",
                                        (deleted_sha.strip().lower(), deleted_org),
                                    ).fetchone()
                                remaining_copies = int(rc_row["cnt"]) if rc_row else 0
                            else:
                                remaining_copies = other_path_refs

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
            "remaining_copies": remaining_copies,
        }

    def count_scope_records(
        self,
        org_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
    ) -> dict:
        """Returns authoritative remaining document and export counts for a session scope."""
        scope_clauses: List[str] = []
        scope_params: List[Any] = []
        if org_id is not None:
            scope_clauses.append("organization_id = ?")
            scope_params.append(org_id)
        if workstation_id is not None:
            scope_clauses.append("workstation_id = ?")
            scope_params.append(workstation_id)
        scope_where = " AND ".join(scope_clauses) if scope_clauses else "1=1"
        with self._get_connection() as conn:
            conn.execute("PRAGMA busy_timeout = 3000;")
            doc_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM documents WHERE {scope_where}",
                    tuple(scope_params),
                ).fetchone()[0]
            )
            exp_cnt = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM exports WHERE {scope_where}",
                    tuple(scope_params),
                ).fetchone()[0]
            )
        return {"documents": doc_cnt, "exports": exp_cnt}

    def wipe_scope_data(
        self,
        org_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
        *,
        cancel_check: Optional[Any] = None,
        on_progress: Optional[Any] = None,
        deadline_s: Optional[float] = None,
        allow_vacuum: bool = True,
    ) -> dict:
        """
        Permanently erases all persisted records for the given (org_id, workstation_id) scope,
        including documents, pages, regions, FTS/lexicon indexes, hit verifications, jobs,
        exports, idempotency keys, and audit logs.
        Uses PRAGMA secure_delete=ON so deleted bytes are zeroed immediately on COMMIT,
        plus bounded WAL checkpointing. Full VACUUM only runs when the entire database is
        empty or small (<= 64 MB) so wiping one session on a large shared DB never holds an
        exclusive lock for minutes. Supports cooperative cancellation and deadlines via
        SQLite progress handlers.
        """
        doc_ids: List[str] = []
        committed_doc_ids: List[str] = []
        committed_export_ids: List[str] = []
        candidate_storage_paths: Set[str] = set()
        export_ids: List[str] = []
        export_file_paths: Set[str] = set()
        unreferenced_storage_paths: List[str] = []
        remaining_documents = 0
        remaining_exports = 0
        remaining_scope_documents = 0
        remaining_scope_exports = 0
        purged_audit_logs = 0
        purged_idempotency_keys = 0
        any_deleted = False
        cancelled = False
        timed_out = False
        checkpoint_status = "skipped"
        vacuum_status = "skipped"
        tx_ms = 0.0
        checkpoint_ms = 0.0
        vacuum_ms = 0.0

        max_vacuum_db_bytes = 64 * 1024 * 1024
        deadline_mono = (time.monotonic() + max(0.2, deadline_s)) if deadline_s is not None else None

        def _should_abort() -> str:
            if cancel_check is not None:
                try:
                    if cancel_check():
                        return "cancel"
                except Exception:
                    pass
            if deadline_mono is not None and time.monotonic() >= deadline_mono:
                return "timeout"
            return ""

        def _progress_handler() -> int:
            reason = _should_abort()
            return 1 if reason else 0

        def _emit_progress(stage: str, completed: int, total: int) -> None:
            if on_progress is None:
                return
            try:
                on_progress(stage, completed, total)
            except Exception:
                pass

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

        lock_timeout = max(0.2, min(5.0, (deadline_mono - time.monotonic()))) if deadline_mono is not None else 10.0
        write_acquired = self._write_lock.acquire(timeout=lock_timeout)
        if not write_acquired:
            abort_reason = _should_abort()
            if abort_reason == "cancel":
                cancelled = True
            elif abort_reason == "timeout":
                timed_out = True
            else:
                raise sqlite3.OperationalError("database is locked")

        cas_acquired = False
        try:
            if write_acquired:
                rem_lock = max(0.2, min(5.0, (deadline_mono - time.monotonic()))) if deadline_mono is not None else 10.0
                cas_acquired = self._cas_lock.acquire(timeout=rem_lock)
                if not cas_acquired:
                    abort_reason = _should_abort()
                    if abort_reason == "cancel":
                        cancelled = True
                    elif abort_reason == "timeout":
                        timed_out = True
                    else:
                        raise sqlite3.OperationalError("database is locked")

            if write_acquired and cas_acquired:
                abort_reason = _should_abort()
                if abort_reason:
                    cancelled = abort_reason == "cancel"
                    timed_out = abort_reason == "timeout"
                else:
                    t_tx_start = time.perf_counter()
                    try:
                        with self._get_connection() as conn:
                            conn.isolation_level = None
                            busy_ms = 3000
                            if deadline_mono is not None:
                                busy_ms = max(200, min(3000, int((deadline_mono - time.monotonic()) * 1000)))
                            conn.execute(f"PRAGMA busy_timeout = {busy_ms};")
                            conn.execute("PRAGMA secure_delete = ON;")
                            conn.set_progress_handler(_progress_handler, 1000)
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
                                    for i in range(0, len(doc_ids), 500):
                                        batch = doc_ids[i : i + 500]
                                        placeholders = ",".join("?" for _ in batch)
                                        export_clauses.append(f"document_id IN ({placeholders})")
                                        export_params.extend(batch)
                                cursor.execute(
                                    f"SELECT export_id, file_path FROM exports WHERE {' OR '.join(export_clauses)}",
                                    tuple(export_params),
                                )
                                for row in cursor.fetchall():
                                    export_ids.append(str(row["export_id"]))
                                    if row["file_path"]:
                                        export_file_paths.add(str(row["file_path"]))

                                doc_linked_tables = (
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
                                )
                                total_steps = (len(doc_linked_tables) + 1 if doc_ids else 0) + 3
                                step_idx = 0
                                _emit_progress("wiping_db", step_idx, total_steps)

                                # 3. Delete all document-linked data across every table
                                if doc_ids:
                                    for tbl in doc_linked_tables:
                                        abort_reason = _should_abort()
                                        if abort_reason:
                                            raise sqlite3.OperationalError("interrupted")
                                        for i in range(0, len(doc_ids), 500):
                                            batch = doc_ids[i : i + 500]
                                            ph = ",".join("?" for _ in batch)
                                            t_params = tuple(batch)
                                            try:
                                                cursor.execute(
                                                    f"DELETE FROM {tbl} WHERE document_id IN ({ph})",
                                                    t_params,
                                                )
                                            except sqlite3.OperationalError as tbl_err:
                                                if "no such table" in str(tbl_err).lower():
                                                    logger.debug(
                                                        "wipe_optional_table_missing",
                                                        table=tbl,
                                                    )
                                                    break
                                                raise
                                        step_idx += 1
                                        _emit_progress("wiping_db", step_idx, total_steps)

                                    for i in range(0, len(doc_ids), 500):
                                        batch = doc_ids[i : i + 500]
                                        ph = ",".join("?" for _ in batch)
                                        cursor.execute(
                                            f"DELETE FROM documents WHERE id IN ({ph})",
                                            tuple(batch),
                                        )
                                    step_idx += 1
                                    _emit_progress("wiping_db", step_idx, total_steps)

                                # 4. Delete matching exports
                                if export_ids:
                                    for i in range(0, len(export_ids), 500):
                                        batch = export_ids[i : i + 500]
                                        ph = ",".join("?" for _ in batch)
                                        cursor.execute(
                                            f"DELETE FROM exports WHERE export_id IN ({ph})",
                                            tuple(batch),
                                        )
                                step_idx += 1
                                _emit_progress("wiping_db", step_idx, total_steps)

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
                                purged_idempotency_keys = max(0, int(cursor.rowcount or 0))
                                step_idx += 1
                                _emit_progress("wiping_db", step_idx, total_steps)

                                # 6. Purge audit logs for this scope (zero evidence)
                                cursor.execute(
                                    f"DELETE FROM audit_logs WHERE {scope_where}",
                                    tuple(scope_params),
                                )
                                purged_audit_logs = max(0, int(cursor.rowcount or 0))
                                any_deleted = bool(
                                    doc_ids
                                    or export_ids
                                    or purged_idempotency_keys > 0
                                    or purged_audit_logs > 0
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

                                # 8. Capture remaining counts (global + scope)
                                cursor.execute("SELECT COUNT(*) AS cnt FROM documents")
                                remaining_documents = int(cursor.fetchone()["cnt"])
                                cursor.execute("SELECT COUNT(*) AS cnt FROM exports")
                                remaining_exports = int(cursor.fetchone()["cnt"])
                                cursor.execute(
                                    f"SELECT COUNT(*) AS cnt FROM documents WHERE {scope_where}",
                                    tuple(scope_params),
                                )
                                remaining_scope_documents = int(cursor.fetchone()["cnt"])
                                cursor.execute(
                                    f"SELECT COUNT(*) AS cnt FROM exports WHERE {scope_where}",
                                    tuple(scope_params),
                                )
                                remaining_scope_exports = int(cursor.fetchone()["cnt"])

                                abort_reason = _should_abort()
                                if abort_reason:
                                    raise sqlite3.OperationalError("interrupted")

                                cursor.execute("COMMIT")
                                committed_doc_ids = list(doc_ids)
                                committed_export_ids = list(export_ids)
                                step_idx += 1
                                _emit_progress("wiping_db", step_idx, total_steps)
                            except Exception:
                                try:
                                    cursor.execute("ROLLBACK")
                                except Exception:
                                    pass
                                raise
                            finally:
                                conn.set_progress_handler(None, 0)
                    except sqlite3.OperationalError as op_err:
                        if "interrupted" in str(op_err).lower():
                            abort_reason = _should_abort()
                            cancelled = abort_reason != "timeout"
                            timed_out = abort_reason == "timeout"
                            unreferenced_storage_paths = []
                            export_file_paths = set()
                            purged_audit_logs = 0
                            purged_idempotency_keys = 0
                            logger.warning(
                                "wipe_scope_data_interrupted",
                                cancelled=cancelled,
                                timed_out=timed_out,
                            )
                        else:
                            logger.error("wipe_scope_data_failed", error=str(op_err))
                            raise
                    except Exception as e:
                        logger.error("wipe_scope_data_failed", error=str(e))
                        raise
                    tx_ms = round((time.perf_counter() - t_tx_start) * 1000.0, 2)

                    # 9. Zero freed WAL frames via bounded checkpoint; VACUUM only when DB is empty or small
                    if any_deleted and not cancelled and not timed_out:
                        t_ckpt_start = time.perf_counter()
                        try:
                            with self._get_connection() as maint_conn:
                                maint_conn.isolation_level = None
                                maint_conn.execute("PRAGMA busy_timeout = 1500;")
                                maint_conn.execute("PRAGMA secure_delete = ON;")
                                maint_conn.set_progress_handler(_progress_handler, 1000)
                                try:
                                    row = maint_conn.execute("PRAGMA wal_checkpoint(TRUNCATE);").fetchone()
                                    if row is not None and int(row[0] or 0) != 0:
                                        maint_conn.execute("PRAGMA wal_checkpoint(PASSIVE);")
                                        checkpoint_status = "passive_busy"
                                    else:
                                        checkpoint_status = "truncated"
                                except sqlite3.OperationalError as ckpt_err:
                                    msg = str(ckpt_err).lower()
                                    if "locked" in msg or "busy" in msg or "interrupted" in msg:
                                        try:
                                            maint_conn.execute("PRAGMA wal_checkpoint(PASSIVE);")
                                        except Exception:
                                            pass
                                        checkpoint_status = "passive_busy"
                                        logger.warning("wipe_wal_checkpoint_busy", error=str(ckpt_err))
                                    else:
                                        checkpoint_status = "error"
                                        logger.warning("wipe_wal_checkpoint_skipped", error=str(ckpt_err))
                                checkpoint_ms = round((time.perf_counter() - t_ckpt_start) * 1000.0, 2)

                                # Decide whether full VACUUM is safe and fast
                                db_empty = remaining_documents == 0 and remaining_exports == 0
                                if not allow_vacuum:
                                    vacuum_status = "disabled"
                                elif _should_abort():
                                    vacuum_status = "skipped_abort"
                                else:
                                    try:
                                        page_count = int(maint_conn.execute("PRAGMA page_count;").fetchone()[0] or 0)
                                        page_size = int(maint_conn.execute("PRAGMA page_size;").fetchone()[0] or 4096)
                                        freelist = int(maint_conn.execute("PRAGMA freelist_count;").fetchone()[0] or 0)
                                        db_bytes = page_count * page_size
                                    except Exception:
                                        db_bytes = max_vacuum_db_bytes + 1
                                        freelist = 0

                                    rem_budget = (
                                        (deadline_mono - time.monotonic())
                                        if deadline_mono is not None
                                        else 10.0
                                    )
                                    should_vacuum = db_empty or (
                                        db_bytes <= max_vacuum_db_bytes
                                        and freelist > 0
                                        and rem_budget >= 2.0
                                    )
                                    if should_vacuum:
                                        t_vac_start = time.perf_counter()
                                        try:
                                            maint_conn.execute("VACUUM;")
                                            vacuum_status = "completed"
                                        except sqlite3.OperationalError as vac_err:
                                            vacuum_status = "skipped_busy"
                                            logger.warning("wipe_vacuum_skipped", error=str(vac_err))
                                        vacuum_ms = round((time.perf_counter() - t_vac_start) * 1000.0, 2)
                                    else:
                                        vacuum_status = (
                                            "skipped_large_shared_db"
                                            if db_bytes > max_vacuum_db_bytes
                                            else "skipped_no_freelist"
                                        )
                                        logger.info(
                                            "wipe_vacuum_skipped_policy",
                                            reason=vacuum_status,
                                            db_bytes=db_bytes,
                                            freelist_count=freelist,
                                        )
                                maint_conn.set_progress_handler(None, 0)
                        except Exception as maint_err:
                            checkpoint_status = "error"
                            logger.warning("wipe_post_commit_maintenance_error", error=str(maint_err))

                    logger.info(
                        "wipe_scope_data_timings",
                        tx_ms=tx_ms,
                        checkpoint_ms=checkpoint_ms,
                        vacuum_ms=vacuum_ms,
                        checkpoint_status=checkpoint_status,
                        vacuum_status=vacuum_status,
                        purged_documents=len(committed_doc_ids),
                        purged_exports=len(committed_export_ids),
                        purged_audit_logs=purged_audit_logs,
                        purged_idempotency_keys=purged_idempotency_keys,
                        any_deleted=any_deleted,
                        cancelled=cancelled,
                        timed_out=timed_out,
                    )

                    # 10. Evict committed wiped records from in-memory caches and cancel racing workers
                    if not cancelled and not timed_out:
                        for did in committed_doc_ids:
                            try:
                                u = UUID(did)
                                self.cancelled_documents.add(u)
                                self.deleted_documents.add(u)
                                self.deleted_documents.add(did)
                                self.pages.pop(u, None)
                                self.regions.pop(u, None)
                                self.regions_by_page_cache.pop(u, None)
                                self.doc_word_index.pop(u, None)
                                self.verifications.pop(u, None)
                                self._invalidate_page_regions_lru(u)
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

                        for eid in committed_export_ids:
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
        finally:
            if cas_acquired:
                self._cas_lock.release()
            if write_acquired:
                self._write_lock.release()

        if cancelled or timed_out:
            try:
                counts = self.count_scope_records(org_id, workstation_id)
                remaining_scope_documents = counts["documents"]
                remaining_scope_exports = counts["exports"]
            except Exception:
                pass

        return {
            "doc_ids": committed_doc_ids,
            "unreferenced_storage_paths": unreferenced_storage_paths,
            "export_file_paths": list(export_file_paths),
            "purged_documents": len(committed_doc_ids),
            "purged_exports": len(committed_export_ids),
            "purged_audit_logs": purged_audit_logs,
            "purged_idempotency_keys": purged_idempotency_keys,
            "remaining_documents": remaining_documents,
            "remaining_exports": remaining_exports,
            "remaining_scope_documents": remaining_scope_documents,
            "remaining_scope_exports": remaining_scope_exports,
            "checkpoint_status": checkpoint_status,
            "vacuum_status": vacuum_status,
            "cancelled": cancelled,
            "timed_out": timed_out,
            "tx_ms": tx_ms,
            "checkpoint_ms": checkpoint_ms,
            "vacuum_ms": vacuum_ms,
        }


