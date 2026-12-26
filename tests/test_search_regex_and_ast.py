"""Tests for AST ReDoS rejection, regex literal extraction, Boolean AST, and proximity metrics."""

from uuid import uuid4
import pytest

from pdfpack_common.boolean_eval import BooleanQueryEvaluator, bbox_edge_distance
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.regex_utils import compile_safe_regex
from pdfpack_common.search_errors import QuerySyntaxError, RegexValidationError
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService


@pytest.mark.parametrize(
    "bad_pattern",
    [
        "/(a+)+/",
        "/((a+)|b)+/",
        "/(a{1,5})+/",
        "/(a|aa)+/",
        r"/(foo)\1+/",
        "/((((a))))/",
        "/[unclosed/",
        "/" + "A" * 130 + "/",
    ],
)
def test_ast_redos_and_syntax_rejection(bad_pattern):
    with pytest.raises(RegexValidationError):
        compile_safe_regex(bad_pattern)


def test_regex_required_literal_extraction():
    c1 = compile_safe_regex(r"/PID-\d{3}[A-Z]?/")
    assert "PID-" in c1.required_literals
    assert c1.literals_match_any is False

    c2 = compile_safe_regex(r"/(PT-|FV-)\d{3}/")
    assert set(c2.required_literals) == {"PT-", "FV-"}
    assert c2.literals_match_any is True


def test_boolean_parenthesized_detection_and_syntax_errors():
    assert TagNormalizer.classify_query_type("PT-001A AND(VALVE OR PUMP)") == "BOOLEAN"
    assert TagNormalizer.classify_query_mode_detail("SUCTION NEAR/50 VALVE") == "PROXIMITY"
    assert TagNormalizer.detect_search_type("SUCTION NEAR/50 VALVE") == "BOOLEAN"

    with pytest.raises(QuerySyntaxError):
        BooleanQueryEvaluator.parse("(VALVE AND PUMP")
    with pytest.raises(QuerySyntaxError):
        BooleanQueryEvaluator.parse("AND VALVE")
    with pytest.raises(QuerySyntaxError):
        BooleanQueryEvaluator.parse("VALVE AND ()")


def test_boolean_ast_with_regex_spec_and_edge_proximity(tmp_path):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 ast")
    repo.create_document(
        doc_id=doc_id,
        filename=f"ast_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_ast",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

    p1 = repo.add_page(doc_id, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    repo.update_page_status(doc_id, 1, PageStatus.INDEXED)
    repo.add_regions(doc_id, [
        PageTextRegion(page_id=p1, document_id=doc_id, source_type="NATIVE", raw_text="FV-102B", normalized_text="FV-102B", bbox=BoundingBox(x=10, y=500, width=200, height=12), confidence=1.0, reading_order=0, region_kind="WORD"),
        PageTextRegion(page_id=p1, document_id=doc_id, source_type="NATIVE", raw_text="200PSI", normalized_text="200PSI", bbox=BoundingBox(x=220, y=500, width=40, height=12), confidence=1.0, reading_order=1, region_kind="WORD"),
    ])

    p2 = repo.add_page(doc_id, PageInventoryRecord(page_number=2, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    repo.update_page_status(doc_id, 2, PageStatus.INDEXED)
    repo.add_regions(doc_id, [
        PageTextRegion(page_id=p2, document_id=doc_id, source_type="NATIVE", raw_text="FV-999", normalized_text="FV-999", bbox=BoundingBox(x=10, y=500, width=40, height=12), confidence=1.0, reading_order=0, region_kind="WORD"),
        PageTextRegion(page_id=p2, document_id=doc_id, source_type="NATIVE", raw_text="SPARE", normalized_text="SPARE", bbox=BoundingBox(x=60, y=500, width=40, height=12), confidence=1.0, reading_order=1, region_kind="WORD"),
        PageTextRegion(page_id=p2, document_id=doc_id, source_type="NATIVE", raw_text="50PSI", normalized_text="50PSI", bbox=BoundingBox(x=110, y=500, width=40, height=12), confidence=1.0, reading_order=2, region_kind="WORD"),
    ])

    # Regex + Spec inside Boolean AST
    res = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query=r"(/FV-\d+B?/ AND >=150PSI) NOT SPARE"),
    )
    assert res.total_hits >= 1
    assert {h.page_number for h in res.hits} == {1}

    # EDGE gap distance is 10pt, while CENTER distance is 130pt
    b1 = BoundingBox(x=10, y=500, width=200, height=12)
    b2 = BoundingBox(x=220, y=500, width=40, height=12)
    assert bbox_edge_distance(b1, b2) == pytest.approx(10.0)

    res_center = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="FV-102B NEAR 200PSI", proximity_distance=25.0, proximity_metric="CENTER"),
    )
    assert res_center.total_hits == 0

    res_edge = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="FV-102B NEAR 200PSI", proximity_distance=25.0, proximity_metric="EDGE"),
    )
    assert res_edge.total_hits == 2
    assert all("PROXIMITY" in h.context_snippet for h in res_edge.hits)
