"""
PDFpack Powerful Multi-Modal Search Service.
Strictly implements Docs/Architecture.md Section 3.4 & Section 6.1 (Endpoint 3).
Supports:
1. Deterministic Tag Search with 5-tier classification & hard boundary protection
2. Spatial Multi-Word Phrase Search with unified bounding box synthesis
3. Boolean Logic (AND, OR, NOT) & Spatial Proximity Search (NEAR/N)
4. Wildcard Pattern Matching (*, ?)
5. Arbitrary Regular Expression Search (/pattern/ or regex:pattern)
"""

from __future__ import annotations

import time
import re
from typing import List, Dict, Any, Optional, Set, Tuple
from uuid import UUID, uuid4
import structlog

logger = structlog.get_logger("pdfpack_api.search_service")

from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchHit,
    MatchTier,
    MatchTierConfidence,
    PageStatus,
    SearchType,
    PageTextRegion,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.matching import MatchClassifier, levenshtein_distance
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_common.boolean_eval import BooleanQueryEvaluator
from pdfpack_common.coordinates import (
    calculate_iou,
    calculate_intersection_over_min,
    calculate_containment_ratio,
)
from pdfpack_api.repository import repo


class SearchService:
    """
    Executes sub-50ms deterministic and advanced multi-modal search with
    fail-closed coverage auditing and coordinate-faithful spatial bounding boxes.
    """

    @classmethod
    def execute_search(
        cls,
        document_id: UUID,
        request: SearchQueryRequest,
        candidate_pages_override: Optional[Set[int]] = None,
    ) -> SearchResponse:
        t_start = time.perf_counter()
        doc = repo.get_document(document_id)
        if not doc:
            raise ValueError(f"Document {document_id} not found.")

        search_run_id = uuid4()
        raw_query = request.query.strip()

        # Determine effective search mode and query classification
        classified_type = TagNormalizer.classify_query_type(raw_query)
        if request.search_type == SearchType.AUTO:
            detected_mode = classified_type
        else:
            detected_mode = request.search_type.value

        # Retrieve indexed regions and page metadata via O(1) page cache
        regions_by_page = repo.get_regions_by_page(document_id)

        allowed_modes = set(request.modes)
        if request.include_fuzzy:
            allowed_modes.add(MatchTier.FUZZY_CANDIDATE)

        # Dynamic Candidate Page Pruning: prune unneeded pages in O(1) for sub-second search on 1000+ sheets.
        # Skip strict pruning when fuzzy matching is enabled so 1-edit typos (e.g. VALV -> VALVE) are not dropped.
        candidate_pages = candidate_pages_override
        if candidate_pages is None and not request.include_fuzzy and detected_mode in ("WORD", "TAG", "SPEC / SYMBOL", "NUMBER"):
            lookup_tokens = cls._build_lookup_tokens(raw_query)

            # Check OCR lookalike permutations if confusion tier is active
            w_idx = getattr(repo, "doc_word_index", {}).get(document_id, {})
            if MatchTier.OCR_CONFUSION in allowed_modes and w_idx:
                confusion_rx = TagNormalizer.build_confusion_boundary_regex(raw_query)
                q_len = len(raw_query)
                for w_token in w_idx.keys():
                    if abs(len(w_token) - q_len) <= 2 and confusion_rx.search(w_token):
                        lookup_tokens.add(w_token)

            candidate_pages = repo.get_candidate_pages(document_id, lookup_tokens, match_any=True)

        elif candidate_pages is None and not request.include_fuzzy and detected_mode == "PHRASE":
            clean_words = [w for w in re.split(r"\s+", raw_query.strip().strip('"')) if w]
            if clean_words:
                tokens = {w.upper() for w in clean_words}
                candidate_pages = repo.get_candidate_pages(document_id, tokens, match_any=False)

        # Active pages to evaluate: prune if candidates were identified
        if candidate_pages is not None:
            active_regions_by_page = (
                {p: regions_by_page[p] for p in candidate_pages if p in regions_by_page}
                if candidate_pages
                else {}
            )
        else:
            active_regions_by_page = regions_by_page

        timed_out = False
        # Dispatch based on detected mode
        if detected_mode == "BOOLEAN":
            hits = cls._execute_boolean_search(
                regions_by_page=active_regions_by_page,
                query=raw_query,
                allowed_modes=allowed_modes,
                case_sensitive=request.case_sensitive,
            )
            canonical_query = raw_query
        elif detected_mode == "WILDCARD":
            hits = cls._execute_wildcard_search(
                regions_by_page=active_regions_by_page,
                wildcard_query=raw_query,
                allowed_modes=allowed_modes,
                case_sensitive=request.case_sensitive,
            )
            canonical_query = raw_query
        elif detected_mode == "REGEX":
            hits, timed_out = cls._execute_regex_search(
                regions_by_page=active_regions_by_page,
                regex_query=raw_query,
                allowed_modes=allowed_modes,
                case_sensitive=request.case_sensitive,
            )
            canonical_query = raw_query
        else:
            # Universal Word, Phrase, Tag, Number & Symbol Search Pipeline
            hits = cls._execute_universal_search(
                regions_by_page=active_regions_by_page,
                query=raw_query,
                allowed_modes=allowed_modes,
                include_fuzzy=request.include_fuzzy,
                case_sensitive=request.case_sensitive,
            )
            if classified_type == "TAG":
                canonical_query = TagNormalizer.canonicalize_tag(raw_query)
            else:
                canonical_query = raw_query

        # Audit document coverage status for fail-closed transparency
        unindexed: List[int] = []
        for p in repo.pages.get(document_id, []):
            if p["status"] != PageStatus.INDEXED:
                unindexed.append(p["page_number"])

        if timed_out:
            coverage_status = "TIMEOUT_WARNING"
        else:
            coverage_status = "PARTIAL_WARNING" if unindexed else "FULL_COVERAGE"

        # Multi-Method Consensus & Spatial Non-Maximum Suppression (NMS) Engine
        # Eliminates overlapping/contained boxes across words, blocks, OCR, and table rows
        hits = cls._fuse_and_deduplicate_hits(hits, query=raw_query)

        # Attach document provenance metadata to every hit
        doc_filename = doc.get("original_filename") or doc.get("filename") or "document.pdf"
        for h in hits:
            h.document_id = document_id
            h.filename = doc_filename

        # Sort hits stably: by page_number ascending, then confidence descending
        hits.sort(key=lambda h: (h.page_number, -h.confidence))

        # Match tier badges (Native, OCR, Variant, Lookalike, Fuzzy) are already shown
        # on each card; leave hits verified by default (requires_verification = False).
        for h in hits:
            h.requires_verification = False

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0

        # Compute diagnostic metadata for zero-result UX
        pages_scanned = len(active_regions_by_page)
        regions_scanned = sum(len(v) for v in active_regions_by_page.values())

        zero_result_reason: Optional[str] = None
        if len(hits) == 0:
            if timed_out:
                zero_result_reason = "TIMEOUT"
            elif unindexed and not active_regions_by_page:
                zero_result_reason = "NO_INDEXED_CONTENT"
            elif coverage_status == "PARTIAL_WARNING":
                zero_result_reason = "PARTIAL_COVERAGE"
            else:
                zero_result_reason = "NO_MATCH"

        return SearchResponse(
            search_run_id=search_run_id,
            query_normalized=canonical_query,
            total_hits=len(hits),
            coverage_status=coverage_status,
            unindexed_pages=unindexed,
            hits=hits,
            search_type_applied=detected_mode,
            execution_time_ms=round(elapsed_ms, 2),
            zero_result_reason=zero_result_reason,
            pages_scanned=pages_scanned,
            regions_scanned=regions_scanned,
            documents_scanned=1,
            total_documents=1,
        )

    @classmethod
    def _build_lookup_tokens(cls, raw_query: str) -> Set[str]:
        """Builds normalized lookup tokens & tag permutations for candidate page pruning."""
        lookup_tokens: Set[str] = {raw_query, raw_query.upper()}
        norm_q = TagNormalizer.normalize_text(raw_query)
        if norm_q:
            lookup_tokens.add(norm_q)
            lookup_tokens.update(TagNormalizer.generate_tag_permutations(raw_query))
            lookup_tokens.add(TagNormalizer.canonicalize_tag(raw_query))
            lookup_tokens.add(TagNormalizer.disambiguate_isa_tag(raw_query))
            for part in re.split(r"[\s\-_/.]+", norm_q):
                if len(part) >= 2:
                    lookup_tokens.add(part)
        return lookup_tokens

    @classmethod
    def execute_vault_search(
        cls,
        documents: List[dict],
        request: SearchQueryRequest,
    ) -> SearchResponse:
        """
        Executes multi-document search across all indexed drawings in the vault.
        Uses single-query candidate page pruning on search_term_pages / term_skeleton
        to avoid N+1 SQLite scans and unnecessary region hydration.
        """
        t_start = time.perf_counter()
        search_run_id = uuid4()
        raw_query = request.query.strip()
        canonical_query = (
            TagNormalizer.canonicalize_tag(raw_query)
            if TagNormalizer.classify_query_type(raw_query) == "TAG"
            else raw_query
        )

        all_hits: List[SearchHit] = []
        total_pages_scanned = 0
        total_regions_scanned = 0
        all_unindexed_pages: List[int] = []
        has_partial_warning = False
        docs_scanned = 0
        detected_mode = (
            request.search_type.value
            if request.search_type != SearchType.AUTO
            else TagNormalizer.classify_query_type(raw_query)
        )

        eligible_doc_ids: List[UUID] = []
        for doc in documents:
            doc_id = doc.get("id")
            if not doc_id:
                continue
            if isinstance(doc_id, str):
                try:
                    doc_id = UUID(doc_id)
                except ValueError:
                    continue
            doc_status = doc.get("status")
            status_val = doc_status.value if hasattr(doc_status, "value") else str(doc_status)
            if status_val in ("CANCELLED", "ERROR"):
                continue
            eligible_doc_ids.append(doc_id)

        # Single SQLite round-trip candidate pruning across all eligible vault docs
        allowed_modes = set(request.modes)
        if request.include_fuzzy:
            allowed_modes.add(MatchTier.FUZZY_CANDIDATE)

        vault_candidates: Optional[Dict[UUID, Set[int]]] = None
        use_skeleton = (
            not request.include_fuzzy
            and MatchTier.OCR_CONFUSION in allowed_modes
        )
        if (
            eligible_doc_ids
            and not request.include_fuzzy
            and detected_mode in ("WORD", "TAG", "SPEC / SYMBOL", "NUMBER", "PHRASE")
            and hasattr(repo, "get_vault_candidate_pages")
        ):
            if detected_mode == "PHRASE":
                clean_words = [w.upper() for w in re.split(r"\s+", raw_query.strip().strip('"')) if w]
                if clean_words:
                    vault_candidates = repo.get_vault_candidate_pages(
                        eligible_doc_ids,
                        set(clean_words),
                        match_any=False,
                    )
            else:
                lookup_tokens = cls._build_lookup_tokens(raw_query)
                skel_tokens: Optional[Set[str]] = None
                if use_skeleton:
                    q_skel = TagNormalizer.ocr_skeleton(raw_query)
                    if len(q_skel) >= 2:
                        skel_tokens = {q_skel}
                vault_candidates = repo.get_vault_candidate_pages(
                    eligible_doc_ids,
                    lookup_tokens,
                    skeleton_tokens=skel_tokens,
                    match_any=True,
                )

        for doc_id in eligible_doc_ids:
            try:
                if vault_candidates is not None and doc_id not in vault_candidates:
                    # Zero matching pages for this doc — keep fail-closed coverage audit without hydrating regions
                    docs_scanned += 1
                    unindexed = [
                        p["page_number"]
                        for p in repo.pages.get(doc_id, [])
                        if p["status"] != PageStatus.INDEXED
                    ]
                    if unindexed:
                        all_unindexed_pages.extend(unindexed)
                        has_partial_warning = True
                    continue

                res = cls.execute_search(
                    doc_id,
                    request,
                    candidate_pages_override=(
                        vault_candidates.get(doc_id) if vault_candidates is not None else None
                    ),
                )
                docs_scanned += 1
                all_hits.extend(res.hits)
                total_pages_scanned += (res.pages_scanned or 0)
                total_regions_scanned += (res.regions_scanned or 0)
                if res.unindexed_pages:
                    all_unindexed_pages.extend(res.unindexed_pages)
                if res.coverage_status != "FULL_COVERAGE":
                    has_partial_warning = True
                if res.search_type_applied:
                    detected_mode = res.search_type_applied
            except Exception as e:
                logger.warning("vault_search_doc_failed", doc_id=str(doc_id), error=str(e))
                continue

        # Sort all hits stably: grouped by filename, then page_number, then confidence desc
        all_hits.sort(key=lambda h: (h.filename or "", h.page_number, -h.confidence))

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0

        zero_result_reason = None
        if len(all_hits) == 0:
            if docs_scanned == 0:
                zero_result_reason = "NO_INDEXED_CONTENT"
            elif has_partial_warning:
                zero_result_reason = "PARTIAL_COVERAGE"
            else:
                zero_result_reason = "NO_MATCH"

        coverage_status = (
            "PARTIAL_WARNING"
            if (has_partial_warning or all_unindexed_pages)
            else "FULL_COVERAGE"
        )

        return SearchResponse(
            search_run_id=search_run_id,
            query_normalized=canonical_query,
            total_hits=len(all_hits),
            coverage_status=coverage_status,
            unindexed_pages=all_unindexed_pages,
            hits=all_hits,
            search_type_applied=detected_mode,
            execution_time_ms=round(elapsed_ms, 2),
            zero_result_reason=zero_result_reason,
            pages_scanned=total_pages_scanned,
            regions_scanned=total_regions_scanned,
            documents_scanned=docs_scanned,
            total_documents=len(documents),
        )

    @classmethod
    def _execute_universal_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        include_fuzzy: bool,
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        clean_q = query.strip()
        tokens = clean_q.split()

        universal_regex = TagNormalizer.build_universal_regex(clean_q, case_sensitive=case_sensitive)
        strict_tag_regex = TagNormalizer.build_strict_boundary_regex(clean_q, case_sensitive=case_sensitive)
        confusion_regex = None
        if not case_sensitive and (MatchTier.OCR_CONFUSION in allowed_modes or include_fuzzy):
            confusion_regex = TagNormalizer.build_confusion_boundary_regex(clean_q)

        hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            page_hits: List[SearchHit] = []

            # 1. Spatial Phrase matching across multiple adjacent word regions
            if len(tokens) > 1:
                phrase_hits = PhraseMatcher.find_phrase_hits_on_page(
                    page_number=p_num,
                    regions=regions,
                    phrase_query=clean_q,
                    allowed_modes=allowed_modes,
                    case_sensitive=case_sensitive,
                )
                page_hits.extend(phrase_hits)

            # 2. Multi-Directional & Rotated Instrument Balloon / Bubble Tags (0°, 90°, 180°, 270°)
            bubble_hits = PhraseMatcher.find_stacked_bubble_hits_on_page(
                page_number=p_num,
                regions=regions,
                tag_query=clean_q,
                allowed_modes=allowed_modes,
                case_sensitive=case_sensitive,
            )
            page_hits.extend(bubble_hits)

            # 3. Single region word, tag, sign, and symbol matching
            for region in regions:
                target_str = region.raw_text
                target_norm = region.normalized_text

                # Priority 1: Universal word/symbol regex
                match = universal_regex.search(target_str)
                if not match and not case_sensitive and target_norm:
                    match = universal_regex.search(target_norm)

                # Priority 2: Strict tag regex
                if not match:
                    match = strict_tag_regex.search(target_str) or (
                        not case_sensitive and target_norm and strict_tag_regex.search(target_norm)
                    )

                # Priority 3: OCR visual confusion regex
                is_confusion = False
                if not match and confusion_regex:
                    match = confusion_regex.search(target_str) or (
                        not case_sensitive and target_norm and confusion_regex.search(target_norm)
                    )
                    if match:
                        is_confusion = True

                # Priority 4: Exact Substring Containment fallback (for signs like 3/4", #101, P&ID)
                if not match:
                    q_cmp = clean_q if case_sensitive else clean_q.upper()
                    t_cmp = target_str if case_sensitive else target_str.upper()
                    if q_cmp in t_cmp:
                        idx = t_cmp.find(q_cmp)
                        valid_before = (idx == 0 or not t_cmp[idx - 1].isalnum())
                        end_idx = idx + len(q_cmp)
                        valid_after = (end_idx == len(t_cmp) or not t_cmp[end_idx].isalnum())
                        if valid_before and valid_after:
                            match = True
                            matched_text = target_str[idx:end_idx]

                if match:
                    matched_text = match.group(0) if hasattr(match, "group") else clean_q
                    source_is_native = (region.source_type.upper() == "NATIVE")

                    if is_confusion:
                        tier = MatchTier.OCR_CONFUSION
                        conf = MatchTierConfidence.OCR_CONFUSION
                    else:
                        classification = MatchClassifier.classify(
                            query=clean_q,
                            matched_text=matched_text,
                            source_type=region.source_type,
                        )
                        if classification:
                            tier, conf = classification
                        else:
                            q_cmp = clean_q if case_sensitive else clean_q.upper()
                            m_cmp = matched_text if case_sensitive else matched_text.upper()
                            if q_cmp == m_cmp:
                                tier = MatchTier.EXACT_NATIVE if source_is_native else MatchTier.EXACT_OCR
                                conf = 1.00 if source_is_native else 0.95
                            else:
                                tier = MatchTier.NORMALIZED_VARIANT
                                conf = 0.90

                    if tier in allowed_modes:
                        snippet = f"MATCH [{matched_text}] FOUND ON PAGE {p_num}"
                        page_hits.append(
                            SearchHit(
                                page_number=p_num,
                                match_tier=tier,
                                matched_text=region.raw_text if len(region.raw_text) <= len(matched_text) + 12 else matched_text,
                                confidence=round(conf, 2),
                                bbox=region.bbox,
                                context_snippet=snippet,
                            )
                        )
                elif include_fuzzy:
                    q_cmp = clean_q if case_sensitive else clean_q.upper()
                    t_cmp = target_str if case_sensitive else target_str.upper()
                    is_fuzzy_hit = q_cmp in t_cmp
                    if not is_fuzzy_hit and len(q_cmp) > 3:
                        if abs(len(t_cmp) - len(q_cmp)) <= 1 and levenshtein_distance(q_cmp, t_cmp) <= 1:
                            is_fuzzy_hit = True
                        elif " " in t_cmp or "\t" in t_cmp:
                            for tok in re.split(r"[\s,;()\[\]{}]+", t_cmp):
                                if abs(len(tok) - len(q_cmp)) <= 1 and levenshtein_distance(q_cmp, tok) <= 1:
                                    is_fuzzy_hit = True
                                    break
                    if is_fuzzy_hit:
                        tier = MatchTier.FUZZY_CANDIDATE
                        if tier in allowed_modes:
                            page_hits.append(
                                SearchHit(
                                    page_number=p_num,
                                    match_tier=tier,
                                    matched_text=region.raw_text,
                                    confidence=0.60,
                                    bbox=region.bbox,
                                    context_snippet=f"FUZZY [{region.raw_text}] FOUND ON PAGE {p_num}",
                                )
                            )

            # Multi-Method Consensus & Spatial Non-Maximum Suppression (NMS) for page hits
            deduped_page_hits = cls._fuse_and_deduplicate_hits(page_hits, query=clean_q)
            hits.extend(deduped_page_hits)

        return hits

    @classmethod
    def _fuse_and_deduplicate_hits(
        cls,
        hits: List[SearchHit],
        query: str = "",
    ) -> List[SearchHit]:
        """
        Multi-Method Consensus & Spatial Non-Maximum Suppression (NMS) Engine.
        Fuses overlapping hits across Native Words, Multi-line Blocks, CAD Glyphs, Table Rows,
        and OCR lookalikes into unified, highly accurate single hits with tight bounding boxes.
        """
        if not hits:
            return []

        # Group hits by page_number
        by_page: Dict[int, List[SearchHit]] = {}
        for h in hits:
            by_page.setdefault(h.page_number, []).append(h)

        clean_query = query.strip().upper()
        is_multi_word = len(clean_query.split()) > 1

        tier_weights = {
            MatchTier.EXACT_NATIVE: 50,
            MatchTier.EXACT_OCR: 40,
            MatchTier.NORMALIZED_VARIANT: 30,
            MatchTier.OCR_CONFUSION: 20,
            MatchTier.FUZZY_CANDIDATE: 10,
        }

        fused_all: List[SearchHit] = []

        for p_num, p_hits in by_page.items():
            if len(p_hits) <= 1:
                fused_all.extend(p_hits)
                continue

            def hit_sort_key(h: SearchHit) -> Tuple[int, int, float, float]:
                h_text = h.matched_text.strip().upper()
                # 1. Exact match with query text gets highest rank
                exact_score = 100 if (clean_query and h_text == clean_query) else 0
                # 2. Tier quality
                t_score = tier_weights.get(h.match_tier, 0)
                # 3. Confidence
                c_score = round(h.confidence, 2)
                # 4. Box compactness: for single word queries, prefer smaller area (tighter box)
                area = h.bbox.width * h.bbox.height
                compactness = -area if not is_multi_word else area
                return (exact_score, t_score, c_score, compactness)

            # Sort best-ranked hits first
            sorted_candidates = sorted(p_hits, key=hit_sort_key, reverse=True)
            accepted: List[SearchHit] = []

            for cand in sorted_candidates:
                cand_area = cand.bbox.width * cand.bbox.height
                cand_text = cand.matched_text.strip().upper()
                matched_survivor_idx = -1

                for i, survivor in enumerate(accepted):
                    survivor_area = survivor.bbox.width * survivor.bbox.height
                    iou = calculate_iou(cand.bbox, survivor.bbox)
                    iomin = calculate_intersection_over_min(cand.bbox, survivor.bbox)
                    same_text = (cand_text == survivor.matched_text.strip().upper())

                    # Collision / Multi-method overlap condition:
                    # - IoU >= 0.40 (direct box collision)
                    # - IoMin >= 0.65 (one box is >=65% contained inside the other)
                    # - IoMin >= 0.35 when matched text is identical or substring
                    is_collision = (
                        iou >= 0.40
                        or iomin >= 0.65
                        or (same_text and iomin >= 0.35)
                        or (
                            clean_query
                            and clean_query in cand_text
                            and clean_query in survivor.matched_text.upper()
                            and iomin >= 0.50
                        )
                    )

                    if is_collision:
                        matched_survivor_idx = i
                        break

                if matched_survivor_idx >= 0:
                    survivor = accepted[matched_survivor_idx]
                    survivor_area = survivor.bbox.width * survivor.bbox.height

                    # Multi-method consensus boost & reconciliation:
                    # 1. If candidate is EXACT_NATIVE, ensure survivor inherits EXACT_NATIVE and 1.0 confidence
                    if cand.match_tier == MatchTier.EXACT_NATIVE and survivor.match_tier != MatchTier.EXACT_NATIVE:
                        survivor.match_tier = MatchTier.EXACT_NATIVE
                        survivor.confidence = 1.00
                        survivor.requires_verification = False

                    # 2. If single-word query and candidate has an exact tight bounding box
                    # (smaller area than survivor which might be a line/block/table row), adopt tight bbox!
                    if not is_multi_word and cand_text == clean_query:
                        if cand_area < survivor_area * 0.90:
                            survivor.bbox = cand.bbox
                            survivor.matched_text = cand.matched_text

                    # 3. Consensus confidence boost: agreement between multiple techniques reinforces result
                    survivor.confidence = min(1.00, round(max(survivor.confidence, cand.confidence) + 0.05, 2))
                    if survivor.confidence >= 0.95 and survivor.match_tier == MatchTier.OCR_CONFUSION:
                        survivor.requires_verification = False

                    # 4. Context snippet enrichment (keep richer snippet if available)
                    if len(cand.context_snippet) > len(survivor.context_snippet):
                        survivor.context_snippet = cand.context_snippet
                else:
                    accepted.append(cand)

            fused_all.extend(accepted)

        return fused_all

    # Backwards-compatibility alias
    _execute_tag_search = _execute_universal_search

    @classmethod
    def _execute_phrase_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        phrase: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            page_hits = PhraseMatcher.find_phrase_hits_on_page(
                page_number=p_num,
                regions=regions,
                phrase_query=phrase,
                allowed_modes=allowed_modes,
                case_sensitive=case_sensitive,
            )
            hits.extend(page_hits)
        return hits

    @classmethod
    def _execute_wildcard_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        wildcard_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        wildcard_regex = TagNormalizer.build_wildcard_regex(wildcard_query, case_sensitive=case_sensitive)
        hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            for region in regions:
                target_str = region.raw_text
                match = wildcard_regex.search(target_str)
                if not match and not case_sensitive:
                    match = wildcard_regex.search(region.normalized_text)

                if not match:
                    continue

                source_is_native = (region.source_type.upper() == "NATIVE")
                tier = MatchTier.EXACT_NATIVE if source_is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    tier = MatchTier.NORMALIZED_VARIANT

                if tier in allowed_modes:
                    conf = 0.95 if source_is_native else 0.90
                    snippet = f"WILDCARD [{region.raw_text}] RECORDED ON PAGE {p_num}"
                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=region.raw_text,
                            confidence=round(conf, 2),
                            bbox=region.bbox,
                            context_snippet=snippet,
                        )
                    )

        return hits

    @classmethod
    def _execute_regex_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        regex_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> Tuple[List[SearchHit], bool]:
        try:
            pattern = TagNormalizer.build_regex_pattern(regex_query, case_sensitive=case_sensitive)
        except Exception as e:
            logger.warning("regex_pattern_rejected", error=str(e), query=regex_query)
            # If pattern is invalid or rejected by ReDoS protection, return empty hits gracefully
            return [], False

        hits: List[SearchHit] = []
        t0 = time.perf_counter()
        timed_out = False

        for p_num, regions in regions_by_page.items():
            if time.perf_counter() - t0 > 1.5:
                timed_out = True
                logger.warning("regex_search_budget_exceeded", budget_seconds=1.5, elapsed=time.perf_counter() - t0)
                break

            for region in regions:
                if time.perf_counter() - t0 > 1.5:
                    timed_out = True
                    logger.warning("regex_search_budget_exceeded", budget_seconds=1.5, elapsed=time.perf_counter() - t0)
                    break

                match = pattern.search(region.raw_text)
                if not match and not case_sensitive:
                    match = pattern.search(region.normalized_text)

                if not match:
                    continue

                source_is_native = (region.source_type.upper() == "NATIVE")
                tier = MatchTier.EXACT_NATIVE if source_is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    tier = MatchTier.NORMALIZED_VARIANT

                if tier in allowed_modes:
                    conf = 0.95 if source_is_native else 0.90
                    matched_span = match.group(0)
                    snippet = f"REGEX [{matched_span}] RECORDED ON PAGE {p_num}"
                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=region.raw_text,
                            confidence=round(conf, 2),
                            bbox=region.bbox,
                            context_snippet=snippet,
                        )
                    )

        return hits, timed_out

    @classmethod
    def _execute_boolean_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        tokens = BooleanQueryEvaluator.tokenize(query)
        rpn = BooleanQueryEvaluator.to_rpn(tokens)
        all_hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            # Atom hit getter for a given term on page p_num
            def term_getter(term: str, page_n: int) -> List[SearchHit]:
                cleaned = term.strip()
                if (cleaned.startswith('"') and cleaned.endswith('"')) or (
                    cleaned.startswith("'") and cleaned.endswith("'")
                ):
                    return PhraseMatcher.find_phrase_hits_on_page(
                        page_number=page_n,
                        regions=regions,
                        phrase_query=cleaned,
                        allowed_modes=allowed_modes,
                        case_sensitive=case_sensitive,
                    )
                elif "*" in cleaned or "?" in cleaned:
                    return cls._execute_wildcard_search(
                        regions_by_page={page_n: regions},
                        wildcard_query=cleaned,
                        allowed_modes=allowed_modes,
                        case_sensitive=case_sensitive,
                    )
                else:
                    # Single tag or keyword
                    # Check both tag search and phrase search if space in term
                    res = cls._execute_tag_search(
                        regions_by_page={page_n: regions},
                        query=cleaned,
                        allowed_modes=allowed_modes,
                        include_fuzzy=False,
                        case_sensitive=case_sensitive,
                    )
                    if not res and len(cleaned.split()) > 1:
                        res = PhraseMatcher.find_phrase_hits_on_page(
                            page_number=page_n,
                            regions=regions,
                            phrase_query=cleaned,
                            allowed_modes=allowed_modes,
                            case_sensitive=case_sensitive,
                        )
                    return res

            page_hits = BooleanQueryEvaluator.evaluate_page(
                page_number=p_num,
                rpn_tokens=rpn,
                term_hit_getter=term_getter,
            )
            all_hits.extend(page_hits)

        return all_hits
