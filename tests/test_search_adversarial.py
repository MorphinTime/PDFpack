"""Adversarial TDD test suite hardening PDFpack search semantics.

Covers exact phrase, wildcards, fuzzy, NEAR/proximity, regex, boolean,
hyphenated terms, case sensitivity, negative non-matches, malformed queries,
and punctuation/escaping edge cases at public seams.
"""

from __future__ import annotations

from typing import List, Optional, Tuple
from uuid import uuid4

import pytest

from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.boolean_eval import BooleanQueryEvaluator, bbox_distance, bbox_edge_distance
from pdfpack_common.fuzzy import damerau_levenshtein_distance
from pdfpack_common.matching import MatchClassifier
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    MatchTierConfidence,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
    SearchType,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_common.regex_utils import compile_safe_regex
from pdfpack_common.search_errors import QuerySyntaxError, RegexValidationError

_DEFAULT_MODES = [
    MatchTier.EXACT_NATIVE,
    MatchTier.EXACT_OCR,
    MatchTier.NORMALIZED_VARIANT,
    MatchTier.OCR_CONFUSION,
]


def _seed_regions_doc(
    tmp_path,
    pages_spec: List[List[Tuple[str, float, float, float, float, Optional[str]]]],
    *,
    source_type: str = "NATIVE",
):
    """Creates a READY_FOR_SEARCH document with exact positioned regions per page.

    Each tuple in a page list is (raw_text, x, y, width, height, region_kind_or_none).
    """
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 adversarial")
    repo.create_document(
        doc_id=doc_id,
        filename=f"adv_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=128,
        organization_id="org_adv",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

    for p_num, items in enumerate(pages_spec, start=1):
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(
                page_number=p_num,
                width_points=612.0,
                height_points=792.0,
                route=PageRoute.NATIVE_DIGITAL if source_type == "NATIVE" else PageRoute.SCANNED_RASTER,
            ),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = [
            PageTextRegion(
                page_id=p_id,
                document_id=doc_id,
                source_type=source_type,
                raw_text=text,
                normalized_text=TagNormalizer.normalize_text(text) or text.upper(),
                bbox=BoundingBox(x=x, y=y, width=w, height=h),
                confidence=1.0 if source_type == "NATIVE" else 0.9,
                reading_order=idx,
                region_kind=kind or ("WORD" if source_type == "NATIVE" else "OCR_WORD"),
            )
            for idx, (text, x, y, w, h, kind) in enumerate(items)
        ]
        if regs:
            repo.add_regions(doc_id, regs)
    return doc_id


def _row_words(words: List[str], *, x0: float = 40.0, y: float = 600.0, step: float = 70.0, w: float = 60.0, h: float = 12.0):
    return [(word, x0 + i * step, y, w, h, "WORD") for i, word in enumerate(words)]


# ==============================================================================
# 1. Exact Phrase Semantics
# ==============================================================================


class TestExactPhraseAdversarial:
    def test_phrase_strict_word_order(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["FEEDWATER", "CONTROL", "VALVE"])])
        res_ok = SearchService.execute_search(doc_id, SearchQueryRequest(query='"FEEDWATER CONTROL"'))
        assert res_ok.total_hits == 1
        assert res_ok.hits[0].matched_text == "FEEDWATER CONTROL"

        res_rev = SearchService.execute_search(doc_id, SearchQueryRequest(query='"CONTROL FEEDWATER"'))
        assert res_rev.total_hits == 0

    def test_phrase_rejects_intervening_words_in_exact_phrase(self, tmp_path):
        """Quoted exact phrase '"FEEDWATER VALVE"' must NOT skip over intervening 'CONTROL'."""
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["FEEDWATER", "CONTROL", "VALVE"])])
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query='"FEEDWATER VALVE"'))
        assert res.total_hits == 0

    def test_phrase_single_char_token_not_pruned(self, tmp_path):
        """Phrases containing 1-char tokens (e.g. 'A VALVE', 'P 101') must not be dropped by posting pruning."""
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["INSTALL", "A", "VALVE", "HERE"])])
        res = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(
                query='"A VALVE"',
                search_type=SearchType.PHRASE,
                modes=[MatchTier.EXACT_NATIVE],
            ),
        )
        assert res.total_hits == 1
        assert res.hits[0].matched_text == "A VALVE"

    def test_phrase_single_char_token_in_boolean_not_pruned(self, tmp_path):
        """PhraseNode with a 1-char token inside BOOLEAN must not be pruned to empty."""
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["UNIT", "P", "101", "ACTIVE"])])
        res = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(
                query='"P 101" AND ACTIVE',
                modes=[MatchTier.EXACT_NATIVE],
            ),
        )
        assert res.total_hits >= 1
        assert {h.page_number for h in res.hits} == {1}

    def test_phrase_with_operator_keywords_stays_phrase(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["PUMP", "AND", "VALVE"]),
                _row_words(["PUMP", "INLET", "VALVE"]),
            ],
        )
        assert TagNormalizer.classify_query_type('"PUMP AND VALVE"') == "PHRASE"
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query='"PUMP AND VALVE"'))
        assert res.search_type_applied == "PHRASE"
        assert {h.page_number for h in res.hits} == {1}

    def test_phrase_does_not_span_pages(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["FEEDWATER"]),
                _row_words(["CONTROL"]),
            ],
        )
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query='"FEEDWATER CONTROL"'))
        assert res.total_hits == 0

    def test_phrase_repeated_word_requires_two_occurrences(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["VALVE"]),
                _row_words(["VALVE", "VALVE"]),
            ],
        )
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query='"VALVE VALVE"'))
        assert res.total_hits == 1
        assert res.hits[0].page_number == 2

    def test_phrase_single_word_quoted_word_boundary(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["VALVE", "VALVES", "CHECKVALVE"])])
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query='"VALVE"'))
        assert res.total_hits == 1
        assert res.hits[0].matched_text == "VALVE"

    def test_phrase_empty_quotes_returns_zero(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["VALVE", "PUMP"])])
        for q in ('""', '"   "', "''"):
            res = SearchService.execute_search(doc_id, SearchQueryRequest(query=q))
            assert res.total_hits == 0, f"Empty quoted query {q!r} should match nothing"

    def test_phrase_rejects_spatially_distant_words_same_page(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                [
                    ("FEEDWATER", 20.0, 750.0, 60.0, 12.0, "WORD"),
                    ("CONTROL", 500.0, 50.0, 60.0, 12.0, "WORD"),
                ]
            ],
        )
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query='"FEEDWATER CONTROL"'))
        assert res.total_hits == 0

    def test_phrase_with_trailing_punctuation_not_pruned(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [_row_words(["(FEEDWATER)", "CONTROL,"])],
        )
        res = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(
                query='"FEEDWATER CONTROL"',
                search_type=SearchType.PHRASE,
                modes=[MatchTier.EXACT_NATIVE],
            ),
        )
        assert res.total_hits == 1


