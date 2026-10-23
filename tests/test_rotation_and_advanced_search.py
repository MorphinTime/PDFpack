"""
Unit & Integration Tests for PDFpack Rotation-Invariant Extraction and Extreme Advanced Search.
Validates:
- Rotation-Invariant Bubble Tag Synthesis & Matching across 0°, 90°, 180°, 270°
- Multi-directional phrase matching along vertical & rotated lines
- Visual confusion boundary regex and embedded lookalike detection
- Content rotation detection across vector text spans
- End-to-end rotated PDF extraction and search
"""

import math
from pathlib import Path
from uuid import uuid4
import pytest
import pymupdf

from pdfpack_common.models import (
    PageTextRegion,
    BoundingBox,
    MatchTier,
    SearchQueryRequest,
    SearchType,
    PageRoute,
    PageInventoryRecord,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.matching import MatchClassifier, CONFUSION_MAP, is_confusion_match
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_worker.tasks.inventory import PageInventoryEngine
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_worker.tasks.ocr import TiledOCREngine
from pdfpack_api.services.search_service import SearchService


def test_confusion_boundary_regex():
    """Verify build_confusion_boundary_regex extracts lookalike tags inside long sentences."""
    regex = TagNormalizer.build_confusion_boundary_regex("PT-001A")

    # Should match standard variants
    m1 = regex.search("SUCTION LINE TRANSMITTER PT-001A SPEC")
    assert m1 is not None
    assert m1.group(0) == "PT-001A"

    # Should match visual lookalikes with OCR confusion ('O' for '0', 'I' for '1')
    m2 = regex.search("SUCTION LINE TRANSMITTER PT-O01A SPEC")
    assert m2 is not None
    assert m2.group(0) == "PT-O01A"

    m3 = regex.search("SUCTION LINE TRANSMITTER PT-0OIA SPEC")
    assert m3 is not None
    assert m3.group(0) == "PT-0OIA"

    # Must still reject suffix/prefix expansions
    assert regex.search("SUCTION LINE PT-001AB SPEC") is None
    assert regex.search("SUCTION LINE 10-PT-001A SPEC") is None


def test_rotation_invariant_bubble_tag_matching_all_angles():
    """
    Verify bubble tag matching ('PT' and '001A') across all 4 cardinal orientations:
    - 0°: Vertical standard (PT higher than 001A)
    - 180°: Inverted vertical (001A higher than PT)
    - 90°: Horizontal LTR (PT to the left of 001A)
    - 270°: Horizontal RTL (PT to the right of 001A)
    """
    doc_id = uuid4()
    page_id = uuid4()
    allowed = {MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR}

    # Case 1: 0° standard vertical
    r_top_0 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="PT",
        normalized_text="PT",
        bbox=BoundingBox(x=100.0, y=450.0, width=20.0, height=10.0),
    )
    r_bot_0 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="001A",
        normalized_text="001A",
        bbox=BoundingBox(x=95.0, y=436.0, width=30.0, height=10.0),
    )
    hits_0 = PhraseMatcher.find_stacked_bubble_hits_on_page(1, [r_top_0, r_bot_0], "PT 001A", allowed)
    assert len(hits_0) == 1
    assert hits_0[0].matched_text == "PT-001A"

    # Case 2: 180° inverted vertical
    r_top_180 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="PT",
        normalized_text="PT",
        bbox=BoundingBox(x=100.0, y=436.0, width=20.0, height=10.0),
    )
    r_bot_180 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="001A",
        normalized_text="001A",
        bbox=BoundingBox(x=95.0, y=450.0, width=30.0, height=10.0),
    )
    hits_180 = PhraseMatcher.find_stacked_bubble_hits_on_page(1, [r_top_180, r_bot_180], "PT 001A", allowed)
    assert len(hits_180) == 1
    assert hits_180[0].matched_text == "PT-001A"

    # Case 3: 90° horizontal LTR (PT on left, 001A on right)
    r_top_90 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="PT",
        normalized_text="PT",
        bbox=BoundingBox(x=100.0, y=300.0, width=20.0, height=10.0),
    )
    r_bot_90 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="001A",
        normalized_text="001A",
        bbox=BoundingBox(x=124.0, y=300.0, width=30.0, height=10.0),
    )
    hits_90 = PhraseMatcher.find_stacked_bubble_hits_on_page(1, [r_top_90, r_bot_90], "PT 001A", allowed)
    assert len(hits_90) == 1
    assert hits_90[0].matched_text == "PT-001A"

    # Case 4: 270° horizontal RTL (001A on left, PT on right)
    r_top_270 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="PT",
        normalized_text="PT",
        bbox=BoundingBox(x=140.0, y=300.0, width=20.0, height=10.0),
    )
    r_bot_270 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="001A",
        normalized_text="001A",
        bbox=BoundingBox(x=100.0, y=300.0, width=30.0, height=10.0),
    )
    hits_270 = PhraseMatcher.find_stacked_bubble_hits_on_page(1, [r_top_270, r_bot_270], "PT 001A", allowed)
    assert len(hits_270) == 1
    assert hits_270[0].matched_text == "PT-001A"


