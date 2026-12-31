"""
PDFpack Multi-Modal Search Service.
Supports:
1. Deterministic Tag & Exact Search with 5-tier classification & strict tier ceilings
2. Spatial Multi-Word Phrase Search (word-boundary, OCR/fuzzy tolerant, hyphen line-breaks)
3. Multi-part (2-4) ISA-5.1 Stacked Instrument Balloon / Bubble Matching
4. Boolean AST Logic (AND, OR, NOT, nested parens, /regex/, specs) & Proximity (NEAR/N)
5. Wildcard (*, ?) with literal trigram pruning & collapsed quantifiers
6. AST-validated Safe Regular Expression Search (HTTP 422 on invalid/ReDoS)
7. SymSpell + Damerau-Levenshtein Fuzzy Search (edit distance 1-2, transpositions)
8. Canonical Engineering Spec, Unit Conversion & Range Search (100..500, >=150 PSI, DN50 <-> 2")
9. Okapi BM25 ranking, real surrounding-text context snippets, facets, filters & pagination
"""

from __future__ import annotations

import re
import time
from collections import Counter
from typing import Any, Dict, List, Optional, Set, Tuple
from uuid import UUID, uuid4

import structlog

from pdfpack_api.metrics import metrics_registry
from pdfpack_api.repository import repo
from pdfpack_api.services.query_planner import QueryPlanner, SearchPlan, build_lookup_tokens
from pdfpack_api.services.search_result_cache import (
    CachedSearchSnapshot,
    CacheScopeKey,
    compute_request_fingerprint,
    search_result_cache,
)
from pdfpack_common.boolean_eval import (
    BooleanQueryEvaluator,
    LeafNode,
    PhraseNode,
    RegexNode,
    SpecNode,
    TermNode,
    WildcardNode,
)
from pdfpack_common.coordinates import (
    calculate_intersection_over_min,
    calculate_iou,
)
from pdfpack_common.fuzzy import damerau_levenshtein_distance, symspell_lookup_keys
from pdfpack_common.matching import MatchClassifier
from pdfpack_common.models import (
    DocumentFacetItem,
    MatchTier,
    MatchTierConfidence,
    PageFacetItem,
    PageStatus,
    PageTextRegion,
    SearchFacets,
    SearchHit,
    SearchPagination,
    SearchQueryRequest,
    SearchResponse,
    SearchSortBy,
    SpecDimension,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_common.ranking import (
    TIER_CONFIDENCE_CEILING,
    build_context_snippet,
    compute_bm25_term,
    score_hit,
)
from pdfpack_common.regex_utils import MAX_REGEX_REGION_CHARS, CompiledSafeRegex
from pdfpack_common.search_errors import DocumentNotFoundError
from pdfpack_common.spec_units import SpecQuery, extract_spec_records_from_page, format_spec_badge

logger = structlog.get_logger("pdfpack_api.search_service")

_TIER_WEIGHTS = {
    MatchTier.EXACT_NATIVE: 50,
    MatchTier.EXACT_OCR: 40,
    MatchTier.NORMALIZED_VARIANT: 30,
    MatchTier.OCR_CONFUSION: 20,
    MatchTier.FUZZY_CANDIDATE: 10,
}
_REGION_KIND_PRIORITY = {
    "BUBBLE": 5,
    "TAG_STITCHED": 4,
    "WORD": 3,
    "OCR_WORD": 3,
    "TABLE_CELL": 3,
    "ANNOTATION": 2,
    "BLOCK": 1,
    "TABLE_ROW": 1,
}
_SINGLE_DOC_REGEX_BUDGET_S = 1.5
_VAULT_REGEX_BUDGET_S = 3.0


def _slice_hits(
    hits: List[SearchHit],
    request: SearchQueryRequest,
) -> Tuple[List[SearchHit], SearchPagination, bool]:
    total_hits = len(hits)
    if request.include_all:
        page_hits = hits[request.offset :]
        pagination = SearchPagination(
            limit=max(1, total_hits - request.offset),
            offset=request.offset,
            total_items=total_hits,
            has_more=False,
        )
        return page_hits, pagination, False

    page_hits = hits[request.offset : request.offset + request.limit]
    has_more = (request.offset + len(page_hits)) < total_hits
    pagination = SearchPagination(
        limit=request.limit,
        offset=request.offset,
        total_items=total_hits,
        has_more=has_more,
    )
    return page_hits, pagination, has_more


def _build_response_from_snapshot(
    snapshot: CachedSearchSnapshot,
    request: SearchQueryRequest,
    elapsed_ms: float,
) -> SearchResponse:
    page_hits, pagination, has_more = _slice_hits(snapshot.hits, request)
    return SearchResponse(
        search_run_id=snapshot.search_run_id,
        query_normalized=snapshot.query_normalized,
        total_hits=len(snapshot.hits),
        coverage_status=snapshot.coverage_status,
        unindexed_pages=list(snapshot.unindexed_pages),
        hits=page_hits,
        search_type_applied=snapshot.search_type_applied,
        execution_time_ms=round(elapsed_ms, 2),
        zero_result_reason=None,
        pages_scanned=snapshot.pages_scanned,
        regions_scanned=snapshot.regions_scanned,
        documents_scanned=snapshot.documents_scanned,
        total_documents=snapshot.total_documents,
        pagination=pagination,
        facets=snapshot.facets if request.include_facets else None,
        truncated=has_more,
        pruning_strategy="CACHE",
        unindexed_pages_by_doc=snapshot.unindexed_pages_by_doc,
        warning_codes=list(snapshot.warning_codes),
    )


def _leaf_lookup_tokens(raw_query: str) -> Set[str]:
    return build_lookup_tokens(raw_query)


__all__ = [
    "Any",
    "BooleanQueryEvaluator",
    "CacheScopeKey",
    "CachedSearchSnapshot",
    "CompiledSafeRegex",
    "Counter",
    "Dict",
    "DocumentFacetItem",
    "DocumentNotFoundError",
    "LeafNode",
    "List",
    "MAX_REGEX_REGION_CHARS",
    "MatchClassifier",
    "MatchTier",
    "MatchTierConfidence",
    "Optional",
    "PageFacetItem",
    "PageStatus",
    "PageTextRegion",
    "PhraseMatcher",
    "PhraseNode",
    "QueryPlanner",
    "RegexNode",
    "SearchFacets",
    "SearchHit",
    "SearchPagination",
    "SearchPlan",
    "SearchQueryRequest",
    "SearchResponse",
    "SearchSortBy",
    "Set",
    "SpecDimension",
    "SpecNode",
    "SpecQuery",
    "TIER_CONFIDENCE_CEILING",
    "TagNormalizer",
    "TermNode",
    "Tuple",
    "UUID",
    "WildcardNode",
    "_REGION_KIND_PRIORITY",
    "_SINGLE_DOC_REGEX_BUDGET_S",
    "_TIER_WEIGHTS",
    "_VAULT_REGEX_BUDGET_S",
    "_build_response_from_snapshot",
    "_leaf_lookup_tokens",
    "_slice_hits",
    "build_context_snippet",
    "build_lookup_tokens",
    "calculate_intersection_over_min",
    "calculate_iou",
    "compute_bm25_term",
    "compute_request_fingerprint",
    "damerau_levenshtein_distance",
    "extract_spec_records_from_page",
    "format_spec_badge",
    "logger",
    "metrics_registry",
    "re",
    "repo",
    "score_hit",
    "search_result_cache",
    "structlog",
    "symspell_lookup_keys",
    "time",
    "uuid4",
]
