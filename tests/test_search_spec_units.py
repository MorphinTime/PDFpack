"""Tests for engineering spec, unit conversion, tolerance, DN<->inch, and B-tree range search."""

from uuid import uuid4

from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
    SearchType,
    SpecDimension,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.spec_units import parse_spec_query
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService


def _seed_spec_doc(tmp_path):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 spec")
    repo.create_document(
        doc_id=doc_id,
        filename=f"spec_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_spec",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

    pages = [
        # Page 1: split two-token pressure (35 + PSI -> ~2.41 bar) & 2" pipe
        ["DESIGN", "35", "PSI", '2"', "LINE", "PT-001A"],
        # Page 2: 10 bar (~145 PSI) and DN50 pipe
        ["RATING", "10", "bar", "DN50", "FLANGE"],
        # Page 3: 300 PSI and 152 PSI (inside 150 PSI +-5% = 142.5..157.5)
        ["MAX", "300PSI", "TEST", "152", "PSI", "VALVE"],
    ]
    for p_num, toks in enumerate(pages, start=1):
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(
                page_number=p_num,
                width_points=612.0,
                height_points=792.0,
                route=PageRoute.NATIVE_DIGITAL,
            ),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = [
            PageTextRegion(
                page_id=p_id,
                document_id=doc_id,
                source_type="NATIVE",
                raw_text=tok,
                normalized_text=TagNormalizer.normalize_text(tok) or tok,
                bbox=BoundingBox(x=40.0 + i * 50.0, y=600.0, width=42.0, height=12.0),
                confidence=1.0,
                reading_order=i,
                region_kind="WORD",
            )
            for i, tok in enumerate(toks)
        ]
        repo.add_regions(doc_id, regs)
    return doc_id


def test_parse_spec_query_avoids_tag_confusion():
    assert parse_spec_query("PT-001A") is None
    assert parse_spec_query("10-FV-102B") is None
    assert parse_spec_query("DN-50", allow_implicit_pipe_or_value=False) is None
    assert TagNormalizer.classify_query_type("PT-001A") == "TAG"
    assert TagNormalizer.classify_query_type("DN-50") == "TAG"

    q_cmp = parse_spec_query(">=150 PSI")
    assert q_cmp is not None and q_cmp.dimension == SpecDimension.PRESSURE
    q_rng = parse_spec_query("100..500")
    assert q_rng is not None and q_rng.dimension == SpecDimension.UNITLESS
    q_hr = parse_spec_query("100-500 PSI")
    assert q_hr is not None and q_hr.dimension == SpecDimension.PRESSURE
    q_tol = parse_spec_query("150 PSI ±5%")
    assert q_tol is not None and q_tol.min_value is not None and q_tol.max_value is not None
    q_dn = parse_spec_query("DN50", allow_implicit_pipe_or_value=True)
    assert q_dn is not None and q_dn.dimension == SpecDimension.NOMINAL_PIPE


def test_spec_range_unit_conversion_and_dn_equivalence(tmp_path):
    doc_id = _seed_spec_doc(tmp_path)

    # >=2 bar should match 35 PSI (~2.41 bar), 10 bar, 300 PSI, and 152 PSI across all 3 pages
    res_bar = SearchService.execute_search(doc_id, SearchQueryRequest(query=">=2 bar"))
    assert res_bar.search_type_applied == "SPEC_RANGE"
    assert res_bar.pruning_strategy == "SPEC_BTREE"
    assert {h.page_number for h in res_bar.hits} == {1, 2, 3}

    # 150 PSI +-5% matches 10 bar (~145.04 PSI) on page 2 and 152 PSI on page 3, NOT 35 or 300 PSI
    res_tol = SearchService.execute_search(doc_id, SearchQueryRequest(query="150 PSI ±5%"))
    assert {h.page_number for h in res_tol.hits} == {2, 3}

    # Explicit SPEC_RANGE mode for DN50 matches BOTH 2" (page 1) and DN50 (page 2)
    res_dn = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="DN50", search_type=SearchType.SPEC_RANGE)
    )
    assert res_dn.pruning_strategy == "SPEC_BTREE"
    assert {h.page_number for h in res_dn.hits} == {1, 2}
    assert any(h.matched_spec and h.matched_spec.get("equivalence") == 'DN50 = 2"' for h in res_dn.hits)

    # Unitless dot-dot range 100..200 matches 152 on page 3
    res_num = SearchService.execute_search(doc_id, SearchQueryRequest(query="100..200"))
    assert {h.page_number for h in res_num.hits} == {3}
