from __future__ import annotations

from pdfpack_api.services.search.common import *  # noqa: F401,F403


class SearchRankingMixin:

    @classmethod
    def _fuse_and_deduplicate_hits(
        cls,
        hits: List[SearchHit],
        query: str = "",
    ) -> List[SearchHit]:
        """Backward-compatible wrapper returning deduplicated hits only."""
        fused, _counts = cls._fuse_and_deduplicate_hits_with_consensus(hits, query=query)
        return fused

    @classmethod
    def _fuse_and_deduplicate_hits_with_consensus(
        cls,
        hits: List[SearchHit],
        query: str = "",
    ) -> Tuple[List[SearchHit], Dict[int, int]]:
        """
        Consensus & Spatial NMS Engine.
        Fuses overlapping hits across words, blocks, table rows, bubbles, and OCR duplicates
        while STRICTLY preserving tier confidence ceilings (guesses never become exact).
        """
        if not hits:
            return [], {}

        by_page: Dict[int, List[SearchHit]] = {}
        for h in hits:
            by_page.setdefault(h.page_number, []).append(h)

        clean_query = query.strip().upper()
        is_multi_word = len(clean_query.split()) > 1

        fused_all: List[SearchHit] = []
        consensus_by_id: Dict[int, int] = {}

        for _p_num, p_hits in by_page.items():
            if len(p_hits) <= 1:
                for h in p_hits:
                    fused_all.append(h)
                    consensus_by_id[id(h)] = 1
                continue

            _COMPOSITE_NMS_KINDS = {"BLOCK", "TABLE_ROW", "TABLE_CELL"}

            def hit_sort_key(h: SearchHit) -> Tuple[int, int, int, float, int, float]:
                h_text = h.matched_text.strip().upper()
                is_atomic = 0 if (h.region_kind or "") in _COMPOSITE_NMS_KINDS else 1
                exact_score = 100 if (clean_query and h_text == clean_query) else 0
                t_score = _TIER_WEIGHTS.get(h.match_tier, 0)
                c_score = round(h.confidence, 2)
                kind_score = _REGION_KIND_PRIORITY.get(h.region_kind or "", 2)
                area = h.bbox.width * h.bbox.height
                compactness = -area if not is_multi_word else area
                return (is_atomic, exact_score, t_score, c_score, kind_score, compactness)

            sorted_candidates = sorted(p_hits, key=hit_sort_key, reverse=True)
            accepted: List[SearchHit] = []
            counts: List[int] = []

            for cand in sorted_candidates:
                cand_area = max(1e-6, cand.bbox.width * cand.bbox.height)
                cand_text = cand.matched_text.strip().upper()
                cand_is_composite = (cand.region_kind or "") in _COMPOSITE_NMS_KINDS
                matched_idx = -1

                for i, survivor in enumerate(accepted):
                    iou = calculate_iou(cand.bbox, survivor.bbox)
                    iomin = calculate_intersection_over_min(cand.bbox, survivor.bbox)
                    surv_area = max(1e-6, survivor.bbox.width * survivor.bbox.height)
                    surv_text = survivor.matched_text.strip().upper()
                    surv_is_composite = (survivor.region_kind or "") in _COMPOSITE_NMS_KINDS
                    same_text = cand_text == surv_text
                    area_ratio = max(cand_area, surv_area) / min(cand_area, surv_area)

                    # Never allow a broad composite region (BLOCK / TABLE_ROW / TABLE_CELL)
                    # to collapse distinct atomic hits that happen to sit inside the same block/table.
                    if cand_is_composite and not surv_is_composite and area_ratio > 4.0:
                        is_collision = (
                            (same_text and iomin >= 0.65)
                            or (cand_text in surv_text and iomin >= 0.70)
                            or (surv_text in cand_text and iomin >= 0.70)
                        )
                    elif surv_is_composite and not cand_is_composite and area_ratio > 4.0:
                        is_collision = (
                            (same_text and iomin >= 0.65)
                            or (cand_text in surv_text and iomin >= 0.70)
                        )
                    else:
                        is_collision = (
                            iou >= 0.40
                            or (iomin >= 0.65 and area_ratio <= 4.0)
                            or (same_text and iomin >= 0.35)
                            or (
                                bool(clean_query)
                                and clean_query in cand_text
                                and clean_query in surv_text
                                and iomin >= 0.50
                                and area_ratio <= 4.0
                            )
                        )
                    if is_collision:
                        matched_idx = i
                        break

                if matched_idx >= 0:
                    survivor = accepted[matched_idx]
                    counts[matched_idx] += 1
                    survivor_area = survivor.bbox.width * survivor.bbox.height

                    # Promote tier ONLY when a genuinely higher-tier exact region agrees
                    if _TIER_WEIGHTS.get(cand.match_tier, 0) > _TIER_WEIGHTS.get(survivor.match_tier, 0):
                        survivor.match_tier = cand.match_tier
                        survivor.matched_text = cand.matched_text
                        survivor.confidence = min(
                            TIER_CONFIDENCE_CEILING.get(cand.match_tier, 1.0),
                            cand.confidence,
                        )
                        survivor.source_type = cand.source_type or survivor.source_type
                        survivor.region_kind = cand.region_kind or survivor.region_kind
                        survivor.edit_distance = cand.edit_distance

                    # Preserve tightest bounding box for single-word queries
                    if not is_multi_word and cand_text == clean_query and cand_area < survivor_area * 0.90:
                        survivor.bbox = cand.bbox
                        survivor.matched_text = cand.matched_text
                        survivor.region_kind = cand.region_kind or survivor.region_kind

                    # Strictly cap confidence at the surviving tier ceiling (never inflate guesses)
                    ceiling = TIER_CONFIDENCE_CEILING.get(survivor.match_tier, 1.0)
                    if survivor.match_tier == MatchTier.FUZZY_CANDIDATE and survivor.edit_distance == 2:
                        ceiling = MatchTierConfidence.FUZZY_DISTANCE_2
                    survivor.confidence = round(min(ceiling, max(survivor.confidence, 0.0)), 2)

                    if len(cand.context_snippet) > len(survivor.context_snippet):
                        survivor.context_snippet = cand.context_snippet
                    if cand.matched_spec and not survivor.matched_spec:
                        survivor.matched_spec = cand.matched_spec
                else:
                    ceiling = TIER_CONFIDENCE_CEILING.get(cand.match_tier, 1.0)
                    if cand.match_tier == MatchTier.FUZZY_CANDIDATE and cand.edit_distance == 2:
                        ceiling = MatchTierConfidence.FUZZY_DISTANCE_2
                    cand.confidence = round(min(ceiling, cand.confidence), 2)
                    accepted.append(cand)
                    counts.append(1)

            for h, cnt in zip(accepted, counts, strict=True):
                fused_all.append(h)
                consensus_by_id[id(h)] = cnt

        return fused_all, consensus_by_id

    # Backwards-compatibility alias

    @classmethod

    def _filter_by_source_and_kind(
        cls,
        hits: List[SearchHit],
        source_types: Optional[Set[str]],
        region_kinds: Optional[Set[str]],
    ) -> List[SearchHit]:
        if source_types is None and region_kinds is None:
            return hits
        out: List[SearchHit] = []
        for h in hits:
            if source_types is not None:
                h_src = (h.source_type or ("OCR" if h.match_tier == MatchTier.EXACT_OCR else "NATIVE")).upper()
                if h_src not in source_types:
                    continue
            if region_kinds is not None and (h.region_kind or "").upper() not in region_kinds:
                continue
            out.append(h)
        return out

    @classmethod
    def _apply_attribute_filters(cls, hits: List[SearchHit], request: SearchQueryRequest) -> List[SearchHit]:
        flt = request.filters
        if not flt:
            return hits
        src_set = {s.upper() for s in flt.source_types} if flt.source_types else None
        kind_set = {k.upper() for k in flt.region_kinds} if flt.region_kinds else None
        min_conf = flt.min_confidence

        filtered = cls._filter_by_source_and_kind(hits, src_set, kind_set)
        if min_conf is None:
            return filtered
        return [h for h in filtered if h.confidence >= min_conf]

    @classmethod
    def _enrich_hits(
        cls,
        *,
        hits: List[SearchHit],
        consensus_counts: Dict[int, int],
        document_id: UUID,
        filename: str,
        regions_by_page: Dict[int, List[PageTextRegion]],
        bm25_terms: Set[str],
        stats: Optional[Dict[str, Any]],
        include_context: bool,
        explain: bool,
    ) -> None:
        total_pages = stats["total_pages"] if stats else max(1, len(regions_by_page))
        avgdl = stats["avg_page_tokens"] if stats else 50.0
        page_tokens = stats["page_tokens"] if stats else {}
        doc_freqs = stats["doc_freqs"] if stats else {}
        page_term_tf = stats["page_term_tf"] if stats else {}

        atomic_by_page: Dict[int, List[PageTextRegion]] = {}
        snippet_index_by_page: Dict[int, Any] = {}
        if include_context:
            from collections import Counter
            from pdfpack_common.ranking import _extract_atomic_regions, prepare_page_snippet_index

            page_hit_counts = Counter(h.page_number for h in hits)
            for p_num, cnt in page_hit_counts.items():
                regs = regions_by_page.get(p_num, [])
                if cnt >= 8:
                    snippet_index_by_page[p_num] = prepare_page_snippet_index(regs)
                else:
                    atomic_by_page[p_num] = _extract_atomic_regions(regs)

        for h in hits:
            h.document_id = document_id
            h.filename = filename
            if h.source_type is None:
                h.source_type = "OCR" if h.match_tier == MatchTier.EXACT_OCR else "NATIVE"

            # BM25 contribution over matched/query terms on this page
            bm25_val = 0.0
            dl = page_tokens.get(h.page_number, len(regions_by_page.get(h.page_number, [])) or 50)
            for term in bm25_terms:
                tf = page_term_tf.get((term, h.page_number), 0)
                if tf > 0:
                    df = doc_freqs.get(term, 1)
                    bm25_val += compute_bm25_term(tf=tf, dl=dl, avgdl=avgdl, df=df, total_pages=total_pages)

            prox_bonus = float(h.relevance_score) if (h.context_snippet.startswith("PROXIMITY ") and h.relevance_score is not None) else 0.0
            is_exact_text = h.match_tier in (MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR)
            total_score, breakdown = score_hit(
                tier=h.match_tier,
                bm25=bm25_val,
                region_kind=h.region_kind,
                is_exact_text=is_exact_text,
                edit_distance=h.edit_distance,
                proximity_bonus=prox_bonus,
                consensus_count=consensus_counts.get(id(h), 1),
            )
            h.relevance_score = total_score
            if explain:
                h.score_breakdown = breakdown

            # Build real surrounding-text context snippet (keep PROXIMITY distance prefix verbatim)
            if include_context and not h.context_snippet.startswith("PROXIMITY "):
                page_regs = regions_by_page.get(h.page_number, [])
                snippet, offsets = build_context_snippet(
                    h.bbox,
                    h.matched_text,
                    page_regs,
                    precomputed_atomic=atomic_by_page.get(h.page_number),
                    snippet_index=snippet_index_by_page.get(h.page_number),
                )
                h.context_snippet = snippet
                h.highlight_offsets = offsets
            elif not h.context_snippet:
                h.context_snippet = h.matched_text
                h.highlight_offsets = [(0, len(h.matched_text))]

            # Default hits to verified/accepted unless explicitly rejected.
            if not h.verification_status or h.verification_status.upper() == "UNVERIFIED":
                h.verification_status = "ACCEPTED"
            h.requires_verification = False

    @classmethod
    def _sort_hits(
        cls,
        hits: List[SearchHit],
        sort_by: SearchSortBy,
        include_filename: bool,
        query: str = "",
    ) -> None:
        q_stripped = query.strip()
        if sort_by == SearchSortBy.RELEVANCE:
            hits.sort(
                key=lambda h: (
                    0 if (q_stripped and h.matched_text.strip() == q_stripped) else 1,
                    -(h.relevance_score or 0.0),
                    -h.confidence,
                    h.filename or "" if include_filename else "",
                    h.page_number,
                )
            )
        elif sort_by == SearchSortBy.CONFIDENCE:
            hits.sort(
                key=lambda h: (
                    -h.confidence,
                    -(h.relevance_score or 0.0),
                    h.filename or "" if include_filename else "",
                    h.page_number,
                )
            )
        else:
            if include_filename:
                hits.sort(key=lambda h: (h.filename or "", h.page_number, -h.confidence, -(h.relevance_score or 0.0)))
            else:
                hits.sort(key=lambda h: (h.page_number, -h.confidence, -(h.relevance_score or 0.0)))

    @classmethod
    def _build_facets(cls, hits: List[SearchHit]) -> SearchFacets:
        tier_counts: Counter[str] = Counter()
        src_counts: Counter[str] = Counter()
        doc_counts: Counter[Tuple[UUID, str]] = Counter()
        page_counts: Counter[Tuple[UUID, int]] = Counter()

        for h in hits:
            tier_counts[h.match_tier.value] += 1
            src_counts[(h.source_type or "NATIVE").upper()] += 1
            if h.document_id is not None:
                doc_counts[(h.document_id, h.filename or "document.pdf")] += 1
                page_counts[(h.document_id, h.page_number)] += 1

        by_doc = [
            DocumentFacetItem(document_id=d_id, filename=fname, count=cnt)
            for (d_id, fname), cnt in doc_counts.most_common()
        ]
        by_page = [
            PageFacetItem(document_id=d_id, page_number=p_num, count=cnt)
            for (d_id, p_num), cnt in sorted(
                page_counts.items(),
                key=lambda item: (str(item[0][0]), item[0][1]),
            )
        ]
        top_pages = [
            PageFacetItem(document_id=d_id, page_number=p_num, count=cnt)
            for (d_id, p_num), cnt in page_counts.most_common(20)
        ]
        return SearchFacets(
            by_tier=dict(tier_counts),
            by_source_type=dict(src_counts),
            by_document=by_doc,
            by_page=by_page,
            top_pages=top_pages,
        )


