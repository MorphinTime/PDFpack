"""Tests for the 3 targeted Chrome/Adobe-inspired search pipeline upgrades:
1. Diacritic / combining-mark folding (zero-dependency stdlib NFD/Mn, strict tier ceilings)
2. Skeleton-based PHRASE candidate pruning (eliminates FULL_SCAN while keeping zero false negatives)
3. Precompiled phrase regexes in QueryPlanner + soft/typographic hyphen line-break handling
"""

from __future__ import annotations

from uuid import uuid4

from pdfpack_api.repository import repo
from pdfpack_api.services.query_planner import QueryPlanner
from pdfpack_api.services.search_service import SearchService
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


def _seed_doc(tmp_path, pages_regions):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 upgrade test")
    repo.create_document(
        doc_id=doc_id,
        filename=f"upgrade_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_search_chrome_adobe",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    for p_num, reg_specs in enumerate(pages_regions, start=1):
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(
                page_number=p_num,
                width_points=842.0,
                height_points=595.0,
                route=PageRoute.NATIVE_DIGITAL,
            ),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = []
        for idx, spec in enumerate(reg_specs):
            raw, bbox, source_type, kind = spec
            regs.append(
                PageTextRegion(
                    page_id=p_id,
                    document_id=doc_id,
                    source_type=source_type,
                    raw_text=raw,
                    normalized_text=TagNormalizer.normalize_text(raw),
                    bbox=bbox,
                    confidence=0.90 if source_type == "OCR" else 1.0,
                    reading_order=idx,
                    region_kind=kind,
                )
            )
        repo.add_regions(doc_id, regs)
    return doc_id


def test_fold_diacritics_and_offsets_preserve_verbatim_spans():
    assert TagNormalizer.fold_diacritics("PT-001A") == "PT-001A"
    assert TagNormalizer.fold_diacritics("café") == "cafe"
    assert TagNormalizer.fold_diacritics("cafe\u0301") == "cafe"
    assert TagNormalizer.fold_diacritics("naïve résumé") == "naive resume"

    src = "Visit Café and cafe\u0301 now"
    folded, starts, ends = TagNormalizer.fold_diacritics_with_offsets(src)
    assert folded == "Visit Cafe and cafe now"

    idx1 = folded.index("Cafe")
    assert src[starts[idx1] : ends[idx1 + len("Cafe") - 1]] == "Café"

    idx2 = folded.index("cafe")
    assert src[starts[idx2] : ends[idx2 + len("cafe") - 1]] == "cafe\u0301"


def test_match_classifier_diacritic_tier_ceiling():
    res_folded = MatchClassifier.classify_detailed("café", "cafe", "NATIVE", case_sensitive=False)
    assert res_folded == (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT, 0)

    res_rev = MatchClassifier.classify_detailed("cafe", "café", "NATIVE", case_sensitive=False)
    assert res_rev == (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT, 0)

    # Case-sensitive comparison does not fold diacritics into NORMALIZED_VARIANT
    res_cs = MatchClassifier.classify_detailed("café", "cafe", "NATIVE", case_sensitive=True)
    assert res_cs is None or res_cs[0] != MatchTier.NORMALIZED_VARIANT


def test_search_diacritic_query_matches_variants_and_keeps_exact_strict(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("café", BoundingBox(x=10, y=100, width=40, height=12), "NATIVE", "WORD"),
                ("cafe", BoundingBox(x=80, y=100, width=40, height=12), "NATIVE", "WORD"),
                ("cafe\u0301", BoundingBox(x=150, y=100, width=40, height=12), "NATIVE", "WORD"),
            ],
            [
                ("unrelated", BoundingBox(x=10, y=100, width=60, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="café"))
    assert res.total_hits == 3
    by_text = {h.matched_text: (h.match_tier, h.confidence) for h in res.hits}
    assert by_text["café"] == (MatchTier.EXACT_NATIVE, MatchTierConfidence.EXACT_NATIVE)
    assert by_text["cafe"] == (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT)
    assert by_text["cafe\u0301"] == (MatchTier.EXACT_NATIVE, MatchTierConfidence.EXACT_NATIVE)

    # EXACT mode must NOT return ASCII 'cafe' for query 'café'
    res_exact = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="café", search_type=SearchType.EXACT)
    )
    assert all(h.matched_text != "cafe" for h in res_exact.hits)
    assert any(h.matched_text == "café" for h in res_exact.hits)