# ==============================================================================
# 2. Wildcard Semantics
# ==============================================================================


class TestWildcardAdversarial:
    def test_wildcard_prefix_suffix_infix(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [_row_words(["PT-001A", "XPT-001A", "PT-002B", "TI-1001", "TI-10001", "TI-001"])],
        )
        # Suffix wildcard respects leading boundary (rejects XPT-001A)
        r_suf = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT-*", modes=[MatchTier.EXACT_NATIVE]))
        assert sorted(h.matched_text for h in r_suf.hits) == ["PT-001A", "PT-002B"]

        # Prefix wildcard respects trailing boundary (rejects PT-002B)
        r_pre = SearchService.execute_search(doc_id, SearchQueryRequest(query="*001A", modes=[MatchTier.EXACT_NATIVE]))
        assert sorted(h.matched_text for h in r_pre.hits) == ["PT-001A", "XPT-001A"]

        # Infix wildcard
        r_inf = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT*B", modes=[MatchTier.EXACT_NATIVE]))
        assert [h.matched_text for h in r_inf.hits] == ["PT-002B"]

        # Single-char '?' matches exactly one character
        r_q = SearchService.execute_search(doc_id, SearchQueryRequest(query="TI-?001", modes=[MatchTier.EXACT_NATIVE]))
        assert [h.matched_text for h in r_q.hits] == ["TI-1001"]

    def test_wildcard_escapes_regex_metacharacters(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [_row_words(["3.5MM", "3X5MM", "A+B1", "AAAB1", "PT(1)A", "PT1A"])],
        )
        r_dot = SearchService.execute_search(doc_id, SearchQueryRequest(query="3.5*", modes=[MatchTier.EXACT_NATIVE]))
        assert [h.matched_text for h in r_dot.hits] == ["3.5MM"]

        r_plus = SearchService.execute_search(doc_id, SearchQueryRequest(query="A+B*", modes=[MatchTier.EXACT_NATIVE]))
        assert [h.matched_text for h in r_plus.hits] == ["A+B1"]

        r_paren = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT(1)*", modes=[MatchTier.EXACT_NATIVE]))
        assert [h.matched_text for h in r_paren.hits] == ["PT(1)A"]

    def test_wildcard_consecutive_stars_collapsed(self):
        rx = TagNormalizer.build_wildcard_regex("PT**001*")
        assert rx.search("PT-001A") is not None
        assert rx.search("PT-002A") is None

    def test_wildcard_only_and_negative_non_match(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["PT-001A", "VALVE"])])
        r_neg = SearchService.execute_search(doc_id, SearchQueryRequest(query="ZZ-*"))
        assert r_neg.total_hits == 0

        r_star = SearchService.execute_search(doc_id, SearchQueryRequest(query="*", modes=[MatchTier.EXACT_NATIVE]))
        assert r_star.total_hits == 2

    def test_wildcard_spans_delimiters(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["NA0331/U16/001", "NA0332/U16/002"])])
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA033*001", modes=[MatchTier.EXACT_NATIVE]))
        assert [h.matched_text for h in res.hits] == ["NA0331/U16/001"]


