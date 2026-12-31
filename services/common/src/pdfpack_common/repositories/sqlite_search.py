from __future__ import annotations

from pdfpack_common.repositories.sqlite_common import *  # noqa: F401,F403


class SqliteSearchMixin:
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
        Uses a bounded per-page LRU cache (_page_regions_lru, max 4000 pages)
        invalidated on document index mutations, and model_construct for trusted DB rows.
        """
        if not page_numbers:
            return {}
        cached_pages = self.regions_by_page_cache.get(doc_id)
        if cached_pages is not None and len(cached_pages) > 0:
            return {p: cached_pages[p] for p in page_numbers if p in cached_pages}

        target_pages = sorted(int(p) for p in page_numbers if int(p) >= 1)
        if not target_pages:
            return {}

        result: Dict[int, List[PageTextRegion]] = {}
        missing_pages: List[int] = []
        lru = getattr(self, "_page_regions_lru", None)
        lru_lock = getattr(self, "_page_regions_lru_lock", None)

        if lru is not None and lru_lock is not None:
            with lru_lock:
                for p_num in target_pages:
                    key = (doc_id, p_num)
                    hit = lru.get(key)
                    if hit is not None:
                        lru.move_to_end(key)
                        if hit:
                            result[p_num] = hit
                    else:
                        missing_pages.append(p_num)
        else:
            missing_pages = target_pages

        if not missing_pages:
            return result

        hydrated: Dict[int, List[PageTextRegion]] = {p_num: [] for p_num in missing_pages}
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                for i in range(0, len(missing_pages), 400):
                    chunk = missing_pages[i : i + 400]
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
                        hydrated[p_num].append(
                            PageTextRegion.model_construct(
                                id=UUID(row["id"]),
                                document_id=doc_id,
                                page_id=UUID(row["page_id"]),
                                source_type=row["source_type"],
                                raw_text=row["raw_text"],
                                normalized_text=row["normalized_text"],
                                bbox=BoundingBox.model_construct(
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
            for p_num, regs in hydrated.items():
                if regs:
                    result[p_num] = regs
            if lru is not None and lru_lock is not None:
                with lru_lock:
                    for p_num, regs in hydrated.items():
                        key = (doc_id, p_num)
                        lru[key] = regs
                        lru.move_to_end(key)
                    while len(lru) > 500:
                        lru.popitem(last=False)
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

    def get_hyphen_break_candidate_pages(
        self,
        document_ids: List[UUID],
        query_text: str,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """
        Finds pages containing a line-break hyphenated prefix (e.g. 'FEED-' for 'FEEDWATER')
        so candidate pruning never drops split words before PhraseMatcher reassembles them.
        """
        clean_q = (query_text or "").strip().upper()
        if not document_ids or len(clean_q) < 5 or " " in clean_q:
            return {}
        first_char = clean_q[0]
        if not first_char.isalnum():
            return {}
        doc_strs = [str(d) for d in document_ids]
        doc_ph = ",".join("?" for _ in doc_strs)
        escaped_first = first_char.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        prefix_like = f"{escaped_first}%"
        result: Dict[UUID, Set[int]] = {}
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    SELECT DISTINCT tr.document_id, p.page_number
                    FROM text_regions tr
                    JOIN pages p ON p.id = tr.page_id
                    WHERE tr.document_id IN ({doc_ph})
                      AND (
                        tr.raw_text LIKE '%-'
                        OR tr.raw_text LIKE '%- '
                        OR tr.raw_text LIKE '%\u2010'
                        OR tr.raw_text LIKE '%\u2011'
                        OR tr.raw_text LIKE '%\u00ad'
                      )
                      AND UPPER(LTRIM(tr.raw_text)) LIKE ? ESCAPE '\\'
                      AND (tr.region_kind IS NULL OR tr.region_kind NOT IN ('BLOCK', 'TABLE_ROW'))
                    """,
                    (*doc_strs, prefix_like),
                )
                for row in cur.fetchall():
                    result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
            return result
        except Exception as e:
            logger.debug("hyphen_break_candidate_pages_fallback", error=str(e))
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

