"""Tests for fuzzy search candidate pruning and case-sensitive search modes."""

from uuid import uuid4

from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
)
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService


def _seed_doc(tmp_path, texts):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 test")
    repo.create_document(
        doc_id=doc_id,
        filename=f"doc_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_search_opts",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    repo.add_page(
        doc_id,
        PageInventoryRecord(
            page_number=1,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.update_page_status(doc_id, 1, PageStatus.INDEXED)
    regions = [
        PageTextRegion(
            page_id=uuid4(),
            document_id=doc_id,
            source_type="NATIVE",
            raw_text=text,
            normalized_text=text.upper(),
            bbox=BoundingBox(x=10.0, y=10.0 + i * 20.0, width=80.0, height=12.0),
            confidence=1.0,
        )
        for i, text in enumerate(texts)
    ]
    repo.add_regions(doc_id, regions)
    return doc_id


def test_fuzzy_search_finds_single_char_typo_without_pruning(tmp_path):
    doc_id = _seed_doc(tmp_path, ["VALVE", "PRESSURE TRANSMITTER"])

    # Without fuzzy, typo returns 0 hits
    res_strict = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="VALV", include_fuzzy=False),
    )
    assert res_strict.total_hits == 0

    # With fuzzy, typo finds VALVE (not pruned away)
    res_fuzzy = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="VALV", include_fuzzy=True),
    )
    assert res_fuzzy.total_hits >= 1
    assert any(h.matched_text == "VALVE" for h in res_fuzzy.hits)
    assert any(h.match_tier == MatchTier.FUZZY_CANDIDATE for h in res_fuzzy.hits)

    # Also catches 1-edit typo inside a multi-word line region
    res_line_fuzzy = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="TRANSMITER", include_fuzzy=True),
    )
    assert res_line_fuzzy.total_hits >= 1
    assert any("TRANSMITTER" in h.matched_text for h in res_line_fuzzy.hits)


def test_case_sensitive_respected_across_modes(tmp_path):
    doc_id = _seed_doc(tmp_path, ["Valve", "VALVE", "Pt-001A", "PT-001A", "PID-100", "pid-100"])

    # Word mode
    res_word_cs = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="Valve", case_sensitive=True)
    )
    assert [h.matched_text for h in res_word_cs.hits] == ["Valve"]

    # Tag mode
    res_tag_cs = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="Pt-001A", case_sensitive=True)
    )
    assert [h.matched_text for h in res_tag_cs.hits] == ["Pt-001A"]

    # Wildcard mode
    res_wc_cs = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="Pt-*", case_sensitive=True)
    )
    assert [h.matched_text for h in res_wc_cs.hits] == ["Pt-001A"]

    # Regex mode
    res_rx_cs = SearchService.execute_search(
        doc_id, SearchQueryRequest(query=r"/PID-\d+/", case_sensitive=True)
    )
    assert [h.matched_text for h in res_rx_cs.hits] == ["PID-100"]

    # Default case-insensitive still matches both
    res_ci = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="Pt-*", case_sensitive=False)
    )
    assert sorted(h.matched_text for h in res_ci.hits) == ["PT-001A", "Pt-001A"]