# ==============================================================================
# 3. Fuzzy Semantics
# ==============================================================================


class TestFuzzyAdversarial:
    def test_fuzzy_transposition_and_distance_boundaries(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["VALVE", "PUMP"]),
                _row_words(["COMPRESSOR"]),
            ],
        )
        # Without include_fuzzy, typo must NOT match
        r_off = SearchService.execute_search(doc_id, SearchQueryRequest(query="VAVLE", include_fuzzy=False))
        assert r_off.total_hits == 0

        # Transposition d=1
        r_t1 = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="VAVLE", search_type=SearchType.FUZZY, fuzzy_max_distance=1),
        )
        assert r_t1.total_hits == 1
        assert r_t1.hits[0].matched_text == "VALVE"
        assert r_t1.hits[0].match_tier == MatchTier.FUZZY_CANDIDATE
        assert r_t1.hits[0].confidence == MatchTierConfidence.FUZZY_CANDIDATE
        assert r_t1.hits[0].edit_distance == 1

        # Adjacent transposition d=1 for short 4-char word
        r_t2 = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="PMUP", search_type=SearchType.FUZZY, fuzzy_max_distance=1),
        )
        assert r_t2.total_hits == 1
        assert r_t2.hits[0].matched_text == "PUMP"

        # False positive guard: unrelated string & too-short query
        r_fp = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="ZZZZZ", search_type=SearchType.FUZZY, fuzzy_max_distance=2),
        )
        assert r_fp.total_hits == 0

        r_short = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="VA", search_type=SearchType.FUZZY, fuzzy_max_distance=1),
        )
        assert r_short.total_hits == 0

    def test_match_classifier_distance_thresholds_by_length(self):
        """Matches intended semantics: short (<=4) capped at d=1, mid (5..7) at max_fuzzy_distance, long (>=8) allows d=3 at max=2 (commit a6bd1bc)."""
        # Short word (len 4): d=2 rejected even when max_fuzzy_distance=2
        assert damerau_levenshtein_distance("PUMP", "PXXP", max_dist=2) == 2
        assert MatchClassifier.classify_detailed("PUMP", "PXXP", "NATIVE", max_fuzzy_distance=2) is None
        # Mid word (len 7): d=3 rejected at max_fuzzy_distance=2
        assert damerau_levenshtein_distance("PUMPING", "XXXPING", max_dist=3) == 3
        assert MatchClassifier.classify_detailed("PUMPING", "XXXPING", "NATIVE", max_fuzzy_distance=2) is None
        # Long word (len >= 8): d=3 allowed at max_fuzzy_distance=2, d=4 rejected
        assert damerau_levenshtein_distance("COMPRESSOR", "XXXPRESSOR", max_dist=3) == 3
        res_d3 = MatchClassifier.classify_detailed("COMPRESSOR", "XXXPRESSOR", "NATIVE", max_fuzzy_distance=2)
        assert res_d3 is not None and res_d3[0] == MatchTier.FUZZY_CANDIDATE and res_d3[2] == 3
        assert res_d3[1] <= MatchTierConfidence.FUZZY_DISTANCE_2
        assert MatchClassifier.classify_detailed("COMPRESSOR", "XXXXRESSOR", "NATIVE", max_fuzzy_distance=2) is None

    def test_fuzzy_distance_2_exact_confidence_cap(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["CALIBRATION"])])
        res = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="CALBRTION", search_type=SearchType.FUZZY, fuzzy_max_distance=2),
        )
        assert res.total_hits == 1
        assert res.hits[0].edit_distance == 2
        assert res.hits[0].confidence == MatchTierConfidence.FUZZY_DISTANCE_2
        assert res.hits[0].confidence <= 0.40


