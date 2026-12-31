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


class SearchService:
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
        t_start = time.perf_counter()
        fingerprint: Optional[str] = None
        if _apply_pagination and cache_scope_key is not None:
            fingerprint = compute_request_fingerprint(request)
            if request.search_run_id is not None:
                cached = search_result_cache.get(request.search_run_id, cache_scope_key, fingerprint)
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

        doc = repo.get_document(document_id)
        if not doc:
            raise DocumentNotFoundError(f"Document {document_id} not found.")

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

        if _apply_pagination and cache_scope_key is not None and fingerprint is not None and has_more:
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
    def _resolve_wildcard_candidate_map(
        cls,
        doc_ids: List[UUID],
        raw_pattern: str,
        wildcard_rx: Optional[re.Pattern[str]],
        confusion_wildcard_rx: Optional[re.Pattern[str]],
        wildcard_literals: Optional[List[str]] = None,
    ) -> Tuple[Optional[Dict[UUID, Set[int]]], str]:
        """
        Shared multi-doc wildcard pruning used by standalone WILDCARD (single-doc + vault)
        and WildcardNode leaves inside BOOLEAN/PROXIMITY ASTs.
        Never prunes away OCR lookalikes or split tokens across delimiters.
        """
        if not doc_ids:
            return {}, "SKELETON"
        if any(ch in raw_pattern for ch in " \t-_/.+="):
            return None, "FULL_SCAN"

        from pdfpack_common.search_lexicon import extract_wildcard_literals

        lits = wildcard_literals if wildcard_literals is not None else extract_wildcard_literals(
            TagNormalizer.fold_punctuation(raw_pattern).strip()
        )
        if confusion_wildcard_rx is not None:
            if len(lits) >= 2 and hasattr(repo, "get_skeleton_candidate_pages"):
                if not (hasattr(repo, "has_complete_lexicon") and repo.has_complete_lexicon(doc_ids)):
                    return None, "FULL_SCAN"
                merged_map: Optional[Dict[UUID, Set[int]]] = None
                for lit in lits:
                    sk = TagNormalizer.ocr_skeleton(lit)
                    if len(sk) < 2:
                        return None, "FULL_SCAN"
                    sr = repo.get_skeleton_candidate_pages(doc_ids, {sk})
                    if sr is None:
                        return None, "FULL_SCAN"
                    if merged_map is None:
                        merged_map = {d_u: set(ps) for d_u, ps in sr.items() if ps}
                    else:
                        for d_u in list(merged_map.keys()):
                            if d_u not in sr:
                                del merged_map[d_u]
                            else:
                                merged_map[d_u].intersection_update(sr[d_u])
                                if not merged_map[d_u]:
                                    del merged_map[d_u]
                    if not merged_map:
                        break
                return (merged_map or {}), "SKELETON"
            if hasattr(repo, "get_regex_term_candidate_pages") and wildcard_rx is not None:
                res = repo.get_regex_term_candidate_pages(doc_ids, [wildcard_rx, confusion_wildcard_rx])
                if res is not None:
                    return res, "SKELETON"
            return None, "FULL_SCAN"

        if hasattr(repo, "search_fts_literal_pages") and lits:
            res = repo.search_fts_literal_pages(doc_ids, lits, match_any=False)
            if res is not None:
                return res, "TRIGRAM"
        return None, "FULL_SCAN"

    @classmethod
    def _resolve_boolean_leaf_map(
        cls,
        doc_ids: List[UUID],
        plan: SearchPlan,
        leaf: LeafNode,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """Shared multi-doc AST leaf candidate-page resolver (zero false negatives)."""
        if not doc_ids:
            return {}
        if isinstance(leaf, SpecNode) and hasattr(repo, "get_spec_candidate_pages"):
            sq = leaf.spec
            return repo.get_spec_candidate_pages(
                doc_ids, sq.dimension.value, sq.min_value, sq.max_value, sq.inclusive_min, sq.inclusive_max
            )
        if isinstance(leaf, RegexNode) and hasattr(repo, "search_fts_literal_pages"):
            comp = plan.leaf_regexes.get(leaf.pattern)
            if comp and comp.required_literals:
                return repo.search_fts_literal_pages(
                    doc_ids, list(comp.required_literals), match_any=comp.literals_match_any
                )
            return None
        if isinstance(leaf, WildcardNode):
            wc_map, _ = cls._resolve_wildcard_candidate_map(
                doc_ids=doc_ids,
                raw_pattern=leaf.pattern,
                wildcard_rx=plan.leaf_wildcards.get(leaf.pattern),
                confusion_wildcard_rx=plan.leaf_confusion_wildcards.get(leaf.pattern),
            )
            return wc_map
        if isinstance(leaf, PhraseNode):
            toks_list = TagNormalizer.parse_phrase_tokens(leaf.text)
            toks = {t.upper() for t in toks_list}
            has_hyphen_risk = (
                MatchTier.NORMALIZED_VARIANT in plan.allowed_modes
                and any(len(t) >= 5 for t in toks_list)
            )
            if (
                not toks
                or plan.include_fuzzy
                or has_hyphen_risk
                or (not plan.case_sensitive and MatchTier.OCR_CONFUSION in plan.allowed_modes)
                or any(re.search(r'["#%+/&°\'±]', t) for t in toks)
            ):
                return None
            if len(doc_ids) == 1:
                pages = repo.get_candidate_pages(doc_ids[0], toks, match_any=False)
                return None if pages is None else ({doc_ids[0]: pages} if pages else {})
            if hasattr(repo, "get_vault_candidate_pages"):
                return repo.get_vault_candidate_pages(doc_ids, toks, match_any=False)
            return None
        if isinstance(leaf, TermNode):
            has_leaf_sym = bool(re.search(r'["#%+/&°\'±]', leaf.text))
            has_foldable_punct = bool(re.search(r"[-/'\"+\u2013\u2014\u2018\u2019\u201c\u201d\u2044]", leaf.text))
            if has_leaf_sym and plan.case_sensitive and not has_foldable_punct and not plan.include_fuzzy:
                if len(leaf.text) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                    return repo.search_fts_literal_pages(doc_ids, [leaf.text], match_any=True)
                return None
            toks = _leaf_lookup_tokens(leaf.text)
            sk_set: Optional[Set[str]] = None
            if not plan.case_sensitive and MatchTier.OCR_CONFUSION in plan.allowed_modes:
                sk = TagNormalizer.ocr_skeleton(leaf.text)
                if len(sk) >= 2:
                    sk_set = {sk}

            merged: Optional[Dict[UUID, Set[int]]] = None
            if len(doc_ids) == 1:
                base = repo.get_candidate_pages(doc_ids[0], toks, match_any=True)
                if base is None:
                    return None
                acc: Set[int] = set(base)
                if sk_set and hasattr(repo, "get_skeleton_candidate_pages"):
                    sr = repo.get_skeleton_candidate_pages(doc_ids, sk_set)
                    if sr is not None:
                        acc.update(sr.get(doc_ids[0], set()))
                merged = {doc_ids[0]: acc} if acc else {}
            elif hasattr(repo, "get_vault_candidate_pages"):
                merged = repo.get_vault_candidate_pages(
                    doc_ids,
                    toks,
                    skeleton_tokens=sk_set,
                    match_any=True,
                )
                if merged is None:
                    return None
            else:
                return None

            if has_leaf_sym and len(leaf.text) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages(doc_ids, [leaf.text], match_any=True)
                if fts is not None:
                    for d_u, pages in fts.items():
                        if pages:
                            merged.setdefault(d_u, set()).update(pages)

            if plan.include_fuzzy:
                compact_leaf = TagNormalizer.compact_suggest_term(leaf.text)
                if len(compact_leaf) >= 3:
                    if hasattr(repo, "get_fuzzy_candidate_pages"):
                        fr = repo.get_fuzzy_candidate_pages(doc_ids, {compact_leaf}, plan.fuzzy_max_distance)
                    elif hasattr(repo, "get_symspell_candidate_pages"):
                        fr = repo.get_symspell_candidate_pages(
                            doc_ids, symspell_lookup_keys(compact_leaf, plan.fuzzy_max_distance)
                        )
                    else:
                        fr = None
                    if fr is None:
                        return None
                    for d_u, pages in fr.items():
                        if pages:
                            merged.setdefault(d_u, set()).update(pages)
                else:
                    return None
            return merged
        return None

    @classmethod
    def _resolve_phrase_candidate_map(
        cls,
        doc_ids: List[UUID],
        plan: SearchPlan,
    ) -> Tuple[Optional[Dict[UUID, Set[int]]], str]:
        """
        Shared candidate-page pruning for standalone PHRASE searches (single-doc + vault).
        Preserves zero false negatives:
        - Falls back to FULL_SCAN for special symbols, fuzzy mode, or hyphen-split risk (len >= 5 with NORMALIZED_VARIANT).
        - Uses PHRASE_SKELETON intersection when OCR_CONFUSION is enabled so OCR lookalike phrases prune via DB indexes
          instead of hydrating every page. Only intersects tokens with skeleton length >= 3 (matching repo LIKE semantics).
        """
        if not doc_ids:
            return {}, "POSTINGS"
        if plan.has_special_symbols or plan.include_fuzzy:
            return None, "FULL_SCAN"
        if MatchTier.NORMALIZED_VARIANT in plan.allowed_modes and any(len(t) >= 5 for t in plan.phrase_tokens):
            return None, "FULL_SCAN"

        if not plan.case_sensitive and MatchTier.OCR_CONFUSION in plan.allowed_modes:
            if not (hasattr(repo, "get_skeleton_candidate_pages") and hasattr(repo, "has_complete_lexicon")):
                return None, "FULL_SCAN"
            indexable_tokens: List[Tuple[Set[str], Set[str]]] = []
            for raw_tok in plan.phrase_tokens:
                norm_tok = TagNormalizer.normalize_suggest_term(raw_tok)
                if len(norm_tok) < 2:
                    continue
                sk = TagNormalizer.ocr_skeleton(norm_tok)
                if len(sk) < 3:
                    continue
                tok_set: Set[str] = {raw_tok.upper(), norm_tok}
                sk_set: Set[str] = {sk}
                if not norm_tok.isascii():
                    folded = TagNormalizer.fold_diacritics(norm_tok)
                    if folded != norm_tok:
                        tok_set.add(folded)
                        f_sk = TagNormalizer.ocr_skeleton(folded)
                        if len(f_sk) >= 3:
                            sk_set.add(f_sk)
                indexable_tokens.append((tok_set, sk_set))
            if not indexable_tokens or not repo.has_complete_lexicon(doc_ids):
                return None, "FULL_SCAN"

            merged_map: Optional[Dict[UUID, Set[int]]] = None
            for tok_set, sk_set in indexable_tokens:
                tok_pages: Dict[UUID, Set[int]] = {}
                if len(doc_ids) == 1:
                    base = repo.get_candidate_pages(doc_ids[0], tok_set, match_any=True)
                    if base is None:
                        return None, "FULL_SCAN"
                    if base:
                        tok_pages[doc_ids[0]] = set(base)
                elif hasattr(repo, "get_vault_candidate_pages"):
                    base_map = repo.get_vault_candidate_pages(doc_ids, tok_set, match_any=True)
                    if base_map is None:
                        return None, "FULL_SCAN"
                    for d_u, ps in base_map.items():
                        if ps:
                            tok_pages[d_u] = set(ps)
                else:
                    return None, "FULL_SCAN"

                sk_map = repo.get_skeleton_candidate_pages(doc_ids, sk_set)
                if sk_map is None:
                    return None, "FULL_SCAN"
                for d_u, ps in sk_map.items():
                    if ps:
                        tok_pages.setdefault(d_u, set()).update(ps)

                if merged_map is None:
                    merged_map = tok_pages
                else:
                    for d_u in list(merged_map.keys()):
                        if d_u not in tok_pages:
                            del merged_map[d_u]
                        else:
                            merged_map[d_u].intersection_update(tok_pages[d_u])
                            if not merged_map[d_u]:
                                del merged_map[d_u]
                if not merged_map:
                    return {}, "PHRASE_SKELETON"
            return (merged_map or {}), "PHRASE_SKELETON"

        if plan.phrase_bigrams and hasattr(repo, "get_bigram_candidate_pages"):
            res = repo.get_bigram_candidate_pages(doc_ids, plan.phrase_bigrams)
            if res is not None:
                return res, "BIGRAM"
        if plan.lookup_tokens:
            if len(doc_ids) == 1:
                pages = repo.get_candidate_pages(doc_ids[0], plan.lookup_tokens, match_any=False)
                if pages is not None:
                    return ({doc_ids[0]: pages} if pages else {}), "POSTINGS"
            elif hasattr(repo, "get_vault_candidate_pages"):
                res = repo.get_vault_candidate_pages(doc_ids, plan.lookup_tokens, match_any=False)
                if res is not None:
                    return res, "POSTINGS"
        return None, "FULL_SCAN"

    @classmethod
    def _prune_single_doc_pages(cls, doc_id: UUID, plan: SearchPlan) -> Tuple[Optional[Set[int]], str]:
        mode = plan.effective_mode

        if mode == "SPEC_RANGE" and plan.spec_query is not None and hasattr(repo, "get_spec_candidate_pages"):
            sq = plan.spec_query
            res = repo.get_spec_candidate_pages(
                [doc_id], sq.dimension.value, sq.min_value, sq.max_value, sq.inclusive_min, sq.inclusive_max
            )
            if res is not None:
                return res.get(doc_id, set()), "SPEC_BTREE"

        if mode == "REGEX" and plan.compiled_regex is not None and hasattr(repo, "search_fts_literal_pages"):
            lits = list(plan.compiled_regex.required_literals)
            if lits:
                res = repo.search_fts_literal_pages(
                    [doc_id], lits, match_any=plan.compiled_regex.literals_match_any
                )
                if res is not None:
                    return res.get(doc_id, set()), "TRIGRAM"
            return None, "FULL_SCAN"

        if mode == "WILDCARD":
            wc_map, strat = cls._resolve_wildcard_candidate_map(
                doc_ids=[doc_id],
                raw_pattern=plan.raw_query,
                wildcard_rx=plan.wildcard_regex,
                confusion_wildcard_rx=plan.confusion_wildcard_regex,
                wildcard_literals=plan.wildcard_literals,
            )
            return (wc_map.get(doc_id, set()), strat) if wc_map is not None else (None, strat)

        if mode == "PHRASE":
            ph_map, strat = cls._resolve_phrase_candidate_map([doc_id], plan)
            return (ph_map.get(doc_id, set()), strat) if ph_map is not None else (None, strat)

        if mode in ("BOOLEAN", "PROXIMITY") and plan.boolean_ast is not None:
            pruned_map = BooleanQueryEvaluator.extract_vault_candidate_pages(
                plan.boolean_ast,
                lambda leaf: cls._resolve_boolean_leaf_map([doc_id], plan, leaf),
            )
            if pruned_map is None:
                return None, "FULL_SCAN"
            return pruned_map.get(doc_id, set()), "AST_POSTINGS"

        # Symbol queries containing +, /, ', ", -, etc. can still match OCR lookalikes or
        # foldable typographic punctuation in search_terms; keep TRIGRAM strictly for exact
        # literal-only symbol searches (no OCR confusion, no fuzzy, no foldable punctuation).
        has_foldable_punct = bool(re.search(r"[-/'\"+\u2013\u2014\u2018\u2019\u201c\u201d\u2044]", plan.raw_query))
        if plan.has_special_symbols and (
            plan.effective_mode == "EXACT"
            and not has_foldable_punct
            and not plan.include_fuzzy
        ):
            if len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages([doc_id], [plan.raw_query], match_any=True)
                if fts is not None:
                    return fts.get(doc_id, set()), "TRIGRAM"
            return None, "FULL_SCAN"

        pages_union: Set[int] = set()
        strategy = "POSTINGS"

        # When fuzzy is enabled on short tokens (< 3 chars), skip strict pruning
        if plan.include_fuzzy and not plan.symspell_keys:
            return None, "FULL_SCAN"

        # Include FTS5 trigram hits as a supplemental union for raw symbol queries (e.g. 3/4", P&ID, +24V)
        if plan.has_special_symbols and len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
            fts = repo.search_fts_literal_pages([doc_id], [plan.raw_query], match_any=True)
            if fts is not None:
                pages_union.update(fts.get(doc_id, set()))
                strategy = "TRIGRAM"

        has_lex = True
        base_pages = repo.get_candidate_pages(doc_id, plan.lookup_tokens, match_any=True)
        if base_pages is not None:
            pages_union.update(base_pages)
        else:
            has_lex = hasattr(repo, "has_complete_lexicon") and repo.has_complete_lexicon([doc_id])
            if not has_lex:
                return None, "FULL_SCAN"

        # O(log V) OCR visual confusion pruning via term_skeleton B-tree (replaces O(V) dict scan)
        if plan.skeleton_tokens and hasattr(repo, "get_skeleton_candidate_pages"):
            # Wait: avoid full-table skeleton join if base_pages already ran against cold/warm index AND only skip?
            # Query directly (uses idx_st_doc_skeleton COLLATE BINARY index -> <1ms)
            sk_res = repo.get_skeleton_candidate_pages([doc_id], plan.skeleton_tokens)
            if sk_res is not None:
                pages_union.update(sk_res.get(doc_id, set()))
                strategy = "SKELETON"

        # RapidFuzz in-memory pruning for fuzzy search (distance 1-2 + transpositions)
        if plan.include_fuzzy:
            if plan.fuzzy_compact_terms and hasattr(repo, "get_fuzzy_candidate_pages"):
                sym_res = repo.get_fuzzy_candidate_pages([doc_id], plan.fuzzy_compact_terms, plan.fuzzy_max_distance)
                if sym_res is None:
                    return None, "FULL_SCAN"
                pages_union.update(sym_res.get(doc_id, set()))
                strategy = "SYMSPELL"
            elif plan.symspell_keys and hasattr(repo, "get_symspell_candidate_pages"):
                sym_res = repo.get_symspell_candidate_pages([doc_id], plan.symspell_keys)
                if sym_res is None:
                    return None, "FULL_SCAN"
                pages_union.update(sym_res.get(doc_id, set()))
                strategy = "SYMSPELL"

        return pages_union, strategy

    @classmethod
    def _build_lookup_tokens(cls, raw_query: str) -> Set[str]:
        return _leaf_lookup_tokens(raw_query)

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
            fingerprint = compute_request_fingerprint(request)
            if request.search_run_id is not None:
                cached = search_result_cache.get(request.search_run_id, cache_scope_key, fingerprint)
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

        for doc_id in eligible_doc_ids:
            try:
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
                    continue

                res = cls.execute_search(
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
        if cache_scope_key is not None and fingerprint is not None and has_more:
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

    @classmethod
    def _prune_vault_pages(
        cls,
        doc_ids: List[UUID],
        plan: SearchPlan,
    ) -> Tuple[Optional[Dict[UUID, Set[int]]], str]:
        if not doc_ids:
            return {}, "POSTINGS"
        mode = plan.effective_mode

        if mode == "SPEC_RANGE" and plan.spec_query is not None and hasattr(repo, "get_spec_candidate_pages"):
            sq = plan.spec_query
            res = repo.get_spec_candidate_pages(
                doc_ids, sq.dimension.value, sq.min_value, sq.max_value, sq.inclusive_min, sq.inclusive_max
            )
            if res is not None:
                return res, "SPEC_BTREE"

        if mode == "REGEX" and plan.compiled_regex is not None and hasattr(repo, "search_fts_literal_pages"):
            if plan.compiled_regex.required_literals:
                res = repo.search_fts_literal_pages(
                    doc_ids, list(plan.compiled_regex.required_literals), match_any=plan.compiled_regex.literals_match_any
                )
                if res is not None:
                    return res, "TRIGRAM"
            return None, "FULL_SCAN"

        if mode == "WILDCARD":
            return cls._resolve_wildcard_candidate_map(
                doc_ids=doc_ids,
                raw_pattern=plan.raw_query,
                wildcard_rx=plan.wildcard_regex,
                confusion_wildcard_rx=plan.confusion_wildcard_regex,
                wildcard_literals=plan.wildcard_literals,
            )

        if mode == "PHRASE":
            return cls._resolve_phrase_candidate_map(doc_ids, plan)

        if mode in ("BOOLEAN", "PROXIMITY") and plan.boolean_ast is not None:
            pruned_map = BooleanQueryEvaluator.extract_vault_candidate_pages(
                plan.boolean_ast,
                lambda leaf: cls._resolve_boolean_leaf_map(doc_ids, plan, leaf),
            )
            if pruned_map is None:
                return None, "PER_DOC_AST"
            return pruned_map, "AST_POSTINGS"

        has_foldable_punct = bool(re.search(r"[-/'\"+\u2013\u2014\u2018\u2019\u201c\u201d\u2044]", plan.raw_query))
        if plan.has_special_symbols and (
            plan.effective_mode == "EXACT"
            and not has_foldable_punct
            and not plan.include_fuzzy
        ):
            if len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages(doc_ids, [plan.raw_query], match_any=True)
                if fts is not None:
                    return fts, "TRIGRAM"
            return None, "FULL_SCAN"

        if plan.include_fuzzy and not plan.symspell_keys:
            return None, "FULL_SCAN"

        if hasattr(repo, "get_vault_candidate_pages"):
            merged: Optional[Dict[UUID, Set[int]]] = repo.get_vault_candidate_pages(
                doc_ids,
                plan.lookup_tokens,
                skeleton_tokens=(plan.skeleton_tokens or None),
                match_any=True,
            )
            if merged is None:
                return None, "FULL_SCAN"
            strategy = "SKELETON" if plan.skeleton_tokens else "POSTINGS"
            if plan.has_special_symbols and len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages(doc_ids, [plan.raw_query], match_any=True)
                if fts is not None:
                    for d_u, pages in fts.items():
                        merged.setdefault(d_u, set()).update(pages)
            if plan.include_fuzzy:
                if plan.fuzzy_compact_terms and hasattr(repo, "get_fuzzy_candidate_pages"):
                    sym = repo.get_fuzzy_candidate_pages(doc_ids, plan.fuzzy_compact_terms, plan.fuzzy_max_distance)
                    if sym is None:
                        return None, "FULL_SCAN"
                    for d_u, pages in sym.items():
                        merged.setdefault(d_u, set()).update(pages)
                    strategy = "SYMSPELL"
                elif plan.symspell_keys and hasattr(repo, "get_symspell_candidate_pages"):
                    sym = repo.get_symspell_candidate_pages(doc_ids, plan.symspell_keys)
                    if sym is None:
                        return None, "FULL_SCAN"
                    for d_u, pages in sym.items():
                        merged.setdefault(d_u, set()).update(pages)
                    strategy = "SYMSPELL"
            return merged, strategy

        return None, "FULL_SCAN"

    # --------------------------------------------------------------------------
    # Mode Matchers
    # --------------------------------------------------------------------------

    @classmethod
    def _execute_exact_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        clean_q = TagNormalizer.fold_punctuation(query).strip()
        exact_rx = TagNormalizer.build_exact_word_regex(clean_q, case_sensitive=case_sensitive)
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            for region in regions:
                raw_folded = TagNormalizer.fold_punctuation(region.raw_text or "")
                matches = list(exact_rx.finditer(raw_folded))
                if not matches:
                    continue
                is_native = region.source_type.upper() == "NATIVE"
                tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue
                conf = MatchTierConfidence.EXACT_NATIVE if is_native else MatchTierConfidence.EXACT_OCR
                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")
                for match in matches:
                    span = match.group(0)
                    display_match = (
                        region.raw_text
                        if (len(matches) == 1 and not is_composite and len(region.raw_text) <= len(span) + 8)
                        else span
                    )
                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=display_match,
                            confidence=conf,
                            bbox=region.bbox,
                            context_snippet="",
                            source_type="NATIVE" if is_native else "OCR",
                            region_kind=region.region_kind,
                            edit_distance=0,
                        )
                    )
        return hits

    @classmethod
    def _execute_spec_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        spec_query: SpecQuery,
        allowed_modes: Set[MatchTier],
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            reg_by_id = {str(r.id): r for r in regions}
            records = extract_spec_records_from_page(regions, {str(r.page_id): p_num for r in regions})
            for rec in records:
                if rec.dimension != spec_query.dimension:
                    continue
                val = rec.canonical_value
                if spec_query.min_value is not None:
                    if spec_query.inclusive_min and val < spec_query.min_value:
                        continue
                    if not spec_query.inclusive_min and val <= spec_query.min_value:
                        continue
                if spec_query.max_value is not None:
                    if spec_query.inclusive_max and val > spec_query.max_value:
                        continue
                    if not spec_query.inclusive_max and val >= spec_query.max_value:
                        continue
                reg = reg_by_id.get(rec.region_id)
                if reg is None:
                    continue
                is_native = reg.source_type.upper() == "NATIVE"
                tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue
                conf = (
                    MatchTierConfidence.EXACT_NATIVE
                    if tier == MatchTier.EXACT_NATIVE
                    else MatchTierConfidence.EXACT_OCR
                )
                hits.append(
                    SearchHit(
                        page_number=p_num,
                        match_tier=tier,
                        matched_text=rec.raw_text,
                        confidence=conf,
                        bbox=reg.bbox,
                        context_snippet="",
                        source_type="NATIVE" if is_native else "OCR",
                        region_kind=reg.region_kind,
                        matched_spec=format_spec_badge(
                            SpecDimension(rec.dimension.value), rec.canonical_value, rec.raw_unit, rec.raw_text
                        ),
                    )
                )
        return hits

    @classmethod
    def _execute_universal_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        include_fuzzy: bool,
        case_sensitive: bool = False,
        fuzzy_max_distance: int = 1,
        source_types_filter: Optional[Set[str]] = None,
        region_kinds_filter: Optional[Set[str]] = None,
    ) -> List[SearchHit]:
        clean_q = query.strip()
        tokens = clean_q.split()
        eff_fuzzy_max = max(1, min(2, fuzzy_max_distance))

        universal_regex = TagNormalizer.build_universal_regex(clean_q, case_sensitive=case_sensitive)
        strict_tag_regex = TagNormalizer.build_strict_boundary_regex(clean_q, case_sensitive=case_sensitive)
        confusion_regex = None
        if not case_sensitive and (MatchTier.OCR_CONFUSION in allowed_modes or include_fuzzy):
            confusion_regex = TagNormalizer.build_confusion_universal_regex(clean_q)
        diacritic_regex = None
        query_has_diacritics = False
        if not case_sensitive and MatchTier.NORMALIZED_VARIANT in allowed_modes:
            q_folded_punct = TagNormalizer.fold_punctuation(clean_q)
            q_folded_diac = TagNormalizer.fold_diacritics(q_folded_punct)
            query_has_diacritics = (q_folded_diac != q_folded_punct)
            if q_folded_diac:
                diacritic_regex = TagNormalizer.build_universal_regex(q_folded_diac, case_sensitive=False)

        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            page_hits: List[SearchHit] = []

            # 1. Spatial Phrase matching across adjacent word regions
            if len(tokens) > 1:
                page_hits.extend(
                    PhraseMatcher.find_phrase_hits_on_page(
                        page_number=p_num,
                        regions=regions,
                        phrase_query=clean_q,
                        allowed_modes=allowed_modes,
                        case_sensitive=case_sensitive,
                        include_fuzzy=include_fuzzy,
                        fuzzy_max_distance=eff_fuzzy_max,
                    )
                )
            elif len(clean_q) >= 5:
                # Single-word hyphenated line-break check only (e.g. FEED- / WATER)
                page_hits.extend(
                    PhraseMatcher.find_phrase_hits_on_page(
                        page_number=p_num,
                        regions=regions,
                        phrase_query=clean_q,
                        allowed_modes=allowed_modes,
                        case_sensitive=case_sensitive,
                        single_word_hyphen_only=True,
                    )
                )

            # 2. Multi-part (2-4) ISA-5.1 stacked/rotated bubble tag matching
            page_hits.extend(
                PhraseMatcher.find_stacked_bubble_hits_on_page(
                    page_number=p_num,
                    regions=regions,
                    tag_query=clean_q,
                    allowed_modes=allowed_modes,
                    case_sensitive=case_sensitive,
                )
            )

            # 3. Single-region matching (finditer ensures multiple hits in one region are never dropped)
            q_cmp = clean_q if case_sensitive else clean_q.upper()
            q_compact = (
                re.sub(r"[\s\-_/.]+", "", q_cmp)
                if case_sensitive
                else TagNormalizer.compact_suggest_term(q_cmp)
            )
            for region in regions:
                target_str = region.raw_text or ""
                target_folded = TagNormalizer.fold_punctuation(target_str)
                target_norm = TagNormalizer.fold_punctuation(region.normalized_text or "")
                is_native = region.source_type.upper() == "NATIVE"
                source_label = "NATIVE" if is_native else "OCR"
                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")

                region_matches: List[Tuple[int, int, str, bool]] = []
                matched_spans: Set[Tuple[int, int]] = set()

                for rx in (universal_regex, strict_tag_regex):
                    found = list(rx.finditer(target_folded))
                    if not found and not case_sensitive and target_norm:
                        found = list(rx.finditer(target_norm))
                    if found:
                        for m in found:
                            span_key = (m.start(), m.end())
                            if span_key not in matched_spans:
                                matched_spans.add(span_key)
                                region_matches.append((m.start(), m.end(), m.group(0), False))
                        break

                # For composite regions, also catch OCR lookalike hits at distinct spans
                if confusion_regex and (not region_matches or is_composite):
                    c_found = list(confusion_regex.finditer(target_folded))
                    if not c_found and not case_sensitive and target_norm:
                        c_found = list(confusion_regex.finditer(target_norm))
                    for m in c_found:
                        span_key = (m.start(), m.end())
                        overlaps_exact = any(
                            not (span_key[1] <= s0 or span_key[0] >= s1)
                            for s0, s1, _, is_c in region_matches
                            if not is_c
                        )
                        if not overlaps_exact and span_key not in matched_spans:
                            matched_spans.add(span_key)
                            region_matches.append((m.start(), m.end(), m.group(0), True))

                if not region_matches:
                    t_cmp = target_folded if case_sensitive else target_folded.upper()
                    if q_cmp and q_cmp in t_cmp:
                        start_pos = 0
                        while True:
                            idx = t_cmp.find(q_cmp, start_pos)
                            if idx < 0:
                                break
                            end_idx = idx + len(q_cmp)
                            valid_before = idx == 0 or not t_cmp[idx - 1].isalnum()
                            valid_after = end_idx == len(t_cmp) or not t_cmp[end_idx].isalnum()
                            if valid_before and valid_after:
                                region_matches.append((idx, end_idx, target_folded[idx:end_idx], False))
                            start_pos = end_idx

                if not region_matches and diacritic_regex is not None and (query_has_diacritics or not target_folded.isascii()):
                    t_diac, orig_starts, orig_ends = TagNormalizer.fold_diacritics_with_offsets(target_str)
                    if t_diac and orig_starts:
                        for m in diacritic_regex.finditer(t_diac):
                            ms, me = m.start(), m.end()
                            if ms < len(orig_starts) and me > 0 and me - 1 < len(orig_ends):
                                os0 = orig_starts[ms]
                                oe0 = orig_ends[me - 1]
                                span_key = (os0, oe0)
                                if span_key not in matched_spans:
                                    matched_spans.add(span_key)
                                    region_matches.append((os0, oe0, target_str[os0:oe0], False))

                if region_matches:
                    single_atomic = len(region_matches) == 1 and not is_composite
                    for _s0, _s1, matched_text, is_confusion in region_matches:
                        if is_confusion:
                            tier = MatchTier.OCR_CONFUSION
                            conf = MatchTierConfidence.OCR_CONFUSION
                            edit_d = 0
                        else:
                            detailed = MatchClassifier.classify_detailed(
                                query=clean_q,
                                matched_text=matched_text,
                                source_type=source_label,
                                max_fuzzy_distance=eff_fuzzy_max,
                                case_sensitive=case_sensitive,
                            )
                            if detailed:
                                tier, conf, edit_d = detailed
                            else:
                                m_cmp = matched_text if case_sensitive else matched_text.upper()
                                if q_cmp == m_cmp:
                                    tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                                    conf = MatchTierConfidence.EXACT_NATIVE if is_native else MatchTierConfidence.EXACT_OCR
                                else:
                                    tier = MatchTier.NORMALIZED_VARIANT
                                    conf = MatchTierConfidence.NORMALIZED_VARIANT
                                edit_d = 0

                        if tier in allowed_modes:
                            page_hits.append(
                                SearchHit(
                                    page_number=p_num,
                                    match_tier=tier,
                                    matched_text=(
                                        target_str
                                        if (single_atomic and len(target_str) <= len(matched_text) + 12)
                                        else matched_text
                                    ),
                                    confidence=round(conf, 2),
                                    bbox=region.bbox,
                                    context_snippet="",
                                    source_type=source_label,
                                    region_kind=region.region_kind,
                                    edit_distance=edit_d,
                                )
                            )
                elif include_fuzzy and MatchTier.FUZZY_CANDIDATE in allowed_modes:
                    best_d: Optional[int] = None
                    t_cmp = target_str if case_sensitive else target_str.upper()
                    t_compact = (
                        re.sub(r"[\s\-_/.]+", "", t_cmp)
                        if case_sensitive
                        else TagNormalizer.compact_suggest_term(t_cmp)
                    )
                    if len(q_compact) >= 3:
                        token_max = 1 if len(q_compact) <= 4 else eff_fuzzy_max
                        if abs(len(t_compact) - len(q_compact)) <= token_max:
                            d = damerau_levenshtein_distance(q_compact, t_compact, max_dist=token_max)
                            if d <= token_max:
                                best_d = d
                        if best_d is None and any(ch in t_cmp for ch in (" ", "\t", "-", "_", "/", "=")):
                            for tok in re.split(r"[\s,;()\[\]{}\-_/=]+", t_cmp):
                                tc = (
                                    re.sub(r"[\s\-_/.]+", "", tok)
                                    if case_sensitive
                                    else TagNormalizer.compact_suggest_term(tok)
                                )
                                if not tc or abs(len(tc) - len(q_compact)) > token_max:
                                    continue
                                d = damerau_levenshtein_distance(q_compact, tc, max_dist=token_max)
                                if d <= token_max and (best_d is None or d < best_d):
                                    best_d = d
                    if best_d is not None:
                        conf = (
                            MatchTierConfidence.FUZZY_CANDIDATE
                            if best_d <= 1
                            else MatchTierConfidence.FUZZY_DISTANCE_2
                        )
                        page_hits.append(
                            SearchHit(
                                page_number=p_num,
                                match_tier=MatchTier.FUZZY_CANDIDATE,
                                matched_text=target_str,
                                confidence=conf,
                                bbox=region.bbox,
                                context_snippet="",
                                source_type=source_label,
                                region_kind=region.region_kind,
                                edit_distance=best_d,
                            )
                        )

            # 4. Split-token horizontal reassembly for OCR/CAD-split tags (e.g. 'NA0331' + '/U16/001')
            if len(tokens) == 1 and any(ch in clean_q for ch in "-_/.") or (
                len(tokens) == 1 and len(clean_q) >= 4
            ):
                page_hits.extend(
                    cls._find_split_token_pattern_hits(
                        page_number=p_num,
                        regions=regions,
                        primary_rx=universal_regex,
                        confusion_rx=confusion_regex,
                        allowed_modes=allowed_modes,
                        is_wildcard=False,
                    )
                )

            if source_types_filter is not None or region_kinds_filter is not None:
                page_hits = cls._filter_by_source_and_kind(
                    page_hits, source_types_filter, region_kinds_filter
                )
            deduped, _counts = cls._fuse_and_deduplicate_hits_with_consensus(page_hits, query=clean_q)
            hits.extend(deduped)

        return hits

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
    _execute_tag_search = _execute_universal_search

    @classmethod
    def _execute_phrase_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        phrase: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
        include_fuzzy: bool = False,
        fuzzy_max_distance: int = 1,
        phrase_re: Optional[re.Pattern[str]] = None,
        boundary_rxs: Optional[List[re.Pattern[str]]] = None,
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            hits.extend(
                PhraseMatcher.find_phrase_hits_on_page(
                    page_number=p_num,
                    regions=regions,
                    phrase_query=phrase,
                    allowed_modes=allowed_modes,
                    case_sensitive=case_sensitive,
                    include_fuzzy=include_fuzzy,
                    fuzzy_max_distance=fuzzy_max_distance,
                    phrase_re=phrase_re,
                    boundary_rxs=boundary_rxs,
                )
            )
        return hits

    @classmethod
    def _find_split_token_pattern_hits(
        cls,
        *,
        page_number: int,
        regions: List[PageTextRegion],
        primary_rx: re.Pattern[str],
        confusion_rx: Optional[re.Pattern[str]],
        allowed_modes: Set[MatchTier],
        is_wildcard: bool = False,
    ) -> List[SearchHit]:
        """
        Reassembles tightly adjacent horizontal atomic tokens (2-4 tokens) on the same
        baseline so OCR/CAD-split drawing numbers (e.g. 'NA0331' + '/U16/001',
        'NAO331/' + 'U16/001', 'NA0331' + '/' + 'U16' + '/' + '001') still match.
        Only emits hits whose match genuinely crosses a token boundary.
        """
        from pdfpack_common.models import BoundingBox

        atomic = [
            r
            for r in regions
            if r.region_kind not in ("BLOCK", "TABLE_ROW", "TABLE_CELL", "BUBBLE")
            and (r.raw_text or "").strip()
        ]
        if len(atomic) < 2:
            return []

        # Group into horizontal baselines
        ordered = sorted(atomic, key=lambda r: (-(r.bbox.y + r.bbox.height / 2.0), r.bbox.x))
        lines: List[List[PageTextRegion]] = []
        for reg in ordered:
            cy = reg.bbox.y + reg.bbox.height / 2.0
            placed = False
            if lines:
                last = lines[-1][-1]
                last_cy = last.bbox.y + last.bbox.height / 2.0
                max_h = max(reg.bbox.height, last.bbox.height, 4.0)
                if abs(cy - last_cy) <= max_h * 0.65:
                    lines[-1].append(reg)
                    placed = True
            if not placed:
                lines.append([reg])

        hits: List[SearchHit] = []
        seen_keys: Set[Tuple[str, float, float]] = set()
        for line in lines:
            line.sort(key=lambda r: r.bbox.x)
            n = len(line)
            for i in range(n):
                chain = [line[i]]
                parts_folded = [TagNormalizer.fold_punctuation((line[i].raw_text or "").strip())]
                offsets: List[Tuple[int, int]] = [(0, len(parts_folded[0]))]
                joined = parts_folded[0]
                for j in range(i + 1, min(i + 4, n)):
                    prev = chain[-1]
                    curr = line[j]
                    max_h = max(prev.bbox.height, curr.bbox.height, 4.0)
                    gap_x = curr.bbox.x - (prev.bbox.x + prev.bbox.width)
                    if not (-max_h * 0.4 <= gap_x <= max_h * 1.4):
                        break
                    prev_txt = parts_folded[-1]
                    curr_txt = TagNormalizer.fold_punctuation((curr.raw_text or "").strip())
                    if not curr_txt:
                        break
                    # Require a true delimiter-boundary split so two distinct adjacent tags
                    # (e.g. 'VALVE-1-0' and 'VALVE-1-1') are NEVER merged together.
                    is_delimiter_split = (
                        prev_txt[-1] in "-_/."
                        or curr_txt[0] in "-_/."
                    )
                    if not is_delimiter_split:
                        break
                    chain.append(curr)
                    parts_folded.append(curr_txt)
                    start_off = len(joined)
                    joined += curr_txt
                    offsets.append((start_off, len(joined)))
                    if len(joined) > 64:
                        break

                    # Only accept when joined form contains a tag delimiter or crosses into a continuation
                    if not any(ch in joined for ch in "-_/."):
                        continue

                    m = primary_rx.search(joined)
                    is_conf = False
                    if not m and confusion_rx is not None:
                        m = confusion_rx.search(joined)
                        if m:
                            is_conf = True
                    if not m:
                        continue

                    # Require match to span at least 2 distinct tokens (avoid duplicating single-token hits)
                    ms, me = m.start(), m.end()
                    touched_tokens = sum(1 for os0, oe0 in offsets if oe0 > ms and os0 < me)
                    if touched_tokens < 2:
                        continue

                    used_regs = [chain[k] for k, (os0, oe0) in enumerate(offsets) if oe0 > ms and os0 < me]
                    all_native = all(r.source_type.upper() == "NATIVE" for r in used_regs)
                    if is_conf:
                        tier = MatchTier.OCR_CONFUSION
                        conf = MatchTierConfidence.OCR_CONFUSION
                    else:
                        tier = MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                        conf = (
                            0.95
                            if (is_wildcard and all_native)
                            else (0.90 if is_wildcard else (MatchTierConfidence.EXACT_NATIVE if all_native else MatchTierConfidence.EXACT_OCR))
                        )
                    if tier not in allowed_modes:
                        continue

                    min_x = min(r.bbox.x for r in used_regs)
                    min_y = min(r.bbox.y for r in used_regs)
                    max_x = max(r.bbox.x + r.bbox.width for r in used_regs)
                    max_y = max(r.bbox.y + r.bbox.height for r in used_regs)
                    span = m.group(0)
                    dedup_key = (span.upper(), round(min_x, 1), round(min_y, 1))
                    if dedup_key in seen_keys:
                        continue
                    seen_keys.add(dedup_key)

                    hits.append(
                        SearchHit(
                            page_number=page_number,
                            match_tier=tier,
                            matched_text=span,
                            confidence=round(conf, 2),
                            bbox=BoundingBox(
                                x=round(min_x, 2),
                                y=round(min_y, 2),
                                width=round(max(0.1, max_x - min_x), 2),
                                height=round(max(0.1, max_y - min_y), 2),
                            ),
                            context_snippet="",
                            source_type="NATIVE" if all_native else "OCR",
                            region_kind="TAG_STITCHED",
                        )
                    )
        return hits

    @classmethod
    def _execute_wildcard_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        wildcard_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
        compiled_wildcard: Optional[re.Pattern[str]] = None,
        confusion_wildcard: Optional[re.Pattern[str]] = None,
    ) -> List[SearchHit]:
        folded_q = TagNormalizer.fold_punctuation(wildcard_query).strip()
        wildcard_regex = compiled_wildcard or TagNormalizer.build_wildcard_regex(
            folded_q, case_sensitive=case_sensitive
        )
        eff_confusion_rx = confusion_wildcard
        if eff_confusion_rx is None and not case_sensitive and MatchTier.OCR_CONFUSION in allowed_modes:
            eff_confusion_rx = TagNormalizer.build_confusion_wildcard_regex(folded_q)

        hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            for region in regions:
                target_str = region.raw_text or ""
                target_folded = TagNormalizer.fold_punctuation(target_str)
                target_norm = TagNormalizer.fold_punctuation(region.normalized_text or "")
                is_native = region.source_type.upper() == "NATIVE"
                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")

                exact_matches = list(wildcard_regex.finditer(target_folded))
                if not exact_matches and not case_sensitive and target_norm:
                    exact_matches = list(wildcard_regex.finditer(target_norm))

                emitted: List[Tuple[int, int, str, bool]] = [
                    (m.start(), m.end(), m.group(0), False) for m in exact_matches
                ]

                if eff_confusion_rx is not None and (not emitted or is_composite):
                    conf_matches = list(eff_confusion_rx.finditer(target_folded))
                    if not conf_matches and not case_sensitive and target_norm:
                        conf_matches = list(eff_confusion_rx.finditer(target_norm))
                    for m in conf_matches:
                        ms, me = m.start(), m.end()
                        overlaps_exact = any(
                            not (me <= s0 or ms >= s1) for s0, s1, _, is_c in emitted if not is_c
                        )
                        if not overlaps_exact:
                            emitted.append((ms, me, m.group(0), True))

                if not emitted:
                    continue

                single_atomic = len(emitted) == 1 and not is_composite
                for _s0, _s1, span, is_conf in emitted:
                    if is_conf:
                        tier = MatchTier.OCR_CONFUSION
                        conf = MatchTierConfidence.OCR_CONFUSION
                    else:
                        tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                        conf = 0.95 if is_native else 0.90
                    if tier not in allowed_modes:
                        continue

                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=(
                                target_str
                                if (single_atomic and len(target_str) <= len(span) + 12)
                                else span
                            ),
                            confidence=round(conf, 2),
                            bbox=region.bbox,
                            context_snippet="",
                            source_type="NATIVE" if is_native else "OCR",
                            region_kind=region.region_kind,
                        )
                    )

            # Reassemble OCR/CAD-split compound drawing numbers & tags across adjacent tokens
            hits.extend(
                cls._find_split_token_pattern_hits(
                    page_number=p_num,
                    regions=regions,
                    primary_rx=wildcard_regex,
                    confusion_rx=eff_confusion_rx,
                    allowed_modes=allowed_modes,
                    is_wildcard=True,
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
        compiled_safe: Optional[CompiledSafeRegex] = None,
        deadline: Optional[float] = None,
    ) -> Tuple[List[SearchHit], bool]:
        if compiled_safe is not None:
            pattern = compiled_safe.pattern
        else:
            # Propagates RegexValidationError (never swallows invalid/ReDoS syntax)
            pattern = TagNormalizer.build_regex_pattern(regex_query, case_sensitive=case_sensitive)

        hits: List[SearchHit] = []
        eff_deadline = deadline if deadline is not None else (time.perf_counter() + _SINGLE_DOC_REGEX_BUDGET_S)
        timed_out = False

        for p_num, regions in regions_by_page.items():
            if time.perf_counter() > eff_deadline:
                timed_out = True
                logger.warning("regex_search_budget_exceeded", page=p_num)
                break

            for region in regions:
                if time.perf_counter() > eff_deadline:
                    timed_out = True
                    logger.warning("regex_search_budget_exceeded", page=p_num)
                    break

                raw_slice = TagNormalizer.fold_punctuation(region.raw_text or "")[:MAX_REGEX_REGION_CHARS]
                matches = list(pattern.finditer(raw_slice))
                if not matches and not case_sensitive and region.normalized_text:
                    norm_slice = TagNormalizer.fold_punctuation(region.normalized_text)[:MAX_REGEX_REGION_CHARS]
                    matches = list(pattern.finditer(norm_slice))
                if not matches:
                    continue

                is_native = region.source_type.upper() == "NATIVE"
                tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue

                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")
                single_atomic = len(matches) == 1 and not is_composite
                conf = 0.95 if is_native else 0.90
                for match in matches:
                    span = match.group(0)
                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=(
                                raw_slice
                                if (single_atomic and len(raw_slice) <= len(span) + 12)
                                else span
                            ),
                            confidence=round(conf, 2),
                            bbox=region.bbox,
                            context_snippet="",
                            source_type="NATIVE" if is_native else "OCR",
                            region_kind=region.region_kind,
                        )
                    )

        return hits, timed_out

    @classmethod
    def _execute_boolean_ast_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        plan: SearchPlan,
        deadline: float,
    ) -> Tuple[List[SearchHit], bool]:
        assert plan.boolean_ast is not None
        all_hits: List[SearchHit] = []
        timed_out = False

        for p_num, regions in regions_by_page.items():
            if time.perf_counter() > deadline:
                timed_out = True
                break

            def leaf_getter(
                leaf: LeafNode,
                page_n: int,
                page_regions: List[PageTextRegion] = regions,
            ) -> List[SearchHit]:
                nonlocal timed_out
                if isinstance(leaf, PhraseNode):
                    return PhraseMatcher.find_phrase_hits_on_page(
                        page_number=page_n,
                        regions=page_regions,
                        phrase_query=leaf.text,
                        allowed_modes=plan.allowed_modes,
                        case_sensitive=plan.case_sensitive,
                        include_fuzzy=plan.include_fuzzy,
                        fuzzy_max_distance=plan.fuzzy_max_distance,
                    )
                if isinstance(leaf, WildcardNode):
                    return cls._execute_wildcard_search(
                        regions_by_page={page_n: page_regions},
                        wildcard_query=leaf.pattern,
                        allowed_modes=plan.allowed_modes,
                        case_sensitive=plan.case_sensitive,
                        compiled_wildcard=plan.leaf_wildcards.get(leaf.pattern),
                        confusion_wildcard=plan.leaf_confusion_wildcards.get(leaf.pattern),
                    )
                if isinstance(leaf, RegexNode):
                    r_hits, r_to = cls._execute_regex_search(
                        regions_by_page={page_n: page_regions},
                        regex_query=leaf.pattern,
                        allowed_modes=plan.allowed_modes,
                        case_sensitive=plan.case_sensitive,
                        compiled_safe=plan.leaf_regexes.get(leaf.pattern),
                        deadline=deadline,
                    )
                    if r_to:
                        timed_out = True
                    return r_hits
                if isinstance(leaf, SpecNode):
                    return cls._execute_spec_search(
                        regions_by_page={page_n: page_regions},
                        spec_query=leaf.spec,
                        allowed_modes=plan.allowed_modes,
                    )
                if isinstance(leaf, TermNode):
                    return cls._execute_universal_search(
                        regions_by_page={page_n: page_regions},
                        query=leaf.text,
                        allowed_modes=plan.allowed_modes,
                        include_fuzzy=plan.include_fuzzy,
                        case_sensitive=plan.case_sensitive,
                        fuzzy_max_distance=plan.fuzzy_max_distance,
                    )
                return []

            page_hits = BooleanQueryEvaluator.evaluate_ast_on_page(
                page_number=p_num,
                node=plan.boolean_ast,
                leaf_hit_getter=leaf_getter,
                proximity_metric="EDGE" if plan.proximity_metric == "EDGE" else "CENTER",
            )
            all_hits.extend(page_hits)

        return all_hits, timed_out

    # --------------------------------------------------------------------------
    # Enrichment, Filtering, Facets & Sorting
    # --------------------------------------------------------------------------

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
                snippet, offsets = build_context_snippet(h.bbox, h.matched_text, page_regs)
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