def test_phrase_skeleton_prunes_pages_and_keeps_ocr_lookalikes(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("UNRELATED", BoundingBox(x=10, y=100, width=60, height=12), "NATIVE", "WORD"),
                ("SHEET", BoundingBox(x=80, y=100, width=40, height=12), "NATIVE", "WORD"),
            ],
            [
                ("PVMP", BoundingBox(x=10, y=100, width=40, height=12), "OCR", "OCR_WORD"),
                ("FL0W", BoundingBox(x=56, y=100, width=30, height=12), "OCR", "OCR_WORD"),
            ],
            [
                ("TANK", BoundingBox(x=10, y=100, width=40, height=12), "NATIVE", "WORD"),
                ("VENT", BoundingBox(x=56, y=100, width=40, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    # Default AUTO modes with tokens < 5 chars -> zero hyphen risk -> PHRASE_SKELETON prunes pages 1 and 3
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="PUMP FLOW"))
    assert res.search_type_applied == "PHRASE"
    assert res.pruning_strategy == "PHRASE_SKELETON"
    assert res.pages_scanned == 1
    assert res.total_hits == 1
    assert res.hits[0].page_number == 2
    assert res.hits[0].match_tier == MatchTier.OCR_CONFUSION

    # Multi-doc vault search also uses PHRASE_SKELETON and skips non-matching documents
    other_doc_id = _seed_doc(
        tmp_path,
        [[("BOILER", BoundingBox(x=10, y=100, width=50, height=12), "NATIVE", "WORD")]],
    )
    vault_res = SearchService.execute_vault_search(
        documents=[repo.get_document(doc_id), repo.get_document(other_doc_id)],
        request=SearchQueryRequest(query="PUMP FLOW"),
    )
    assert vault_res.search_type_applied == "PHRASE"
    assert vault_res.pruning_strategy == "PHRASE_SKELETON"
    assert vault_res.pages_scanned == 1
    assert vault_res.total_hits == 1


def test_phrase_skeleton_without_normalized_variant_handles_long_ocr_tokens(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [("NOISE", BoundingBox(x=10, y=100, width=40, height=12), "NATIVE", "WORD")],
            [
                ("FEEDWA1ER", BoundingBox(x=10, y=100, width=70, height=12), "OCR", "OCR_WORD"),
                ("C0NTROL", BoundingBox(x=86, y=100, width=60, height=12), "OCR", "OCR_WORD"),
            ],
        ],
    )
    res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query="FEEDWATER CONTROL",
            modes=[MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR, MatchTier.OCR_CONFUSION],
        ),
    )
    assert res.pruning_strategy == "PHRASE_SKELETON"
    assert res.pages_scanned == 1
    assert res.total_hits == 1
    assert res.hits[0].match_tier == MatchTier.OCR_CONFUSION


