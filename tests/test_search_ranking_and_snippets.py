"""Tests for BM25 ranking, strict NMS tier ceilings, real context snippets, phrase fixes, and 3-part bubbles."""

from uuid import uuid4

from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchHit,
    SearchQueryRequest,
    SearchSortBy,
)
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService


def test_nms_never_inflates_ocr_confusion_confidence():
    # 5 overlapping OCR_CONFUSION hits MUST stay capped at 0.75 (never promoted to 0.95)
    hits = [
        SearchHit(
            page_number=1,
            match_tier=MatchTier.OCR_CONFUSION,
            matched_text="PT-O01A",
            confidence=0.75,
            bbox=BoundingBox(x=100.0, y=200.0, width=40.0 + i, height=12.0),
            context_snippet="",
            source_type="OCR",
            region_kind="OCR_WORD",
        )
        for i in range(5)
    ]
    fused, counts = SearchService._fuse_and_deduplicate_hits_with_consensus(hits, query="PT-001A")
    assert len(fused) == 1
    assert fused[0].match_tier == MatchTier.OCR_CONFUSION
    assert fused[0].confidence == 0.75
    assert counts[id(fused[0])] == 5


def test_phrase_word_boundary_ocr_fuzzy_and_hyphen_break():
    doc_id = uuid4()
    page_id = uuid4()
    allowed = {
        MatchTier.EXACT_NATIVE,
        MatchTier.EXACT_OCR,
        MatchTier.NORMALIZED_VARIANT,
        MatchTier.OCR_CONFUSION,
        MatchTier.FUZZY_CANDIDATE,
    }

    # Substring false positive check: "BASEBALL VALVES" must NOT match "BALL VALVE"
    false_regs = [
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="NATIVE", raw_text="BASEBALL", normalized_text="BASEBALL", bbox=BoundingBox(x=10, y=100, width=50, height=12), reading_order=0, region_kind="WORD"),
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="NATIVE", raw_text="VALVES", normalized_text="VALVES", bbox=BoundingBox(x=65, y=100, width=40, height=12), reading_order=1, region_kind="WORD"),
    ]
    assert PhraseMatcher.find_phrase_hits_on_page(1, false_regs, "BALL VALVE", allowed) == []

    # OCR lookalike phrase: "FEEDWA1ER C0NTROL" matches "FEEDWATER CONTROL" as OCR_CONFUSION (0.75)
    ocr_regs = [
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="OCR", raw_text="FEEDWA1ER", normalized_text="FEEDWA1ER", bbox=BoundingBox(x=10, y=100, width=60, height=12), reading_order=0, region_kind="OCR_WORD"),
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="OCR", raw_text="C0NTROL", normalized_text="C0NTROL", bbox=BoundingBox(x=75, y=100, width=55, height=12), reading_order=1, region_kind="OCR_WORD"),
    ]
    ocr_hits = PhraseMatcher.find_phrase_hits_on_page(1, ocr_regs, "FEEDWATER CONTROL", allowed)
    assert len(ocr_hits) == 1
    assert ocr_hits[0].match_tier == MatchTier.OCR_CONFUSION
    assert ocr_hits[0].confidence == 0.75

    # Hyphenated line break: "FEED-" + "WATER" matches "FEEDWATER"
    hyph_regs = [
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="NATIVE", raw_text="FEED-", normalized_text="FEED", bbox=BoundingBox(x=200, y=500, width=30, height=12), reading_order=0, region_kind="WORD"),
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="NATIVE", raw_text="WATER", normalized_text="WATER", bbox=BoundingBox(x=10, y=482, width=36, height=12), reading_order=1, region_kind="WORD"),
    ]
    hyph_hits = PhraseMatcher.find_phrase_hits_on_page(1, hyph_regs, "FEEDWATER", allowed)
    assert len(hyph_hits) == 1
    assert hyph_hits[0].matched_text == "FEED-WATER"


def test_three_part_stacked_bubble_and_ocr_confusion():
    doc_id = uuid4()
    page_id = uuid4()
    allowed = {MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR, MatchTier.OCR_CONFUSION}

    regs = [
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="OCR", raw_text="10", normalized_text="10", bbox=BoundingBox(x=100, y=460, width=20, height=10), region_kind="OCR_WORD"),
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="OCR", raw_text="FV", normalized_text="FV", bbox=BoundingBox(x=100, y=446, width=20, height=10), region_kind="OCR_WORD"),
        PageTextRegion(page_id=page_id, document_id=doc_id, source_type="OCR", raw_text="1O2B", normalized_text="1O2B", bbox=BoundingBox(x=94, y=432, width=32, height=10), region_kind="OCR_WORD"),
    ]
    hits = PhraseMatcher.find_stacked_bubble_hits_on_page(1, regs, "10-FV-102B", allowed)
    assert len(hits) == 1
    assert hits[0].match_tier == MatchTier.OCR_CONFUSION
    assert hits[0].confidence == 0.75
    assert hits[0].bbox.height == 38.0


def test_bm25_relevance_sorting_and_real_context_snippets(tmp_path):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 rank")
    repo.create_document(
        doc_id=doc_id,
        filename=f"rank_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_rank",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

    # Page 1: single mention in long line
    p1 = repo.add_page(doc_id, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    repo.update_page_status(doc_id, 1, PageStatus.INDEXED)
    p1_words = ["MAIN", "DISCHARGE", "LINE", "ISOLATION", "VALVE", "RATING", "CLASS", "300", "FOR", "BOILER", "FEED"]
    repo.add_regions(doc_id, [
        PageTextRegion(page_id=p1, document_id=doc_id, source_type="NATIVE", raw_text=w, normalized_text=w, bbox=BoundingBox(x=20 + i * 45, y=500, width=40, height=12), reading_order=i, region_kind="WORD")
        for i, w in enumerate(p1_words)
    ])

    # Page 2: repeated mention in short line (higher BM25!) + synthetic BUBBLE debris ignored in snippets
    p2 = repo.add_page(doc_id, PageInventoryRecord(page_number=2, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    repo.update_page_status(doc_id, 2, PageStatus.INDEXED)
    p2_words = ["VALVE", "BYPASS", "VALVE", "OPEN"]
    repo.add_regions(doc_id, [
        PageTextRegion(page_id=p2, document_id=doc_id, source_type="NATIVE", raw_text=w, normalized_text=w, bbox=BoundingBox(x=20 + i * 45, y=500, width=40, height=12), reading_order=i, region_kind="WORD")
        for i, w in enumerate(p2_words)
    ] + [
        PageTextRegion(page_id=p2, document_id=doc_id, source_type="NATIVE", raw_text="VALVE-BYPASS", normalized_text="VALVE-BYPASS", bbox=BoundingBox(x=20, y=500, width=85, height=12), reading_order=99, region_kind="BUBBLE")
    ])

    res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="VALVE", sort_by=SearchSortBy.RELEVANCE, explain=True),
    )
    assert res.total_hits == 3
    assert res.hits[0].page_number == 2  # Higher BM25 ranks page 2 first
    assert "VALVE-BYPASS" not in res.hits[0].context_snippet
    assert "VALVE BYPASS VALVE OPEN" in res.hits[0].context_snippet
    assert res.hits[0].score_breakdown is not None
    assert "bm25" in res.hits[0].score_breakdown

    p1_hit = next(h for h in res.hits if h.page_number == 1)
    assert "ISOLATION VALVE RATING" in p1_hit.context_snippet
    assert p1_hit.highlight_offsets
    s0, s1 = p1_hit.highlight_offsets[0]
    assert p1_hit.context_snippet[s0:s1].upper() == "VALVE"