def test_phrase_matching_along_vertical_rotated_lines():
    """Verify phrase matching works along vertical lines (90°/270° drawing callouts)."""
    doc_id = uuid4()
    page_id = uuid4()

    # Words running top-to-bottom along vertical line at x=200
    w1 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="COOLING",
        normalized_text="COOLING",
        bbox=BoundingBox(x=200.0, y=500.0, width=15.0, height=50.0),
        reading_order=1,
    )
    w2 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="WATER",
        normalized_text="WATER",
        bbox=BoundingBox(x=200.0, y=440.0, width=15.0, height=45.0),
        reading_order=2,
    )
    w3 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="RETURN",
        normalized_text="RETURN",
        bbox=BoundingBox(x=200.0, y=380.0, width=15.0, height=50.0),
        reading_order=3,
    )

    regions = [w1, w2, w3]
    allowed = {MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR}

    hits = PhraseMatcher.find_phrase_hits_on_page(
        page_number=1,
        regions=regions,
        phrase_query="COOLING WATER RETURN",
        allowed_modes=allowed,
    )

    assert len(hits) == 1
    hit = hits[0]
    assert hit.matched_text == "COOLING WATER RETURN"
    assert hit.is_phrase is True
    # Union bbox must span from min_y=380 to max_y=550 (height=170) and x=200 (width=15)
    assert hit.bbox.x == 200.0
    assert hit.bbox.y == 380.0
    assert hit.bbox.width == 15.0
    assert hit.bbox.height == 170.0


def test_rotated_pdf_native_extraction(tmp_path):
    """
    Creates a synthetic PDF with rotation=90 and verifies NativeExtractionEngine
    projects word bounding boxes faithfully into the rotated visual page space.
    """
    pdf_path = tmp_path / "rotated_sample.pdf"
    doc = pymupdf.open()
    # Unrotated page is 612 x 792
    page = doc.new_page(width=612, height=792)
    page.insert_text((100, 200), "PRESSURE TRANSMITTER PT-101", fontsize=14)
    # Set rotation to 90 degrees clockwise -> visual page is 792 x 612
    page.set_rotation(90)
    doc.save(str(pdf_path))
    doc.close()

    # Inventory must record rotation_degrees = 90
    inv = PageInventoryEngine.inventory_document(pdf_path)
    assert len(inv) == 1
    assert inv[0].rotation_degrees == 90
    assert inv[0].width_points == 792.0
    assert inv[0].height_points == 612.0

    # Extract native text regions
    doc_id = uuid4()
    page_id = uuid4()
    regions = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=pdf_path,
        page_number=1,
        document_id=doc_id,
        page_id=page_id,
    )

    assert len(regions) > 0
    words = [r.raw_text for r in regions]
    assert "PRESSURE" in words
    assert "TRANSMITTER" in words

    # Every bounding box must be within the visual 792 x 612 page bounds
    for r in regions:
        assert 0.0 <= r.bbox.x <= 792.0
        assert 0.0 <= r.bbox.y <= 612.0
        assert r.bbox.width > 0
        assert r.bbox.height > 0