def test_phrase_with_hyphen_risk_falls_back_to_full_scan_for_zero_false_negatives(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("FEED-", BoundingBox(x=10, y=100, width=36, height=12), "NATIVE", "WORD"),
                ("WATER", BoundingBox(x=50, y=100, width=42, height=12), "NATIVE", "WORD"),
                ("CONTROL", BoundingBox(x=98, y=100, width=56, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="FEEDWATER CONTROL"))
    assert res.pruning_strategy == "FULL_SCAN"
    assert res.total_hits == 1


def test_precompiled_phrase_regexes_and_soft_hyphen_line_break():
    plan = QueryPlanner.plan(SearchQueryRequest(query="FEEDWATER CONTROL"))
    assert plan.phrase_regex is not None
    assert len(plan.phrase_token_boundary_rxs) == 2

    page_id = uuid4()
    doc_id = uuid4()
    regions = [
        PageTextRegion(
            page_id=page_id,
            document_id=doc_id,
            source_type="NATIVE",
            raw_text="FEED\u00ad",
            normalized_text="FEED",
            bbox=BoundingBox(x=10, y=100, width=36, height=12),
            confidence=1.0,
            reading_order=0,
            region_kind="WORD",
        ),
        PageTextRegion(
            page_id=page_id,
            document_id=doc_id,
            source_type="NATIVE",
            raw_text="WATER",
            normalized_text="WATER",
            bbox=BoundingBox(x=48, y=100, width=42, height=12),
            confidence=1.0,
            reading_order=1,
            region_kind="WORD",
        ),
        PageTextRegion(
            page_id=page_id,
            document_id=doc_id,
            source_type="NATIVE",
            raw_text="CONTROL",
            normalized_text="CONTROL",
            bbox=BoundingBox(x=96, y=100, width=56, height=12),
            confidence=1.0,
            reading_order=2,
            region_kind="WORD",
        ),
    ]
    hits = PhraseMatcher.find_phrase_hits_on_page(
        page_number=1,
        regions=regions,
        phrase_query="FEEDWATER CONTROL",
        allowed_modes={MatchTier.EXACT_NATIVE, MatchTier.NORMALIZED_VARIANT},
        phrase_re=plan.phrase_regex,
        boundary_rxs=plan.phrase_token_boundary_rxs,
    )
    assert len(hits) == 1
    assert hits[0].match_tier == MatchTier.NORMALIZED_VARIANT

    # Typographic hyphen (\u2010) line break
    regions[0] = regions[0].model_copy(update={"raw_text": "FEED\u2010"})
    hits_typo = PhraseMatcher.find_phrase_hits_on_page(
        page_number=1,
        regions=regions,
        phrase_query="FEEDWATER CONTROL",
        allowed_modes={MatchTier.EXACT_NATIVE, MatchTier.NORMALIZED_VARIANT},
        phrase_re=plan.phrase_regex,
        boundary_rxs=plan.phrase_token_boundary_rxs,
    )
    assert len(hits_typo) == 1
    assert hits_typo[0].match_tier == MatchTier.NORMALIZED_VARIANT


def test_ascii_query_finds_accented_and_decomposed_text_end_to_end(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("café", BoundingBox(x=10, y=100, width=40, height=12), "NATIVE", "WORD"),
                ("Visit e\u0301cole now", BoundingBox(x=10, y=140, width=100, height=12), "NATIVE", "BLOCK"),
            ],
            [("unrelated", BoundingBox(x=10, y=100, width=60, height=12), "NATIVE", "WORD")],
        ],
    )
    res_cafe = SearchService.execute_search(doc_id, SearchQueryRequest(query="cafe"))
    assert res_cafe.total_hits == 1
    assert res_cafe.hits[0].matched_text == "café"
    assert res_cafe.hits[0].match_tier == MatchTier.NORMALIZED_VARIANT
    assert res_cafe.hits[0].confidence == MatchTierConfidence.NORMALIZED_VARIANT

    res_ecole = SearchService.execute_search(doc_id, SearchQueryRequest(query="ecole"))
    assert res_ecole.total_hits == 1
    assert res_ecole.hits[0].matched_text == "e\u0301cole"
    assert res_ecole.hits[0].match_tier == MatchTier.NORMALIZED_VARIANT
    assert res_ecole.hits[0].confidence == MatchTierConfidence.NORMALIZED_VARIANT


def test_phrase_typographic_hyphen_query_matches_ascii_hyphen(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [[("FEED-WATER PUMP", BoundingBox(x=10, y=100, width=100, height=12), "NATIVE", "BLOCK")]],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="FEED\u2010WATER PUMP"))
    assert res.total_hits == 1


def test_phrase_skeleton_skips_short_tokens_and_case_sensitive_phrase_regex(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [("NOISE", BoundingBox(x=10, y=100, width=40, height=12), "NATIVE", "WORD")],
            [
                ("IN", BoundingBox(x=10, y=100, width=20, height=12), "NATIVE", "WORD"),
                ("A", BoundingBox(x=34, y=100, width=10, height=12), "NATIVE", "WORD"),
                ("FL0W", BoundingBox(x=48, y=100, width=40, height=12), "OCR", "OCR_WORD"),
            ],
            [
                ("Pump", BoundingBox(x=10, y=140, width=40, height=12), "NATIVE", "WORD"),
                ("Flow", BoundingBox(x=56, y=140, width=40, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="IN A FLOW"))
    assert res.pruning_strategy == "PHRASE_SKELETON"
    # Page 1 ('NOISE') is pruned; pages 2 ('FL0W') and 3 ('Flow') match FLOW's skeleton
    assert res.pages_scanned == 2
    assert res.total_hits == 1
    assert res.hits[0].page_number == 2

    res_cs_hit = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="Pump Flow", case_sensitive=True)
    )
    assert res_cs_hit.total_hits == 1
    assert res_cs_hit.hits[0].page_number == 3

    res_cs_miss = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="pump flow", case_sensitive=True)
    )
    assert res_cs_miss.total_hits == 0