# ==============================================================================
# 4. NEAR / Proximity Semantics
# ==============================================================================


class TestNearProximityAdversarial:
    def test_near_exact_distance_boundary_center_and_edge(self, tmp_path):
        # Word 1 center=(50, 505), Word 2 center=(150, 505) -> CENTER dist = 100.0pt
        # Word 1 right=60, Word 2 left=140 -> EDGE dist = 80.0pt
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                [
                    ("SUCTION", 40.0, 500.0, 20.0, 10.0, "WORD"),
                    ("PUMP", 140.0, 500.0, 20.0, 10.0, "WORD"),
                ]
            ],
        )
        # Exactly at boundary: CENTER == 100 matches, 99 does not
        assert SearchService.execute_search(doc_id, SearchQueryRequest(query="SUCTION NEAR/100 PUMP")).total_hits == 2
        assert SearchService.execute_search(doc_id, SearchQueryRequest(query="SUCTION NEAR/99 PUMP")).total_hits == 0

        # Order independent: PUMP NEAR/100 SUCTION matches
        assert SearchService.execute_search(doc_id, SearchQueryRequest(query="PUMP NEAR/100 SUCTION")).total_hits == 2

        # EDGE metric: 80 matches, 79 does not
        assert SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="SUCTION NEAR/80 PUMP", proximity_metric="EDGE"),
        ).total_hits == 2
        assert SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="SUCTION NEAR/79 PUMP", proximity_metric="EDGE"),
        ).total_hits == 0

    def test_near_does_not_match_across_pages(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                [("SUCTION", 40.0, 500.0, 40.0, 12.0, "WORD")],
                [("PUMP", 40.0, 500.0, 40.0, 12.0, "WORD")],
            ],
        )
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query="SUCTION NEAR/500 PUMP"))
        assert res.total_hits == 0

    def test_near_invalid_distances_rejected(self):
        for bad in ("SUCTION NEAR/0 PUMP", "SUCTION NEAR/5001 PUMP"):
            with pytest.raises(QuerySyntaxError):
                BooleanQueryEvaluator.parse(bad)

    def test_near_bare_uses_default_proximity_distance(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                [
                    ("SUCTION", 40.0, 500.0, 20.0, 10.0, "WORD"),
                    ("PUMP", 110.0, 500.0, 20.0, 10.0, "WORD"),  # center dist = 70pt
                ]
            ],
        )
        assert SearchService.execute_search(
            doc_id, SearchQueryRequest(query="SUCTION NEAR PUMP", proximity_distance=80.0)
        ).total_hits == 2
        assert SearchService.execute_search(
            doc_id, SearchQueryRequest(query="SUCTION NEAR PUMP", proximity_distance=60.0)
        ).total_hits == 0


