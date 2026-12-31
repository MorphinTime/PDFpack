from __future__ import annotations

from pdfpack_common.repositories.sqlite_common import *  # noqa: F401,F403


class SqliteRegionsMixin:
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
            self._invalidate_page_regions_lru(doc_uuid)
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
            self._invalidate_page_regions_lru(doc_uuid)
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