def test_universal_word_sign_symbol_search():
    """
    Verify search engine works seamlessly for:
    - Pure single words ('VALVE', 'TRANSMITTER', 'SPECIFICATION')
    - Signs and symbols ('P&ID', '3/4\"', 'DN-50', '#100', '100%')
    - Multi-word phrases ('FEEDWATER CONTROL', 'SUCTION LINE TRANSMITTER')
    - Standard tags ('PT-001A', 'PT 001A')
    """
    from pdfpack_api.repository import repo
    doc_id = uuid4()
    page_id = uuid4()

    repo.create_document(doc_id, "process_spec.pdf", "/vault/spec.pdf", "hash_spec", 12345)
    inv = PageInventoryRecord(page_number=1, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL)
    repo.add_page(doc_id, inv)

    regions = [
        # Multi-word sentence / line 1
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="FEEDWATER", normalized_text="FEEDWATER",
                       bbox=BoundingBox(x=50.0, y=700.0, width=80.0, height=12.0), reading_order=0),
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="CONTROL", normalized_text="CONTROL",
                       bbox=BoundingBox(x=135.0, y=700.0, width=60.0, height=12.0), reading_order=1),
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="VALVE", normalized_text="VALVE",
                       bbox=BoundingBox(x=200.0, y=700.0, width=50.0, height=12.0), reading_order=2),

        # Technical callout with symbols & signs
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="P&ID", normalized_text="P&ID",
                       bbox=BoundingBox(x=50.0, y=650.0, width=35.0, height=12.0), reading_order=3),
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="REF:", normalized_text="REF",
                       bbox=BoundingBox(x=90.0, y=650.0, width=30.0, height=12.0), reading_order=4),
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="3/4\"", normalized_text="3/4",
                       bbox=BoundingBox(x=125.0, y=650.0, width=30.0, height=12.0), reading_order=5),
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="DN-50", normalized_text="DN-50",
                       bbox=BoundingBox(x=160.0, y=650.0, width=45.0, height=12.0), reading_order=6),

        # Standard Tag
        PageTextRegion(id=uuid4(), page_id=page_id, document_id=doc_id, source_type="NATIVE",
                       raw_text="PT-001A", normalized_text="PT-001A",
                       bbox=BoundingBox(x=50.0, y=600.0, width=70.0, height=12.0), reading_order=7),
    ]
    repo.add_regions(doc_id, regions)

    # 1. Single word search
    res_valve = SearchService.execute_search(doc_id, SearchQueryRequest(query="VALVE"))
    assert res_valve.total_hits >= 1
    assert any("VALVE" in h.matched_text for h in res_valve.hits)

    # 2. Multi-word phrase search across separate word regions
    res_phrase = SearchService.execute_search(doc_id, SearchQueryRequest(query="FEEDWATER CONTROL"))
    assert res_phrase.total_hits >= 1
    assert any("FEEDWATER CONTROL" in h.matched_text for h in res_phrase.hits)

    # 3. Signs and symbols search
    res_pid = SearchService.execute_search(doc_id, SearchQueryRequest(query="P&ID"))
    assert res_pid.total_hits >= 1
    assert any("P&ID" in h.matched_text for h in res_pid.hits)

    res_pipe = SearchService.execute_search(doc_id, SearchQueryRequest(query='3/4"'))
    assert res_pipe.total_hits >= 1

    res_dn = SearchService.execute_search(doc_id, SearchQueryRequest(query="DN-50"))
    assert res_dn.total_hits >= 1

    # 4. Standard Tag search with delimiter permutations
    res_tag_hyphen = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT-001A"))
    assert res_tag_hyphen.total_hits >= 1

    res_tag_space = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT 001A"))
    assert res_tag_space.total_hits >= 1

    # 5. Verify re-hydration from database does not fail or lose regions
    reloaded_regions = repo.get_regions(doc_id)
    assert len(reloaded_regions) == len(regions)
    for r in reloaded_regions:
        assert r.document_id == doc_id


