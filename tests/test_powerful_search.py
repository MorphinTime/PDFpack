"""
Unit & Integration Tests for PDFpack Powerful Multi-Modal Search Engine.
Tests:
- Deterministic 5-tier Tag Search
- Multi-Word Spatial Phrase Search & Bounding Box Unioning
- Boolean Logic (AND, OR, NOT)
- Spatial Proximity Search (NEAR/N)
- Wildcard Pattern Matching (*, ?)
- Safe Regular Expression Search (/pattern/ & regex:pattern)
- End-to-End API Integration
"""

from pathlib import Path
import pytest
from httpx import AsyncClient, ASGITransport
from uuid import uuid4

from pdfpack_common.models import (
    PageTextRegion,
    BoundingBox,
    MatchTier,
    SearchQueryRequest,
    SearchType,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.phrase_matcher import PhraseMatcher
from pdfpack_common.boolean_eval import BooleanQueryEvaluator, bbox_distance
from pdfpack_api.main import app
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_service import SearchService
from pdfpack_api.repository import repo


CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"


def test_search_type_detection():
    """Verify automatic search syntax detection."""
    assert TagNormalizer.detect_search_type("PT-001A") == "TAG"
    assert TagNormalizer.detect_search_type("PT 001A") == "TAG"
    assert TagNormalizer.detect_search_type('"HYDROCARBON PROCESSING"') == "PHRASE"
    assert TagNormalizer.detect_search_type("FEEDWATER CONTROL VALVE") == "PHRASE"
    assert TagNormalizer.detect_search_type("PT-001*") == "WILDCARD"
    assert TagNormalizer.detect_search_type("PT-001A AND TRANSMITTER") == "BOOLEAN"
    assert TagNormalizer.detect_search_type("PUMP OR VALVE") == "BOOLEAN"
    assert TagNormalizer.detect_search_type("VALVE NOT DRAIN") == "BOOLEAN"
    assert TagNormalizer.detect_search_type("PT-001A NEAR/50 FLANGED") == "BOOLEAN"
    assert TagNormalizer.detect_search_type("/PID-\\d+/") == "REGEX"
    assert TagNormalizer.detect_search_type("regex:SN-[0-9]+") == "REGEX"


def test_spatial_phrase_matcher_union_bbox():
    """Verify that multi-word phrase matching correctly unions component bounding boxes."""
    doc_id = uuid4()
    page_id = uuid4()

    # Create 3 words on the same horizontal baseline (y=500.0)
    w1 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="FEEDWATER",
        normalized_text="FEEDWATER",
        bbox=BoundingBox(x=100.0, y=500.0, width=80.0, height=12.0),
        confidence=1.00,
        reading_order=1,
    )
    w2 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="CONTROL",
        normalized_text="CONTROL",
        bbox=BoundingBox(x=185.0, y=500.0, width=60.0, height=12.0),
        confidence=1.00,
        reading_order=2,
    )
    w3 = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="VALVE",
        normalized_text="VALVE",
        bbox=BoundingBox(x=250.0, y=500.0, width=50.0, height=12.0),
        confidence=1.00,
        reading_order=3,
    )

    regions = [w1, w2, w3]
    allowed_modes = {MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR}

    hits = PhraseMatcher.find_phrase_hits_on_page(
        page_number=1,
        regions=regions,
        phrase_query="FEEDWATER CONTROL VALVE",
        allowed_modes=allowed_modes,
    )

    assert len(hits) == 1
    hit = hits[0]
    assert hit.matched_text == "FEEDWATER CONTROL VALVE"
    assert hit.is_phrase is True
    assert hit.match_tier == MatchTier.EXACT_NATIVE
    # Bounding box should span x: 100 to 250+50 = 300 (width: 200.0)
    assert hit.bbox.x == 100.0
    assert hit.bbox.y == 500.0
    assert hit.bbox.width == 200.0
    assert hit.bbox.height == 12.0


def test_boolean_evaluator_rpn():
    """Verify Boolean evaluator shunting-yard RPN conversion."""
    tokens = BooleanQueryEvaluator.tokenize("PT-001A AND (TRANSMITTER OR SENSOR)")
    rpn = BooleanQueryEvaluator.to_rpn(tokens)
    assert "PT-001A" in rpn
    assert "TRANSMITTER" in rpn
    assert "SENSOR" in rpn
    assert "OR" in rpn
    assert "AND" in rpn


def test_bbox_distance_calculation():
    """Verify Euclidean distance between two bounding box centers."""
    b1 = BoundingBox(x=0.0, y=0.0, width=10.0, height=10.0)  # center (5, 5)
    b2 = BoundingBox(x=30.0, y=40.0, width=10.0, height=10.0)  # center (35, 45)
    # dx = 30, dy = 40 => hypot = 50.0
    assert bbox_distance(b1, b2) == pytest.approx(50.0)


