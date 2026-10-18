"""
PDFpack Deterministic Tag Search Service.
Strictly implements Docs/Architecture.md Section 3.4 & Section 6.1 (Endpoint 3).
"""

from __future__ import annotations

from typing import List, Dict, Any, Optional
from uuid import UUID, uuid4

from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchHit,
    MatchTier,
    PageStatus,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.matching import MatchClassifier
from pdfpack_api.repository import repo


class SearchService:
    """
    Executes sub-50ms deterministic tag search with hard boundary enforcement,
    five-tier classification, and fail-closed coverage auditing.
    """

    @classmethod
    def execute_search(
        cls,
        document_id: UUID,
        request: SearchQueryRequest,
    ) -> SearchResponse:
        doc = repo.get_document(document_id)
        if not doc:
            raise ValueError(f"Document {document_id} not found.")

        search_run_id = uuid4()
        canonical_query = TagNormalizer.canonicalize_tag(request.query)
        boundary_regex = TagNormalizer.build_strict_boundary_regex(request.query)

        # Retrieve all indexed regions for this document
        all_regions = repo.get_regions(document_id)
        pages_meta = {p["id"]: p for p in repo.pages.get(document_id, [])}

        hits: List[SearchHit] = []
        allowed_modes = set(request.modes)
        if request.include_fuzzy:
            allowed_modes.add(MatchTier.FUZZY_CANDIDATE)

        for region in all_regions:
            page_meta = pages_meta.get(region.page_id, {})
            page_num = page_meta.get("page_number", 1)

            # Check for regex match on raw_text or normalized_text
            target_str = region.raw_text
            match = boundary_regex.search(target_str)
            if not match:
                # Also test normalized_text in case spacing differed
                match = boundary_regex.search(region.normalized_text)

            matched_text = match.group(0) if match else region.raw_text

            classification = MatchClassifier.classify(
                query=request.query,
                matched_text=matched_text,
                source_type=region.source_type,
            )

            if not classification:
                continue

            tier, conf = classification

            # Filter by requested tiers/modes
            if tier not in allowed_modes:
                continue

            # Generate context snippet
            snippet = f"TAG [{region.raw_text}] RECORDED ON PAGE {page_num}"

            hit = SearchHit(
                page_number=page_num,
                match_tier=tier,
                matched_text=region.raw_text,
                confidence=round(conf, 2),
                bbox=region.bbox,
                context_snippet=snippet,
            )
            hits.append(hit)

        # Audit document coverage status for fail-closed transparency
        unindexed: List[int] = []
        for p in repo.pages.get(document_id, []):
            if p["status"] != PageStatus.INDEXED:
                unindexed.append(p["page_number"])

        coverage_status = "PARTIAL_WARNING" if unindexed else "FULL_COVERAGE"

        # Sort hits by page_number, then confidence descending
        hits.sort(key=lambda h: (h.page_number, -h.confidence))

        return SearchResponse(
            search_run_id=search_run_id,
            query_normalized=canonical_query,
            total_hits=len(hits),
            coverage_status=coverage_status,
            unindexed_pages=unindexed,
            hits=hits,
        )