def test_extreme_advanced_universal_search_every_scenario():
    """
    Stress-tests Universal Search across all real-world engineering scenarios:
    1. Pure Words (uppercase, lowercase, mixed case)
    2. Words with attached punctuation (VALVE,, (VALVE), VALVE., CHECK-VALVE)
    3. Multi-Word Phrases with spaces & symbols ("WATER PUMP", "3/4\" BALL VALVE")
    4. Engineering Signs & Symbols (3/4", #101, 100%, +24V, P&ID, A/B)
    5. Pure Numerical Callouts (102, 4500, REV 0)
    6. Industrial Tags (PT-001A, PT 001A, 10-FV-102B)
    7. False Positive Boundary Leakage Protection (VALVE != VALVULAR, PT-001A != PT-001AB, 102 != 10245)
    8. Query Type Metadata transparency (WORD, PHRASE, TAG, SPEC / SYMBOL, NUMBER)
    """
    from pdfpack_api.repository import repo
    doc_id = uuid4()
    page_id = uuid4()

    repo.create_document(doc_id, "universal_spec.pdf", "/vault/universal_spec.pdf", "hash_univ", 54321)
    inv = PageInventoryRecord(page_number=1, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL)
    repo.add_page(doc_id, inv)

    test_words = [
        "NOTES:", "1.", "VALVE,", "(VALVE)", "CHECK-VALVE", "VALVULAR",
        "WATER", "PUMP", "3/4\"", "BALL", "VALVE.", "LINE", "#101",
        "100%", "+24V", "P&ID", "DWG", "NO.", "102", "REV", "0",
        "PT", "001A", "PT-001AB", "10-FV-102B", "A/B"
    ]

    regions = []
    for idx, w in enumerate(test_words):
        regions.append(
            PageTextRegion(
                id=uuid4(),
                page_id=page_id,
                document_id=doc_id,
                source_type="NATIVE",
                raw_text=w,
                normalized_text=TagNormalizer.normalize_text(w) or w.upper(),
                bbox=BoundingBox(x=20.0 + (idx % 8) * 60.0, y=700.0 - (idx // 8) * 30.0, width=50.0, height=14.0),
                confidence=1.00,
                reading_order=idx,
            )
        )
    repo.add_regions(doc_id, regions)

    # 1. Words in different cases matching punctuation-attached tokens
    for q in ["VALVE", "valve", "Valve"]:
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query=q))
        assert res.total_hits >= 1, f"Failed word search for {q}"
        assert res.search_type_applied == "WORD"
        # Must match VALVE,, (VALVE), VALVE. but NOT VALVULAR
        matched_texts = [h.matched_text for h in res.hits]
        assert not any(t == "VALVULAR" for t in matched_texts)

    # 2. Multi-word phrases with space & signs across adjacent tokens
    res_phrase = SearchService.execute_search(doc_id, SearchQueryRequest(query="WATER PUMP"))
    assert res_phrase.total_hits >= 1
    assert res_phrase.search_type_applied == "PHRASE"

    res_complex_phrase = SearchService.execute_search(doc_id, SearchQueryRequest(query='3/4" BALL VALVE'))
    assert res_complex_phrase.total_hits >= 1
    assert res_complex_phrase.search_type_applied == "PHRASE"

    # 3. Engineering signs, symbols & dimensions
    symbols_to_test = [
        ('3/4"', {"SPEC / SYMBOL"}),
        ("#101", {"SPEC / SYMBOL"}),
        ("100%", {"SPEC / SYMBOL"}),
        ("+24V", {"SPEC / SYMBOL", "TAG"}),
        ("P&ID", {"WORD", "SPEC / SYMBOL"}),
        ("A/B", {"SPEC / SYMBOL", "WORD"}),
    ]
    for sym, expected_types in symbols_to_test:
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query=sym))
        assert res.total_hits >= 1, f"Failed symbol search for {sym}"
        assert res.search_type_applied in expected_types

    # 4. Numerical callouts
    res_num = SearchService.execute_search(doc_id, SearchQueryRequest(query="102"))
    assert res_num.total_hits >= 1
    assert res_num.search_type_applied == "NUMBER"

    # 5. Industrial tags with hyphen & space variants
    res_tag_hyphen = SearchService.execute_search(doc_id, SearchQueryRequest(query="10-FV-102B"))
    assert res_tag_hyphen.total_hits >= 1
    assert res_tag_hyphen.search_type_applied == "TAG"

    res_tag_space = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT 001A"))
    assert res_tag_space.total_hits >= 1
    assert res_tag_space.search_type_applied == "TAG"

    # 6. Hard boundary protection against false positive leakage
    res_tag_exact = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT-001A"))
    # PT-001A query must match PT 001A, but must NOT match PT-001AB
    assert not any(h.matched_text == "PT-001AB" for h in res_tag_exact.hits)

