"""Regression tests for SearchGuidePopover end-to-end filter semantics."""

from uuid import uuid4

from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchFilters,
    SearchQueryRequest,
    SearchSortBy,
    SearchType,
)


def _mk(doc_id, page_id, text, x, y, w, h, source="NATIVE", kind="WORD", order=0, conf=1.0):
    return PageTextRegion(
        document_id=doc_id,
        page_id=page_id,
        source_type=source,
        raw_text=text,
        normalized_text=text.upper(),
        bbox=BoundingBox(x=x, y=y, width=w, height=h),
        confidence=conf,
        reading_order=order,
        region_kind=kind,
    )


def _seed_matrix_doc(tmp_path):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 filter-matrix")
    repo.create_document(
        doc_id=doc_id,
        filename=f"matrix_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_filter_matrix",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

    p1 = repo.add_page(
        doc_id,
        PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.HYBRID_MIXED),
    )
    p2 = repo.add_page(
        doc_id,
        PageInventoryRecord(page_number=2, width_points=612, height_points=792, route=PageRoute.HYBRID_MIXED),
    )
    repo.update_page_status(doc_id, 1, PageStatus.INDEXED)
    repo.update_page_status(doc_id, 2, PageStatus.INDEXED)

    repo.add_regions(
        doc_id,
        [
            # Four overlapping regions on the exact same bbox
            _mk(doc_id, p1, "VALVE", 10, 700, 40, 12, "NATIVE", "WORD", 1, 1.0),
            _mk(doc_id, p1, "VALVE", 10, 700, 40, 12, "OCR", "OCR_WORD", 2, 0.95),
            _mk(doc_id, p1, "VALVE", 10, 700, 40, 12, "NATIVE", "TABLE_CELL", 3, 1.0),
            _mk(doc_id, p1, "VALVE", 10, 700, 40, 12, "NATIVE", "ANNOTATION", 4, 1.0),
            # Exact tag, phrase, and spec
            _mk(doc_id, p1, "PT-001A", 10, 650, 45, 16, "NATIVE", "BUBBLE", 5, 1.0),
            _mk(doc_id, p1, "FEEDWATER", 10, 600, 60, 12, "NATIVE", "WORD", 6, 1.0),
            _mk(doc_id, p1, "CONTROL", 76, 600, 50, 12, "NATIVE", "WORD", 7, 1.0),
            _mk(doc_id, p1, "150", 10, 550, 22, 12, "NATIVE", "WORD", 8, 1.0),
            _mk(doc_id, p1, "PSI", 36, 550, 22, 12, "NATIVE", "WORD", 9, 1.0),
            # Wide boxes for EDGE vs CENTER proximity (center dist=110, edge dist=10)
            _mk(doc_id, p1, "SUCTION", 10, 450, 100, 12, "NATIVE", "WORD", 10, 1.0),
            _mk(doc_id, p1, "PUMP", 120, 450, 100, 12, "NATIVE", "WORD", 11, 1.0),
        ],
    )
    repo.add_regions(
        doc_id,
        [
            _mk(doc_id, p2, "PT-O01A", 10, 700, 45, 12, "OCR", "OCR_WORD", 1, 0.90),
            _mk(doc_id, p2, "PT 001A", 10, 660, 45, 12, "NATIVE", "WORD", 2, 1.0),
            _mk(doc_id, p2, "COMPRESOR", 10, 600, 70, 12, "OCR", "OCR_WORD", 3, 0.85),
            _mk(doc_id, p2, "COMPREZZOR", 10, 560, 75, 12, "OCR", "OCR_WORD", 4, 0.85),
            _mk(doc_id, p2, "compressor", 10, 520, 70, 12, "NATIVE", "WORD", 5, 1.0),
        ],
    )
    return doc_id


def test_overlapping_source_and_region_kind_filters_survive_nms(tmp_path):
    doc_id = _seed_matrix_doc(tmp_path)

    ocr_res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="VALVE", filters=SearchFilters(source_types=["OCR"])),
    )
    assert ocr_res.total_hits == 1
    assert ocr_res.hits[0].source_type == "OCR"
    assert ocr_res.hits[0].region_kind == "OCR_WORD"

    for kind in ("TABLE_CELL", "ANNOTATION", "OCR_WORD", "WORD"):
        res = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(query="VALVE", filters=SearchFilters(region_kinds=[kind])),
        )
        assert res.total_hits == 1, f"Expected 1 hit for region_kind={kind}"
        assert res.hits[0].region_kind == kind


def test_case_sensitive_fuzzy_does_not_match_wrong_case(tmp_path):
    doc_id = _seed_matrix_doc(tmp_path)

    res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query="COMPRESSOR",
            include_fuzzy=True,
            fuzzy_max_distance=2,
            case_sensitive=True,
        ),
    )
    matched = {h.matched_text for h in res.hits}
    assert "COMPRESOR" in matched
    assert "COMPREZZOR" in matched
    assert "compressor" not in matched


def test_tier_filter_does_not_relabel_exact_hits_as_normalized_variant(tmp_path):
    doc_id = _seed_matrix_doc(tmp_path)

    for q, mode in [
        (">=150 PSI", SearchType.SPEC_RANGE),
        (r"/PT-00[1-5][A-B]/", SearchType.REGEX),
        ("PT-*", SearchType.WILDCARD),
        ("FEEDWATER CONTROL", SearchType.PHRASE),
    ]:
        res = SearchService.execute_search(
            doc_id,
            SearchQueryRequest(
                query=q,
                search_type=mode,
                modes=[MatchTier.NORMALIZED_VARIANT],
            ),
        )
        assert res.total_hits == 0, f"Unexpected relabeled hit for {mode.value}: {res.hits}"

    exact_mismatch = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query="PT-001A",
            search_type=SearchType.EXACT,
            modes=[MatchTier.OCR_CONFUSION],
        ),
    )
    assert exact_mismatch.total_hits == 0


def test_proximity_distance_metric_and_sort_modes(tmp_path):
    doc_id = _seed_matrix_doc(tmp_path)

    res_center = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query="SUCTION NEAR PUMP",
            search_type=SearchType.PROXIMITY,
            proximity_distance=50,
            proximity_metric="CENTER",
        ),
    )
    assert res_center.total_hits == 0

    res_edge = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query="SUCTION NEAR PUMP",
            search_type=SearchType.PROXIMITY,
            proximity_distance=50,
            proximity_metric="EDGE",
        ),
    )
    assert res_edge.total_hits == 2

    by_conf = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="PT-001A", sort_by=SearchSortBy.CONFIDENCE),
    )
    confs = [h.confidence for h in by_conf.hits]
    assert confs == sorted(confs, reverse=True)
