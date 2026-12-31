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

from pdfpack_api.services.search.common import (
    _build_response_from_snapshot,
    _leaf_lookup_tokens,
    _slice_hits,
)
from pdfpack_api.services.search.executors import SearchExecutorsMixin
from pdfpack_api.services.search.pruning import SearchPruningMixin
from pdfpack_api.services.search.ranking import SearchRankingMixin


class SearchService(SearchPruningMixin, SearchExecutorsMixin, SearchRankingMixin):
    """
    Executes index-backed deterministic and multi-modal search using selective
    page hydration (zero full-corpus RAM requirement), strict tier integrity,
    fail-closed coverage auditing, and coordinate-faithful bounding boxes.
    """

    @classmethod
    def execute_search(
        cls,
        document_id: UUID,
        request: SearchQueryRequest,
        candidate_pages_override: Optional[Set[int]] = None,
        plan_override: Optional[SearchPlan] = None,
        time_budget_deadline: Optional[float] = None,
        cache_scope_key: Optional[CacheScopeKey] = None,
        _record_metrics: bool = True,
        _apply_pagination: bool = True,
    ) -> SearchResponse:
        doc = repo.get_document(document_id)
        if not doc:
            raise DocumentNotFoundError(f"Document {document_id} not found.")

        t_start = time.perf_counter()
        fingerprint: Optional[str] = None
        if _apply_pagination and cache_scope_key is not None:
            base_fp = compute_request_fingerprint(request)
            doc_ver = f"{doc.get('status')}:{doc.get('total_pages')}"
            fingerprint = f"{base_fp}:{doc_ver}"
            if request.search_run_id is not None:
                cached = search_result_cache.get(request.search_run_id, cache_scope_key, fingerprint)
            else:
                cached = search_result_cache.get_by_fingerprint(cache_scope_key, fingerprint)
            if cached is not None:
                elapsed_ms = (time.perf_counter() - t_start) * 1000.0
                if _record_metrics:
                    metrics_registry.record_search(
                        mode=cached.search_type_applied,
                        scope="ACTIVE_DOC",
                        pruning_strategy="CACHE",
                        duration_ms=elapsed_ms,
                        zero_results=False,
                    )
                return _build_response_from_snapshot(cached, request, elapsed_ms)

        search_run_id = uuid4()
        plan = plan_override or QueryPlanner.plan(request)
        detected_mode = plan.effective_mode

        # 1. Database-level candidate page pruning before touching text_regions
        if candidate_pages_override is not None:
            candidate_pages: Optional[Set[int]] = set(candidate_pages_override)
            pruning_strategy = "POSTINGS"
        else:
            candidate_pages, pruning_strategy = cls._prune_single_doc_pages(document_id, plan)

        # Intersect explicit page filter BEFORE hydrating any regions
        filter_pages: Optional[Set[int]] = (
            {int(p) for p in request.filters.page_numbers}
            if (request.filters and request.filters.page_numbers)
            else None
        )
        if filter_pages is not None:
            candidate_pages = (
                (candidate_pages & filter_pages) if candidate_pages is not None else set(filter_pages)
            )

        # 2. Selectively hydrate ONLY surviving candidate pages
        if candidate_pages is not None:
            if not candidate_pages:
                active_regions_by_page: Dict[int, List[PageTextRegion]] = {}
            elif hasattr(repo, "get_regions_for_pages"):
                active_regions_by_page = repo.get_regions_for_pages(document_id, candidate_pages)
            else:
                all_pages = repo.get_regions_by_page(document_id)
                active_regions_by_page = {p: all_pages[p] for p in candidate_pages if p in all_pages}
        else:
            active_regions_by_page = repo.get_regions_by_page(document_id)

        # 3. Dispatch mode matcher
        req_src_set: Optional[Set[str]] = (
            {s.upper() for s in request.filters.source_types}
            if (request.filters and request.filters.source_types)
            else None
        )
        req_kind_set: Optional[Set[str]] = (
            {k.upper() for k in request.filters.region_kinds}
            if (request.filters and request.filters.region_kinds)
            else None
        )

        timed_out = False
        warning_codes: List[str] = []
        deadline = (
            time_budget_deadline
            if time_budget_deadline is not None
            else (time.perf_counter() + _SINGLE_DOC_REGEX_BUDGET_S)
        )

        if detected_mode == "SPEC_RANGE" and plan.spec_query is not None:
            hits = cls._execute_spec_search(
                regions_by_page=active_regions_by_page,
                spec_query=plan.spec_query,
                allowed_modes=plan.allowed_modes,
            )
        elif detected_mode in ("BOOLEAN", "PROXIMITY") and plan.boolean_ast is not None:
            hits, timed_out = cls._execute_boolean_ast_search(
                regions_by_page=active_regions_by_page,
                plan=plan,
                deadline=deadline,
            )
        elif detected_mode == "WILDCARD" and plan.wildcard_regex is not None:
            hits = cls._execute_wildcard_search(
                regions_by_page=active_regions_by_page,
                wildcard_query=plan.raw_query,
                allowed_modes=plan.allowed_modes,
                case_sensitive=plan.case_sensitive,
                compiled_wildcard=plan.wildcard_regex,
                confusion_wildcard=plan.confusion_wildcard_regex,
            )
        elif detected_mode == "REGEX" and plan.compiled_regex is not None:
            hits, timed_out = cls._execute_regex_search(
                regions_by_page=active_regions_by_page,
                regex_query=plan.raw_query,
                allowed_modes=plan.allowed_modes,
                case_sensitive=plan.case_sensitive,
                compiled_safe=plan.compiled_regex,
                deadline=deadline,
            )
        elif detected_mode == "EXACT":
            hits = cls._execute_exact_search(
                regions_by_page=active_regions_by_page,
                query=plan.raw_query,
                allowed_modes=plan.allowed_modes,
                case_sensitive=plan.case_sensitive,
            )
        elif detected_mode == "PHRASE":
            hits = cls._execute_phrase_search(
                regions_by_page=active_regions_by_page,
                phrase=plan.raw_query,
                allowed_modes=plan.allowed_modes,
                case_sensitive=plan.case_sensitive,
                include_fuzzy=plan.include_fuzzy,
                fuzzy_max_distance=plan.fuzzy_max_distance,
                phrase_re=plan.phrase_regex,
                boundary_rxs=plan.phrase_token_boundary_rxs or None,
            )
        else:
            hits = cls._execute_universal_search(
                regions_by_page=active_regions_by_page,
                query=plan.raw_query,
                allowed_modes=plan.allowed_modes,
                include_fuzzy=plan.include_fuzzy,
                case_sensitive=plan.case_sensitive,
                fuzzy_max_distance=plan.fuzzy_max_distance,
                source_types_filter=req_src_set,
                region_kinds_filter=req_kind_set,
            )

        # 4. Pre-NMS source/region filtering so overlapping WORD hits cannot drop
        #    matching OCR_WORD, TABLE_CELL, or ANNOTATION hits before filters apply.
        if req_src_set is not None or req_kind_set is not None:
            hits = cls._filter_by_source_and_kind(hits, req_src_set, req_kind_set)

        # 5. Consensus & spatial NMS (strictly preserves tier confidence ceilings)
        hits, consensus_counts = cls._fuse_and_deduplicate_hits_with_consensus(hits, query=plan.raw_query)

        # 6. Apply post-NMS attribute filters (min_confidence)
        hits = cls._apply_attribute_filters(hits, request)

        # 6. Attach provenance, compute BM25 relevance score & build real context snippets
        doc_filename = doc.get("original_filename") or doc.get("filename") or "document.pdf"
        hit_pages = {h.page_number for h in hits}
        stats = (
            repo.get_posting_df_and_stats(document_id, plan.bm25_terms, page_numbers=hit_pages)
            if (hits and hasattr(repo, "get_posting_df_and_stats"))
            else None
        )
        cls._enrich_hits(
            hits=hits,
            consensus_counts=consensus_counts,
            document_id=document_id,
            filename=doc_filename,
            regions_by_page=active_regions_by_page,
            bm25_terms=plan.bm25_terms,
            stats=stats,
            include_context=request.include_context,
            explain=request.explain,
        )

        # 7. Audit coverage status (fail-closed transparency)
        unindexed = [
            p["page_number"]
            for p in repo.get_pages(document_id)
            if p["status"] != PageStatus.INDEXED
        ]
        if timed_out:
            coverage_status = "TIMEOUT_WARNING"
            warning_codes.append("REGEX_BUDGET_HIT")
        elif unindexed:
            coverage_status = "PARTIAL_WARNING"
            warning_codes.append("PARTIAL_COVERAGE")
        else:
            coverage_status = "FULL_COVERAGE"

        # 8. Sort & compute facets over full post-NMS filtered result set
        cls._sort_hits(hits, request.sort_by, include_filename=False, query=request.query)
        total_hits = len(hits)
        facets = cls._build_facets(hits) if request.include_facets else None

        if _apply_pagination:
            page_hits, pagination, has_more = _slice_hits(hits, request)
            truncated = has_more
        else:
            page_hits = hits
            pagination = None
            has_more = False
            truncated = False

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        pages_scanned = len(active_regions_by_page)
        regions_scanned = sum(len(v) for v in active_regions_by_page.values())

        if _apply_pagination and cache_scope_key is not None and fingerprint is not None and hits:
            search_result_cache.put(
                CachedSearchSnapshot(
                    search_run_id=search_run_id,
                    scope_key=cache_scope_key,
                    fingerprint=fingerprint,
                    query_normalized=plan.canonical_query,
                    coverage_status=coverage_status,
                    unindexed_pages=list(unindexed),
                    hits=list(hits),
                    search_type_applied=detected_mode,
                    pages_scanned=pages_scanned,
                    regions_scanned=regions_scanned,
                    documents_scanned=1,
                    total_documents=1,
                    facets=facets,
                    pruning_strategy=pruning_strategy,
                    unindexed_pages_by_doc={str(document_id): list(unindexed)} if unindexed else None,
                    warning_codes=list(warning_codes),
                    document_ids={str(document_id)},
                )
            )

        zero_result_reason: Optional[str] = None
        if total_hits == 0:
            if timed_out:
                zero_result_reason = "TIMEOUT"
            elif unindexed and not active_regions_by_page:
                zero_result_reason = "NO_INDEXED_CONTENT"
            elif coverage_status == "PARTIAL_WARNING":
                zero_result_reason = "PARTIAL_COVERAGE"
            else:
                zero_result_reason = "NO_MATCH"

        if _record_metrics:
            metrics_registry.record_search(
                mode=detected_mode,
                scope="ACTIVE_DOC",
                pruning_strategy=pruning_strategy,
                duration_ms=elapsed_ms,
                zero_results=(total_hits == 0),
            )

        return SearchResponse(
            search_run_id=search_run_id,
            query_normalized=plan.canonical_query,
            total_hits=total_hits,
            coverage_status=coverage_status,
            unindexed_pages=unindexed,
            hits=page_hits,
            search_type_applied=detected_mode,
            execution_time_ms=round(elapsed_ms, 2),
            zero_result_reason=zero_result_reason,
            pages_scanned=pages_scanned,
            regions_scanned=regions_scanned,
            documents_scanned=1,
            total_documents=1,
            pagination=pagination,
            facets=facets,
            truncated=truncated,
            pruning_strategy=pruning_strategy,
            unindexed_pages_by_doc={str(document_id): unindexed} if unindexed else None,
            warning_codes=warning_codes,
        )

    @classmethod
    def execute_vault_search(
        cls,
        documents: List[dict],
        request: SearchQueryRequest,
        cache_scope_key: Optional[CacheScopeKey] = None,
    ) -> SearchResponse:
        """
        Executes multi-document vault search using single-round-trip DB pruning across
        postings, term_skeleton, SymSpell deletes, bigrams, specs, and trigrams.
        """
        t_start = time.perf_counter()
        fingerprint: Optional[str] = None
        if cache_scope_key is not None:
            import hashlib as _hl
            docs_sig = _hl.sha256(
                "|".join(
                    sorted(f"{d.get('id')}:{d.get('status')}:{d.get('total_pages')}" for d in documents)
                ).encode("utf-8")
            ).hexdigest()[:16]
            fingerprint = f"{compute_request_fingerprint(request)}:{docs_sig}"
            if request.search_run_id is not None:
                cached = search_result_cache.get(request.search_run_id, cache_scope_key, fingerprint)
            else:
                cached = search_result_cache.get_by_fingerprint(cache_scope_key, fingerprint)
            if cached is not None:
                elapsed_ms = (time.perf_counter() - t_start) * 1000.0
                metrics_registry.record_search(
                    mode=cached.search_type_applied,
                    scope="ALL_VAULT",
                    pruning_strategy="CACHE",
                    duration_ms=elapsed_ms,
                    zero_results=False,
                )
                return _build_response_from_snapshot(cached, request, elapsed_ms)

        search_run_id = uuid4()
        plan = QueryPlanner.plan(request)
        detected_mode = plan.effective_mode

        allowed_doc_filter = (
            {d for d in request.filters.document_ids}
            if (request.filters and request.filters.document_ids)
            else None
        )

        eligible_doc_ids: List[UUID] = []
        for doc in documents:
            doc_id = doc.get("id")
            if not doc_id:
                continue
            try:
                doc_uuid = doc_id if isinstance(doc_id, UUID) else UUID(str(doc_id))
            except ValueError:
                continue
            if allowed_doc_filter is not None and doc_uuid not in allowed_doc_filter:
                continue
            status_val = doc["status"].value if hasattr(doc.get("status"), "value") else str(doc.get("status"))
            if status_val in ("CANCELLED", "ERROR"):
                continue
            eligible_doc_ids.append(doc_uuid)

        vault_candidates, pruning_strategy = cls._prune_vault_pages(eligible_doc_ids, plan)
        vault_deadline = time.perf_counter() + _VAULT_REGEX_BUDGET_S

        all_hits: List[SearchHit] = []
        total_pages_scanned = 0
        total_regions_scanned = 0
        all_unindexed_pages: List[int] = []
        unindexed_by_doc: Dict[str, List[int]] = {}
        warning_codes: Set[str] = set()
        has_partial_warning = False
        timed_out_any = False
        docs_scanned = 0

        surviving_docs: List[UUID] = []
        for doc_id in eligible_doc_ids:
            if vault_candidates is not None and doc_id not in vault_candidates:
                docs_scanned += 1
                unindexed = [
                    p["page_number"]
                    for p in repo.get_pages(doc_id)
                    if p["status"] != PageStatus.INDEXED
                ]
                if unindexed:
                    all_unindexed_pages.extend(unindexed)
                    unindexed_by_doc[str(doc_id)] = unindexed
                    has_partial_warning = True
            else:
                surviving_docs.append(doc_id)

        def _search_one(doc_id: UUID) -> Optional[SearchResponse]:
            try:
                return cls.execute_search(
                    doc_id,
                    request,
                    candidate_pages_override=(
                        vault_candidates.get(doc_id) if vault_candidates is not None else None
                    ),
                    plan_override=plan,
                    time_budget_deadline=vault_deadline,
                    _record_metrics=False,
                    _apply_pagination=False,
                )
            except Exception as exc:
                logger.warning("vault_search_doc_failed", doc_id=str(doc_id), error=str(exc))
                return None

        if len(surviving_docs) >= 4:
            from concurrent.futures import ThreadPoolExecutor

            with ThreadPoolExecutor(max_workers=min(4, len(surviving_docs))) as pool:
                doc_results = list(pool.map(lambda did: (did, _search_one(did)), surviving_docs))
        else:
            doc_results = [(did, _search_one(did)) for did in surviving_docs]

        for doc_id, res in doc_results:
            if res is None:
                continue
            try:
                docs_scanned += 1
                all_hits.extend(res.hits)
                total_pages_scanned += res.pages_scanned or 0
                total_regions_scanned += res.regions_scanned or 0
                if res.unindexed_pages:
                    all_unindexed_pages.extend(res.unindexed_pages)
                    unindexed_by_doc[str(doc_id)] = res.unindexed_pages
                if res.coverage_status == "TIMEOUT_WARNING":
                    timed_out_any = True
                    has_partial_warning = True
                elif res.coverage_status != "FULL_COVERAGE":
                    has_partial_warning = True
                warning_codes.update(res.warning_codes)
            except Exception as exc:
                logger.warning("vault_search_doc_failed", doc_id=str(doc_id), error=str(exc))
                continue

        cls._sort_hits(all_hits, request.sort_by, include_filename=True, query=request.query)
        total_hits = len(all_hits)
        facets = cls._build_facets(all_hits) if request.include_facets else None

        page_hits, pagination, has_more = _slice_hits(all_hits, request)

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        zero_result_reason = None
        if total_hits == 0:
            if timed_out_any:
                zero_result_reason = "TIMEOUT"
            elif docs_scanned == 0:
                zero_result_reason = "NO_INDEXED_CONTENT"
            elif has_partial_warning:
                zero_result_reason = "PARTIAL_COVERAGE"
            else:
                zero_result_reason = "NO_MATCH"

        if timed_out_any:
            coverage_status = "TIMEOUT_WARNING"
        elif has_partial_warning or all_unindexed_pages:
            coverage_status = "PARTIAL_WARNING"
        else:
            coverage_status = "FULL_COVERAGE"

        total_docs_count = len(eligible_doc_ids) if allowed_doc_filter is not None else len(documents)
        if cache_scope_key is not None and fingerprint is not None and all_hits:
            search_result_cache.put(
                CachedSearchSnapshot(
                    search_run_id=search_run_id,
                    scope_key=cache_scope_key,
                    fingerprint=fingerprint,
                    query_normalized=plan.canonical_query,
                    coverage_status=coverage_status,
                    unindexed_pages=list(all_unindexed_pages),
                    hits=list(all_hits),
                    search_type_applied=detected_mode,
                    pages_scanned=total_pages_scanned,
                    regions_scanned=total_regions_scanned,
                    documents_scanned=docs_scanned,
                    total_documents=total_docs_count,
                    facets=facets,
                    pruning_strategy=pruning_strategy,
                    unindexed_pages_by_doc=dict(unindexed_by_doc) if unindexed_by_doc else None,
                    warning_codes=sorted(warning_codes),
                    document_ids={str(d) for d in eligible_doc_ids},
                )
            )

        metrics_registry.record_search(
            mode=detected_mode,
            scope="ALL_VAULT",
            pruning_strategy=pruning_strategy,
            duration_ms=elapsed_ms,
            zero_results=(total_hits == 0),
        )

        return SearchResponse(
            search_run_id=search_run_id,
            query_normalized=plan.canonical_query,
            total_hits=total_hits,
            coverage_status=coverage_status,
            unindexed_pages=all_unindexed_pages,
            hits=page_hits,
            search_type_applied=detected_mode,
            execution_time_ms=round(elapsed_ms, 2),
            zero_result_reason=zero_result_reason,
            pages_scanned=total_pages_scanned,
            regions_scanned=total_regions_scanned,
            documents_scanned=docs_scanned,
            total_documents=total_docs_count,
            pagination=pagination,
            facets=facets,
            truncated=has_more,
            pruning_strategy=pruning_strategy,
            unindexed_pages_by_doc=unindexed_by_doc or None,
            warning_codes=sorted(warning_codes),
        )

