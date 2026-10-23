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
from typing import List, Dict, Any, Optional, Set
from uuid import UUID, uuid4

from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchHit,
    MatchTier,
    PageStatus,
    SearchType,
    PageTextRegion,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.matching import MatchClassifier
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_common.boolean_eval import BooleanQueryEvaluator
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
    ) -> SearchResponse:
        t_start = time.perf_counter()
        doc = repo.get_document(document_id)
        if not doc:
            raise ValueError(f"Document {document_id} not found.")

        search_run_id = uuid4()
        raw_query = request.query.strip()

        # Determine effective search mode
        if request.search_type == SearchType.AUTO:
            detected_mode = TagNormalizer.detect_search_type(raw_query)
        else:
            detected_mode = request.search_type.value

        # Retrieve indexed regions and page metadata
        all_regions = repo.get_regions(document_id)
        pages_meta = {p["id"]: p for p in repo.pages.get(document_id, [])}

        # Group regions by page_number
        regions_by_page: Dict[int, List[PageTextRegion]] = {}
        for region in all_regions:
            page_meta = pages_meta.get(region.page_id, {})
            p_num = page_meta.get("page_number", 1)
            regions_by_page.setdefault(p_num, []).append(region)

        allowed_modes = set(request.modes)
        if request.include_fuzzy:
            allowed_modes.add(MatchTier.FUZZY_CANDIDATE)

        # Dispatch based on detected mode
        if detected_mode == "BOOLEAN":
            hits = cls._execute_boolean_search(
                regions_by_page=regions_by_page,
                query=raw_query,
                allowed_modes=allowed_modes,
                case_sensitive=request.case_sensitive,
            )
            canonical_query = raw_query
        elif detected_mode == "PHRASE":
            hits = cls._execute_phrase_search(
                regions_by_page=regions_by_page,
                phrase=raw_query,
                allowed_modes=allowed_modes,
                case_sensitive=request.case_sensitive,
            )
            canonical_query = raw_query
        elif detected_mode == "WILDCARD":
            hits = cls._execute_wildcard_search(
                regions_by_page=regions_by_page,
                wildcard_query=raw_query,
                allowed_modes=allowed_modes,
                case_sensitive=request.case_sensitive,
            )
            canonical_query = raw_query
        elif detected_mode == "REGEX":
            hits = cls._execute_regex_search(
                regions_by_page=regions_by_page,
                regex_query=raw_query,
                allowed_modes=allowed_modes,
            )
            canonical_query = raw_query
        else:
            # Standard Deterministic Tag Search
            hits = cls._execute_tag_search(
                regions_by_page=regions_by_page,
                query=raw_query,
                allowed_modes=allowed_modes,
                include_fuzzy=request.include_fuzzy,
            )
            canonical_query = TagNormalizer.canonicalize_tag(raw_query)

        # Audit document coverage status for fail-closed transparency
        unindexed: List[int] = []
        for p in repo.pages.get(document_id, []):
            if p["status"] != PageStatus.INDEXED:
                unindexed.append(p["page_number"])

        coverage_status = "PARTIAL_WARNING" if unindexed else "FULL_COVERAGE"

        # Sort hits stably: by page_number ascending, then confidence descending
        hits.sort(key=lambda h: (h.page_number, -h.confidence))

        # Flag OCR confusion and fuzzy candidates for mandatory human verification (Finding F-08)
        for h in hits:
            if h.match_tier in (MatchTier.OCR_CONFUSION, MatchTier.FUZZY_CANDIDATE):
                h.requires_verification = True

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0

        return SearchResponse(
            search_run_id=search_run_id,
            query_normalized=canonical_query,
            total_hits=len(hits),
            coverage_status=coverage_status,
            unindexed_pages=unindexed,
            hits=hits,
            search_type_applied=detected_mode,
            execution_time_ms=round(elapsed_ms, 2),
        )

    @classmethod
    def _execute_tag_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        include_fuzzy: bool,
    ) -> List[SearchHit]:
        boundary_regex = TagNormalizer.build_strict_boundary_regex(query)
        hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            for region in regions:
                target_str = region.raw_text
                match = boundary_regex.search(target_str)
                if not match:
                    match = boundary_regex.search(region.normalized_text)

                matched_text = match.group(0) if match else region.raw_text

                classification = MatchClassifier.classify(
                    query=query,
                    matched_text=matched_text,
                    source_type=region.source_type,
                )

                if not classification:
                    continue

                tier, conf = classification
                if tier not in allowed_modes:
                    continue

                snippet = f"TAG [{region.raw_text}] RECORDED ON PAGE {p_num}"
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

            # Also check for vertically stacked instrument balloon / bubble tags (e.g. 'PT' above '001A')
            bubble_hits = PhraseMatcher.find_stacked_bubble_hits_on_page(
                page_number=p_num,
                regions=regions,
                tag_query=query,
                allowed_modes=allowed_modes,
            )
            hits.extend(bubble_hits)

        return hits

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
        wildcard_regex = TagNormalizer.build_wildcard_regex(wildcard_query)
        hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            for region in regions:
                target_str = region.raw_text
                match = wildcard_regex.search(target_str)
                if not match:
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
    ) -> List[SearchHit]:
        try:
            pattern = TagNormalizer.build_regex_pattern(regex_query)
        except Exception:
            # If pattern is invalid, return empty hits gracefully
            return []

        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            for region in regions:
                match = pattern.search(region.raw_text)
                if not match:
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

        return hits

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