def test_stacked_bubble_tag_matching():
    """
    Verify vertically stacked instrument balloon / bubble tags
    (e.g. 'PT' on top, '001A' on bottom inside a circular bubble).
    """
    doc_id = uuid4()
    page_id = uuid4()

    # Top line of circle bubble: 'PT' at y=450
    r_top = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="PT",
        normalized_text="PT",
        bbox=BoundingBox(x=100.0, y=450.0, width=20.0, height=10.0),
        confidence=1.00,
        reading_order=1,
    )
    # Bottom line of circle bubble: '001A' at y=436 (directly below PT)
    r_bot = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="001A",
        normalized_text="001A",
        bbox=BoundingBox(x=95.0, y=436.0, width=30.0, height=10.0),
        confidence=1.00,
        reading_order=2,
    )

    regions = [r_top, r_bot]
    allowed_modes = {MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR}

    hits = PhraseMatcher.find_stacked_bubble_hits_on_page(
        page_number=1,
        regions=regions,
        tag_query="PT 001A",
        allowed_modes=allowed_modes,
    )

    assert len(hits) == 1
    hit = hits[0]
    assert hit.matched_text == "PT-001A"
    assert hit.page_number == 1
    assert "BUBBLE TAG" in hit.context_snippet
    # Union bbox must cover both lines of the circle: x from 95 to 125, y from 436 to 460
    assert hit.bbox.x == 95.0
    assert hit.bbox.y == 436.0
    assert hit.bbox.width == 30.0
    assert hit.bbox.height == 24.0


@pytest.mark.anyio
async def test_powerful_search_e2e_api():
    """Comprehensive end-to-end test on golden digital_sample.pdf."""
    assert DIGITAL_PDF.exists()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Step 1: Upload document
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("digital_sample.pdf", f, "application/pdf")}
            upload_res = await client.post("/api/v1/documents/upload", files=files)

        assert upload_res.status_code == 202
        doc_id = upload_res.json()["document_id"]

        # Run pipeline synchronously for testing
        await DocumentService.process_document_pipeline(
            document_id=doc_id,
            pdf_path=DIGITAL_PDF,
        )

        # 1. Deterministic Tag Search: 'PT-001A'
        res_tag = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": "PT 001A"},
        )
        assert res_tag.status_code == 200
        d_tag = res_tag.json()
        assert d_tag["total_hits"] >= 1
        assert d_tag["search_type_applied"] == "TAG"
        assert d_tag["execution_time_ms"] >= 0.0

        # 2. Multi-Word Phrase Search: '"FEEDWATER CONTROL VALVE"'
        res_phrase = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": '"FEEDWATER CONTROL VALVE"'},
        )
        assert res_phrase.status_code == 200
        d_phrase = res_phrase.json()
        assert d_phrase["total_hits"] >= 1
        assert d_phrase["search_type_applied"] == "PHRASE"
        first_phrase_hit = d_phrase["hits"][0]
        assert "FEEDWATER" in first_phrase_hit["matched_text"]
        assert first_phrase_hit["page_number"] == 2
        assert first_phrase_hit["is_phrase"] is True

        # 3. Wildcard Search: 'PID-*'
        res_wildcard = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": "PID-*"},
        )
        assert res_wildcard.status_code == 200
        d_wild = res_wildcard.json()
        assert d_wild["total_hits"] >= 2
        assert d_wild["search_type_applied"] == "WILDCARD"

        # 4. Regex Search: '/PID-\\d+/'
        res_regex = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": "/PID-\\d+/"},
        )
        assert res_regex.status_code == 200
        d_regex = res_regex.json()
        assert d_regex["total_hits"] >= 2
        assert d_regex["search_type_applied"] == "REGEX"

        # 5. Boolean Search: 'TRANSMITTER AND CALIBRATION' (should be on Page 3)
        res_bool_and = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": "TRANSMITTER AND CALIBRATION"},
        )
        assert res_bool_and.status_code == 200
        d_and = res_bool_and.json()
        assert d_and["total_hits"] >= 1
        assert d_and["search_type_applied"] == "BOOLEAN"
        # Verify hit is on page 3
        pages_found = {h["page_number"] for h in d_and["hits"]}
        assert 3 in pages_found

        # 6. Boolean Search with NOT: 'TRANSMITTER NOT CALIBRATION' (should be on Pages 1 & 2, but NOT Page 3)
        res_bool_not = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": "TRANSMITTER NOT CALIBRATION"},
        )
        assert res_bool_not.status_code == 200
        d_not = res_bool_not.json()
        pages_not = {h["page_number"] for h in d_not["hits"]}
        assert 3 not in pages_not
        assert 1 in pages_not or 2 in pages_not

        # 7. Spatial Proximity: 'SUCTION NEAR/100 TRANSMITTER'
        res_near = await client.post(
            f"/api/v1/documents/{doc_id}/search",
            json={"query": "SUCTION NEAR/100 TRANSMITTER"},
        )
        assert res_near.status_code == 200
        d_near = res_near.json()
        assert d_near["total_hits"] >= 1
        assert "PROXIMITY" in d_near["hits"][0]["context_snippet"]


