"""
Query planning and boundary validation for PDFpack SearchService.
Parses, validates, and pre-compiles regexes, Boolean ASTs, wildcards, specs,
SymSpell delete keys, and phrase bigrams ONCE per request before scanning pages.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import List, Optional, Set

from pdfpack_common.boolean_eval import (
    BooleanExpr,
    BooleanQueryEvaluator,
    RegexNode,
    WildcardNode,
)
from pdfpack_common.fuzzy import symspell_lookup_keys
from pdfpack_common.models import MatchTier, SearchQueryRequest, SearchType
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.phrase_matcher import compile_phrase_patterns
from pdfpack_common.regex_utils import CompiledSafeRegex, compile_safe_regex
from pdfpack_common.search_errors import QuerySyntaxError
from pdfpack_common.search_lexicon import extract_wildcard_literals
from pdfpack_common.spec_units import SpecQuery, parse_spec_query


@dataclass
class SearchPlan:
    raw_query: str
    effective_mode: str          # EXACT | WORD | TAG | NUMBER | SPEC / SYMBOL | PHRASE | BOOLEAN | PROXIMITY | WILDCARD | REGEX | FUZZY | SPEC_RANGE
    canonical_query: str
    allowed_modes: Set[MatchTier]
    include_fuzzy: bool
    fuzzy_max_distance: int
    case_sensitive: bool
    proximity_distance: Optional[float]
    proximity_metric: str
    compiled_regex: Optional[CompiledSafeRegex] = None
    wildcard_regex: Optional[re.Pattern[str]] = None
    confusion_wildcard_regex: Optional[re.Pattern[str]] = None
    wildcard_literals: List[str] = field(default_factory=list)
    boolean_ast: Optional[BooleanExpr] = None
    leaf_regexes: dict[str, CompiledSafeRegex] = field(default_factory=dict)
    leaf_wildcards: dict[str, re.Pattern[str]] = field(default_factory=dict)
    leaf_confusion_wildcards: dict[str, re.Pattern[str]] = field(default_factory=dict)
    spec_query: Optional[SpecQuery] = None
    symspell_keys: Set[str] = field(default_factory=set)
    fuzzy_compact_terms: Set[str] = field(default_factory=set)
    phrase_tokens: List[str] = field(default_factory=list)
    phrase_bigrams: List[str] = field(default_factory=list)
    phrase_regex: Optional[re.Pattern[str]] = None
    phrase_token_boundary_rxs: List[re.Pattern[str]] = field(default_factory=list)
    lookup_tokens: Set[str] = field(default_factory=set)
    skeleton_tokens: Set[str] = field(default_factory=set)
    bm25_terms: Set[str] = field(default_factory=set)
    has_special_symbols: bool = False


def build_lookup_tokens(raw_query: str) -> Set[str]:
    """Builds normalized lookup tokens & tag permutations for posting-list pruning."""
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
    # Include diacritic-folded variants so accented queries (e.g. 'café') also hit ASCII indexed terms
    if not raw_query.isascii():
        folded_q = TagNormalizer.fold_diacritics(raw_query)
        if folded_q != raw_query:
            lookup_tokens.add(folded_q)
            lookup_tokens.add(folded_q.upper())
            norm_folded = TagNormalizer.normalize_text(folded_q)
            if norm_folded:
                lookup_tokens.add(norm_folded)
                for part in re.split(r"[\s\-_/.]+", norm_folded):
                    if len(part) >= 2:
                        lookup_tokens.add(part)
    return {t.upper().strip() for t in lookup_tokens if t and t.strip()}


def _build_phrase_bigrams(tokens: List[str]) -> List[str]:
    cleaned = [TagNormalizer.normalize_suggest_term(t) for t in tokens]
    cleaned = [t for t in cleaned if t]
    out: List[str] = []
    for i in range(len(cleaned) - 1):
        if cleaned[i] != cleaned[i + 1]:
            pair = f"{cleaned[i]} {cleaned[i + 1]}"
            if len(pair) <= 64:
                out.append(pair)
    return out


class QueryPlanner:
    """Validates and compiles a SearchQueryRequest into an immutable execution SearchPlan."""

    @classmethod
    def plan(cls, request: SearchQueryRequest) -> SearchPlan:
        raw_query = request.query.strip()
        if not raw_query:
            raise QuerySyntaxError("QUERY_SYNTAX_ERROR", "Search query cannot be empty.")

        classified_type = TagNormalizer.classify_query_type(raw_query)
        detailed_type = TagNormalizer.classify_query_mode_detail(raw_query)

        if request.search_type == SearchType.AUTO:
            effective_mode = detailed_type
        else:
            effective_mode = request.search_type.value

        allowed_modes = set(request.modes)
        include_fuzzy = bool(request.include_fuzzy)
        fuzzy_max_dist = max(1, min(2, int(request.fuzzy_max_distance)))

        if effective_mode == "EXACT":
            allowed_modes = {
                m for m in allowed_modes if m in (MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR)
            }
            include_fuzzy = False
        elif effective_mode == "FUZZY":
            include_fuzzy = True
            allowed_modes.add(MatchTier.FUZZY_CANDIDATE)
        elif include_fuzzy:
            allowed_modes.add(MatchTier.FUZZY_CANDIDATE)

        has_symbols = bool(re.search(r'["#%+/&°\'±]', raw_query))

        plan = SearchPlan(
            raw_query=raw_query,
            effective_mode=effective_mode,
            canonical_query=TagNormalizer.canonicalize_tag(raw_query) if classified_type == "TAG" else raw_query,
            allowed_modes=allowed_modes,
            include_fuzzy=include_fuzzy,
            fuzzy_max_distance=fuzzy_max_dist,
            case_sensitive=bool(request.case_sensitive),
            proximity_distance=request.proximity_distance,
            proximity_metric=request.proximity_metric,
            has_special_symbols=has_symbols,
        )

        if effective_mode == "REGEX":
            plan.compiled_regex = compile_safe_regex(raw_query, case_sensitive=plan.case_sensitive)
            plan.bm25_terms = {lit.upper() for lit in plan.compiled_regex.required_literals}

        elif effective_mode == "WILDCARD":
            folded_q = TagNormalizer.fold_punctuation(raw_query).strip()
            plan.wildcard_regex = TagNormalizer.build_wildcard_regex(folded_q, case_sensitive=plan.case_sensitive)
            if not plan.case_sensitive and (MatchTier.OCR_CONFUSION in allowed_modes or include_fuzzy):
                plan.confusion_wildcard_regex = TagNormalizer.build_confusion_wildcard_regex(folded_q)
            plan.wildcard_literals = extract_wildcard_literals(folded_q)
            plan.bm25_terms = {lit.upper() for lit in plan.wildcard_literals}

        elif effective_mode in ("BOOLEAN", "PROXIMITY"):
            ast = BooleanQueryEvaluator.parse(
                raw_query,
                default_proximity_distance=request.proximity_distance,
            )
            plan.boolean_ast = ast
            for leaf in BooleanQueryEvaluator.collect_leaves(ast):
                if isinstance(leaf, RegexNode):
                    plan.leaf_regexes[leaf.pattern] = compile_safe_regex(
                        leaf.pattern, case_sensitive=plan.case_sensitive
                    )
                elif isinstance(leaf, WildcardNode):
                    plan.leaf_wildcards[leaf.pattern] = TagNormalizer.build_wildcard_regex(
                        leaf.pattern, case_sensitive=plan.case_sensitive
                    )
                    if not plan.case_sensitive and (MatchTier.OCR_CONFUSION in allowed_modes or include_fuzzy):
                        plan.leaf_confusion_wildcards[leaf.pattern] = (
                            TagNormalizer.build_confusion_wildcard_regex(leaf.pattern)
                        )
                else:
                    raw_leaf = getattr(leaf, "text", None) or getattr(leaf, "raw", "")
                    if raw_leaf:
                        plan.bm25_terms.update(build_lookup_tokens(raw_leaf))

        elif effective_mode == "SPEC_RANGE":
            spec_q = parse_spec_query(raw_query, allow_implicit_pipe_or_value=True)
            if spec_q is None:
                raise QuerySyntaxError(
                    "QUERY_SYNTAX_ERROR",
                    f"Could not parse engineering spec or range query: '{raw_query}'. "
                    "Examples: 100..500, >=150 PSI, 150 PSI ±5%, DN50.",
                )
            plan.spec_query = spec_q
            plan.canonical_query = spec_q.display_label or raw_query

        elif effective_mode == "PHRASE":
            tokens = TagNormalizer.parse_phrase_tokens(raw_query)
            plan.phrase_tokens = tokens
            plan.phrase_bigrams = _build_phrase_bigrams(tokens)
            plan.phrase_regex, plan.phrase_token_boundary_rxs = compile_phrase_patterns(
                tokens, case_sensitive=plan.case_sensitive
            )
            plan.lookup_tokens = {
                t.upper() for t in tokens if t and t.strip()
            } | {
                TagNormalizer.normalize_suggest_term(t) for t in tokens if TagNormalizer.normalize_suggest_term(t)
            }
            plan.bm25_terms = set(plan.lookup_tokens)
            if include_fuzzy:
                for tok in tokens:
                    c = TagNormalizer.compact_suggest_term(tok)
                    if len(c) >= 3:
                        plan.symspell_keys.update(symspell_lookup_keys(c, fuzzy_max_dist))
                        plan.fuzzy_compact_terms.add(c)

        else:
            # EXACT, WORD, TAG, NUMBER, SPEC / SYMBOL, FUZZY
            plan.lookup_tokens = build_lookup_tokens(raw_query)
            plan.bm25_terms = set(plan.lookup_tokens)
            if not plan.case_sensitive and MatchTier.OCR_CONFUSION in allowed_modes:
                skel = TagNormalizer.ocr_skeleton(raw_query)
                if len(skel) >= 2:
                    plan.skeleton_tokens.add(skel)
            if include_fuzzy:
                compact = TagNormalizer.compact_suggest_term(raw_query)
                if len(compact) >= 3:
                    plan.symspell_keys = symspell_lookup_keys(compact, fuzzy_max_dist)
                    plan.fuzzy_compact_terms.add(compact)

        return plan