# ==============================================================================
# 5. Regex Semantics
# ==============================================================================


class TestRegexAdversarial:
    def test_regex_anchors_alternation_classes_escaping(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [_row_words(["PT-001A", "PT-002B", "XPT-001A", "3.5MM", "3X5MM", "A/B-1"])],
        )
        # Anchors
        r_anc = SearchService.execute_search(doc_id, SearchQueryRequest(query="/^PT-001A$/"))
        assert [h.matched_text for h in r_anc.hits] == ["PT-001A"]

        # Alternation with anchored branches >= 3 chars (excludes XPT-001A)
        r_alt = SearchService.execute_search(doc_id, SearchQueryRequest(query=r"/\bPT-001A\b|3\.5MM/"))
        assert sorted(h.matched_text for h in r_alt.hits) == ["3.5MM", "PT-001A"]

        # Character class
        r_cls = SearchService.execute_search(doc_id, SearchQueryRequest(query="/^PT-00[12][AB]$/"))
        assert sorted(h.matched_text for h in r_cls.hits) == ["PT-001A", "PT-002B"]

        # Escaped literal dot must NOT match 'X'
        r_esc = SearchService.execute_search(doc_id, SearchQueryRequest(query=r"/3\.5MM/"))
        assert [h.matched_text for h in r_esc.hits] == ["3.5MM"]

        # Escaped slash inside /.../
        r_slash = SearchService.execute_search(doc_id, SearchQueryRequest(query=r"/A\/B-1/"))
        assert [h.matched_text for h in r_slash.hits] == ["A/B-1"]

    def test_regex_trailing_i_flag_supported_standalone_and_in_boolean(self, tmp_path):
        """/pump/i must be recognized as REGEX standalone and as RegexNode inside BOOLEAN."""
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["PUMP", "VALVE"])])
        assert TagNormalizer.classify_query_type("/pump/i") == "REGEX"
        r_sa = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="/pump/i", case_sensitive=True),
        )
        assert r_sa.search_type_applied == "REGEX"
        assert r_sa.total_hits == 1
        assert r_sa.hits[0].matched_text == "PUMP"

        r_bool = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="/pump/i AND VALVE", case_sensitive=True),
        )
        assert r_bool.total_hits == 2

    def test_regex_invalid_empty_and_redos_rejected(self):
        for bad in ("//", "regex:", "/(unclosed/", "/[abc/", "/(a+)+/", "/(a|aa)+/", r"/(foo)\1/"):
            with pytest.raises(RegexValidationError):
                compile_safe_regex(bad)

    def test_regex_negative_non_match(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["PT-001A", "VALVE"])])
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query="/ZZZ-\\d{4}/"))
        assert res.total_hits == 0


# ==============================================================================
# 6. Boolean Semantics
# ==============================================================================