def test_spatial_containment_and_consensus_deduplication():
    """
    Verify that multi-method hits (word, containing block, table row, and OCR)
    at the same physical coordinate are fused into a single hit with tight bounding box.
    """
    doc_id = uuid4()
    page_id = uuid4()

    # 1. Precise native word region
    word_region = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="Name",
        normalized_text="Name",
        bbox=BoundingBox(x=100.0, y=200.0, width=40.0, height=12.0),
        confidence=1.00,
        reading_order=1,
    )

    # 2. Large containing block region
    block_region = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="Father's / Husband's Name :",
        normalized_text="Father's / Husband's Name :",
        bbox=BoundingBox(x=95.0, y=196.0, width=280.0, height=18.0),
        confidence=1.00,
        reading_order=2,
    )

    # 3. Giant table row region
    row_region = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="NATIVE",
        raw_text="2. Father's / Husband's Name : ________________",
        normalized_text="2. Father's / Husband's Name : ________________",
        bbox=BoundingBox(x=90.0, y=190.0, width=400.0, height=25.0),
        confidence=1.00,
        reading_order=3,
    )

    # 4. OCR duplicate with slight shift
    ocr_region = PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type="OCR",
        raw_text="Name",
        normalized_text="Name",
        bbox=BoundingBox(x=100.5, y=200.2, width=39.5, height=11.8),
        confidence=0.88,
        reading_order=4,
    )

    # Execute universal search across all regions
    regions_by_page = {1: [word_region, block_region, row_region, ocr_region]}
    allowed_modes = {MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR, MatchTier.NORMALIZED_VARIANT, MatchTier.OCR_CONFUSION}

    hits = SearchService._execute_universal_search(
        regions_by_page=regions_by_page,
        query="Name",
        allowed_modes=allowed_modes,
        include_fuzzy=False,
    )

    # Exactly 1 hit must survive for this location
    assert len(hits) == 1
    survivor = hits[0]
    # Tight bounding box preserved
    assert survivor.bbox.width <= 45.0
    assert survivor.bbox.height <= 15.0
    # Highest quality tier and confidence preserved
    assert survivor.match_tier == MatchTier.EXACT_NATIVE
    assert survivor.confidence == 1.00


def test_methanol_per_page_occurrence_counts_and_pagination():
    """Verify facets.by_page reports exact per-page occurrence counts across all pages even when paginated."""
    from pdfpack_common.models import PageInventoryRecord, PageRoute, PageStatus, SearchFilters

    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="methanol_plant.pdf",
        storage_path="/tmp/methanol_plant.pdf",
        sha256=f"sha-{doc_id.hex}",
        file_size=1024,
        organization_id="org-test",
        workstation_id="ws-test",
    )

    inv = [
        PageInventoryRecord(
            page_number=p_num,
            width_points=612.0,
            height_points=792.0,
            route=PageRoute.NATIVE_DIGITAL,
        )
        for p_num in range(1, 26)
    ]
    pid_map = repo.add_pages_bulk(doc_id, inv)

    expected_by_page = {}
    all_regions = []
    statuses = []
    for p_num in range(1, 26):
        occ_count = 1 + (p_num % 4)  # 1..4 occurrences per page across 25 pages (> top_pages cap of 20)
        expected_by_page[p_num] = occ_count
        for idx in range(occ_count):
            all_regions.append(
                PageTextRegion(
                    page_id=pid_map[p_num],
                    document_id=doc_id,
                    source_type="NATIVE",
                    region_kind="WORD",
                    raw_text="METHANOL",
                    normalized_text="METHANOL",
                    bbox=BoundingBox(x=50.0 + idx * 90.0, y=500.0, width=60.0, height=12.0),
                    confidence=1.0,
                    reading_order=idx + 1,
                )
            )
        statuses.append((p_num, PageStatus.INDEXED, None))

    repo.add_regions_and_statuses_batch(doc_id, all_regions, statuses)

    res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="METHANOL", limit=5, offset=0, include_facets=True),
    )

    assert res.total_hits == sum(expected_by_page.values())
    assert len(res.hits) == 5
    assert res.pagination is not None
    assert res.pagination.has_more is True
    assert res.facets is not None
    assert len(res.facets.by_page) == 25
    assert {item.page_number: item.count for item in res.facets.by_page} == expected_by_page

    # On-demand single-page highlight-all fetch returns every occurrence on page 25
    page25_res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query="METHANOL",
            include_all=True,
            include_facets=False,
            include_context=False,
            filters=SearchFilters(page_numbers=[25]),
        ),
    )
    assert len(page25_res.hits) == expected_by_page[25]
    assert all(h.page_number == 25 for h in page25_res.hits)