class TestBooleanAdversarial:
    def test_boolean_precedence_not_gt_and_gt_or(self, tmp_path):
        # Page 1: A only
        # Page 2: B only (no C)
        # Page 3: B and C
        # Page 4: D only
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["ALPHA"]),
                _row_words(["BETA"]),
                _row_words(["BETA", "GAMMA"]),
                _row_words(["DELTA"]),
            ],
        )
        # ALPHA OR BETA AND NOT GAMMA  ==  ALPHA OR (BETA AND (NOT GAMMA))  -> pages {1, 2}
        r1 = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="ALPHA OR BETA AND NOT GAMMA"),
        )
        assert {h.page_number for h in r1.hits} == {1, 2}

        # (ALPHA OR BETA) AND NOT GAMMA -> pages {1, 2}
        r2 = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="(ALPHA OR BETA) AND NOT GAMMA"),
        )
        assert {h.page_number for h in r2.hits} == {1, 2}

        # (ALPHA OR BETA) AND GAMMA -> page {3} only
        r3 = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="(ALPHA OR BETA) AND GAMMA"),
        )
        assert {h.page_number for h in r3.hits} == {3}

    def test_boolean_double_negation_and_implicit_and_not(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["VALVE", "SPARE"]),
                _row_words(["VALVE", "ACTIVE"]),
            ],
        )
        r_imp = SearchService.execute_search(doc_id, SearchQueryRequest(query="VALVE NOT SPARE"))
        assert {h.page_number for h in r_imp.hits} == {2}

        r_dbl = SearchService.execute_search(doc_id, SearchQueryRequest(query="VALVE AND NOT NOT SPARE"))
        assert {h.page_number for h in r_dbl.hits} == {1}

    def test_boolean_operator_substrings_in_words_are_not_operators(self, tmp_path):
        """Words containing AND/OR/NOT as substrings (ORDER, NOTCH, BRAND) must stay WORD/TAG."""
        assert TagNormalizer.classify_query_type("ORDER") == "WORD"
        assert TagNormalizer.classify_query_type("NOTCH") == "WORD"
        assert TagNormalizer.classify_query_type("BRAND") == "WORD"
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["ORDER", "NOTCH", "BRAND"])])
        for w in ("ORDER", "NOTCH", "BRAND"):
            res = SearchService.execute_search(doc_id, SearchQueryRequest(query=w))
            assert res.search_type_applied == "WORD"
            assert res.total_hits == 1

    def test_boolean_malformed_expressions_raise(self):
        bad_queries = [
            "()",
            "AND",
            "OR",
            "NOT",
            "VALVE AND",
            "VALVE OR",
            "OR VALVE",
            "(VALVE AND PUMP",
            "VALVE AND PUMP)",
            "VALVE PUMP",  # missing operator between bare terms
            "VALVE AND OR PUMP",
        ]
        for q in bad_queries:
            with pytest.raises(QuerySyntaxError, match=".*"):
                BooleanQueryEvaluator.parse(q)


# ==============================================================================
# 7. Hyphenated Terms
# ==============================================================================


class TestHyphenAdversarial:
    def test_hyphen_vs_space_vs_joined_tag(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["PT-001A"]),
                _row_words(["PT", "001A"]),
                _row_words(["PT001A"]),
                _row_words(["PT_001A"]),
            ],
        )
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT-001A"))
        assert {h.page_number for h in res.hits} == {1, 2, 3, 4}

    def test_hyphen_line_break_reassembly(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                [
                    ("FEED-", 40.0, 500.0, 35.0, 12.0, "WORD"),
                    ("WATER", 76.0, 500.0, 40.0, 12.0, "WORD"),
                ]
            ],
        )
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query="FEEDWATER"))
        assert res.total_hits == 1
        assert res.hits[0].page_number == 1

    def test_leading_hyphen_negative_spec_and_en_dash_folding(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [_row_words(["-40C", "PT\u2013001A", "CHECK-VALVE"])],
        )
        r_lead = SearchService.execute_search(doc_id, SearchQueryRequest(query="-40C"))
        assert r_lead.total_hits == 1

        r_dash = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT-001A"))
        assert any("001A" in h.matched_text for h in r_dash.hits)

        r_hyph = SearchService.execute_search(doc_id, SearchQueryRequest(query="CHECK-VALVE"))
        assert r_hyph.total_hits == 1

    def test_trailing_hyphen_term_does_not_crash(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["VALVE-", "PUMP"])])
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query="VALVE-"))
        assert res.total_hits >= 0  # must not crash; check clean match or non-match


# ==============================================================================
# 8. Case Sensitivity & Edge Cases
# ==============================================================================


class TestCaseAndEdgeCasesAdversarial:
    def test_case_insensitive_and_case_sensitive_across_modes(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [_row_words(["Valve", "VALVE", "valve", "PT-001a", "PT-001A"])],
        )
        # Case-insensitive WORD
        r_ci = SearchService.execute_search(doc_id, SearchQueryRequest(query="valve", case_sensitive=False))
        assert r_ci.total_hits == 3

        # Case-sensitive EXACT
        r_cs = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="Valve", search_type=SearchType.EXACT, case_sensitive=True),
        )
        assert [h.matched_text for h in r_cs.hits] == ["Valve"]

        # Case-sensitive WILDCARD
        r_wcs = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="PT-001A", search_type=SearchType.WILDCARD, case_sensitive=True),
        )
        assert [h.matched_text for h in r_wcs.hits] == ["PT-001A"]

        # Case-sensitive REGEX
        r_rcs = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="/^PT-001a$/", case_sensitive=True),
        )
        assert [h.matched_text for h in r_rcs.hits] == ["PT-001a"]

    def test_case_sensitive_phrase(self, tmp_path):
        doc_id = _seed_regions_doc(
            tmp_path,
            [
                _row_words(["Feedwater", "Control"]),
                _row_words(["FEEDWATER", "CONTROL"]),
            ],
        )
        r_cs = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query='"Feedwater Control"', case_sensitive=True),
        )
        assert {h.page_number for h in r_cs.hits} == {1}

    def test_whitespace_only_query_raises_syntax_error(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["VALVE"])])
        with pytest.raises(QuerySyntaxError):
            SearchService.execute_search(doc_id, SearchQueryRequest(query="   "))

    def test_punctuation_and_special_symbols_do_not_crash(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(['3/4"', "#101", "P&ID", "+24V", "100%"])])
        for sym in ('3/4"', "#101", "P&ID", "+24V", "100%"):
            res = SearchService.execute_search(doc_id, SearchQueryRequest(query=sym))
            assert res.total_hits == 1, f"Expected 1 hit for symbol {sym!r}, got {res.total_hits}"

    def test_sql_wildcard_and_quote_chars_safe(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["100%", "PT_001A", "VALVE"])])
        for q in ('"; DROP TABLE documents;--', "\\"):
            res = SearchService.execute_search(doc_id, SearchQueryRequest(query=q))
            assert res.total_hits == 0
        # SQL injection containing OR is parsed as malformed Boolean -> QuerySyntaxError (HTTP 422), never SQL execution
        with pytest.raises(QuerySyntaxError):
            SearchService.execute_search(doc_id, SearchQueryRequest(query="%' OR '1'='1"))

    def test_vault_phrase_with_single_char_token_not_pruned(self, tmp_path):
        doc_id = _seed_regions_doc(tmp_path, [_row_words(["INSTALL", "A", "VALVE"])])
        doc = repo.get_document(doc_id)
        assert doc is not None
        res = SearchService.execute_vault_search(
            documents=[doc],
            request=SearchQueryRequest(
                query='"A VALVE"',
                search_type=SearchType.PHRASE,
                modes=[MatchTier.EXACT_NATIVE],
            ),
        )
        assert res.total_hits == 1
        assert res.hits[0].matched_text == "A VALVE"

