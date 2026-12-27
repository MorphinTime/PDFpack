"""Regression tests for OCR reading order, vector-CAD quality, symbol pruning, and search recall."""

from __future__ import annotations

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
    SearchQueryRequest,
    SearchType,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.ranking import build_context_snippet
from pdfpack_common.search_lexicon import build_symspell_delete_rows
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_worker.tasks.ocr import _sort_regions_reading_order


def _seed_doc(tmp_path, pages_regions):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 quality")
    repo.create_document(
        doc_id=doc_id,
        filename=f"qual_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_quality",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    for p_num, reg_specs in enumerate(pages_regions, start=1):
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(
                page_number=p_num,
                width_points=595.0,
                height_points=842.0,
                route=PageRoute.SCANNED_RASTER,
            ),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = [
            PageTextRegion(
                page_id=p_id,
                document_id=doc_id,
                source_type=src,
                raw_text=raw,
                normalized_text=TagNormalizer.normalize_text(raw),
                bbox=bb,
                confidence=90.0 if src == "OCR" else 1.0,
                reading_order=idx,
                region_kind=kind,
            )
            for idx, (raw, bb, src, kind) in enumerate(reg_specs)
        ]
        repo.add_regions(doc_id, regs)
    return doc_id


def test_sort_regions_reading_order_restores_270_vertical_phrases():
    """Confidence-scrambled OCR words from a 270°-rotated schematic must sort in reading order."""
    # Exact layout from NA0331 p10: RESERVED FOR PROFIBUS SLAVE MODULE running bottom-to-top (y increasing)
    raw = [
        {"raw_text": "SLAVE", "bbox": BoundingBox(x=289.4, y=385.5, width=10.4, height=33.1), "confidence": 96.0},
        {"raw_text": "MODULE", "bbox": BoundingBox(x=289.4, y=439.9, width=10.4, height=56.9), "confidence": 96.0},
        {"raw_text": "PROFIBUS", "bbox": BoundingBox(x=289.4, y=303.1, width=10.4, height=70.2), "confidence": 96.0},
        {"raw_text": "RESERVED", "bbox": BoundingBox(x=289.4, y=178.5, width=10.4, height=72.7), "confidence": 96.0},
        {"raw_text": "FOR", "bbox": BoundingBox(x=289.4, y=260.0, width=10.4, height=30.0), "confidence": 95.0},
    ]
    ordered = _sort_regions_reading_order(raw, pil_angle=270, page_w=595.0, page_h=842.0)
    assert [r["raw_text"] for r in ordered] == ["RESERVED", "FOR", "PROFIBUS", "SLAVE", "MODULE"]


def test_phrase_and_snippet_work_on_270_rotated_ocr_page(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("RESERVED", BoundingBox(x=289.4, y=178.5, width=10.4, height=72.7), "OCR", "OCR_WORD"),
                ("FOR", BoundingBox(x=289.4, y=260.0, width=10.4, height=30.0), "OCR", "OCR_WORD"),
                ("PROFIBUS", BoundingBox(x=289.4, y=303.1, width=10.4, height=70.2), "OCR", "OCR_WORD"),
                ("SLAVE", BoundingBox(x=289.4, y=385.5, width=10.4, height=33.1), "OCR", "OCR_WORD"),
                ("MODULE", BoundingBox(x=289.4, y=439.9, width=10.4, height=56.9), "OCR", "OCR_WORD"),
            ]
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="PROFIBUS SLAVE", search_type=SearchType.PHRASE))
    assert res.total_hits == 1
    assert res.hits[0].matched_text == "PROFIBUS SLAVE"

    regs = repo.get_regions_by_page(doc_id)[1]
    snippet, _ = build_context_snippet(regs[2].bbox, "PROFIBUS", regs)
    assert snippet.index("RESERVED") < snippet.index("PROFIBUS") < snippet.index("SLAVE") < snippet.index("MODULE")


def test_symbol_tags_not_pruned_by_strict_trigram_on_ocr_confusion(tmp_path):
    """Queries with +, /, ', - must still find OCR lookalikes and double-dash/equals variants."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [("BLANK", BoundingBox(x=10, y=10, width=40, height=12), "OCR", "OCR_WORD")],
            [
                ("NAO331/U16/001", BoundingBox(x=100, y=100, width=90, height=12), "OCR", "OCR_WORD"),
                ("NA0331/01\u2014-03", BoundingBox(x=100, y=130, width=90, height=12), "OCR", "OCR_WORD"),
                ("+R3-TO1A", BoundingBox(x=100, y=160, width=60, height=12), "OCR", "OCR_WORD"),
                ("+0NSKID-700", BoundingBox(x=100, y=190, width=70, height=12), "OCR", "OCR_WORD"),
                ("+R3\u2014-RLEMS2", BoundingBox(x=100, y=220, width=70, height=12), "OCR", "OCR_WORD"),
                ("+R3=RL13", BoundingBox(x=100, y=250, width=60, height=12), "OCR", "OCR_WORD"),
                ("\u00a3015726", BoundingBox(x=100, y=280, width=55, height=12), "OCR", "OCR_WORD"),
                ("L02004/15.07\u00a2", BoundingBox(x=100, y=310, width=80, height=12), "OCR", "OCR_WORD"),
                ("0219/17.11\u20ac", BoundingBox(x=100, y=340, width=75, height=12), "OCR", "OCR_WORD"),
                ("525451", BoundingBox(x=100, y=370, width=50, height=12), "OCR", "OCR_WORD"),
                ("F.O\u2019MAHONY", BoundingBox(x=100, y=400, width=70, height=12), "OCR", "OCR_WORD"),
                ("SIEMENS", BoundingBox(x=100, y=430, width=60, height=12), "OCR", "OCR_WORD"),
            ],
        ],
    )
    # Clear warm caches so persistent SQLite pruning paths run
    repo.doc_word_index.pop(doc_id, None)
    repo.regions_by_page_cache.pop(doc_id, None)
    repo.regions.pop(doc_id, None)

    for q in [
        "NA0331/U16/001",
        "NA0331/01-03",
        "+R3-T01A",
        "+ONSKID-700",
        "R3-RLEMS2",
        "+R3-RL13",
        "E015726",
        "525-451",
        "F.O'MAHONY",
    ]:
        res = SearchService.execute_search(doc_id, SearchQueryRequest(query=q))
        assert res.total_hits >= 1, f"Expected hit for {q!r}, got 0 (prune={res.pruning_strategy})"
        assert all(h.page_number == 2 for h in res.hits)

    # Inside Boolean AST as well
    res_bool = SearchService.execute_search(doc_id, SearchQueryRequest(query="+R3-T01A AND SIEMENS"))
    assert res_bool.total_hits >= 2
    assert {h.page_number for h in res_bool.hits} == {2}


def test_fuzzy_matches_compound_schematic_subtokens(tmp_path):
    """Fuzzy mode & SymSpell deletes must find typos inside slash/equals-delimited compounds."""
    rows = build_symspell_delete_rows(
        "doc1",
        {
            "L5501E/=JB66/1.08E": {"term_compact": "L5501E=JB66108E"},
            "NETWORK-NODE04-SLOT02": {"term_compact": "NETWORKNODE04SLOT02"},
        },
        max_dist=2,
    )
    dks = {dk for _, dk, _ in rows}
    assert "JB66" in dks
    assert "NODE04" in dks

    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("L5501E/=JB66/1.08E", BoundingBox(x=10, y=100, width=110, height=12), "OCR", "OCR_WORD"),
                ("Network\u2014Node04-Slot02", BoundingBox(x=10, y=130, width=130, height=12), "OCR", "OCR_WORD"),
            ]
        ],
    )
    repo.doc_word_index.pop(doc_id, None)
    repo.regions_by_page_cache.pop(doc_id, None)
    repo.regions.pop(doc_id, None)

    res_jb = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="JB68", search_type=SearchType.FUZZY, fuzzy_max_distance=1)
    )
    assert res_jb.total_hits == 1
    assert res_jb.hits[0].match_tier == MatchTier.FUZZY_CANDIDATE

    res_node = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="Ndoe04", search_type=SearchType.FUZZY, fuzzy_max_distance=1)
    )
    assert res_node.total_hits == 1


def test_cad_stitcher_rejects_mixed_case_english_prose():
    doc_id = uuid4()
    page_id = uuid4()

    def _mk(words):
        return [
            PageTextRegion(
                id=uuid4(),
                page_id=page_id,
                document_id=doc_id,
                source_type="NATIVE",
                raw_text=w,
                normalized_text=TagNormalizer.normalize_text(w) or w,
                bbox=BoundingBox(x=x, y=500.0, width=width, height=12.0),
                confidence=1.0,
                reading_order=i,
                region_kind="WORD",
            )
            for i, (w, x, width) in enumerate(words)
        ]

    # Normal CV prose: "Teacher with 4 years" and "•Parent-Teacher Communication"
    assert NativeExtractionEngine._stitch_horizontal_cad_glyphs(
        _mk([("Teacher", 10.0, 40.0), ("with", 53.0, 22.0), ("4", 78.0, 7.0)]), doc_id, page_id, 10
    ) == []
    assert NativeExtractionEngine._stitch_horizontal_cad_glyphs(
        _mk([("\u2022Parent-Teacher", 10.0, 75.0), ("Communication", 88.0, 72.0)]), doc_id, page_id, 10
    ) == []


def test_looks_sideways_by_bboxes_respects_pil_angle():
    """Tall word boxes in PDF frame mean sideways at pil_angle=0, upright at pil_angle=270."""
    from pdfpack_worker.tasks.ocr import _looks_sideways_by_bboxes

    tall_words = [
        {"raw_text": f"WORD{i}", "bbox": BoundingBox(x=20.0 * i, y=100.0, width=8.0, height=32.0)}
        for i in range(12)
    ]
    assert _looks_sideways_by_bboxes(tall_words, pil_angle=0) is True
    assert _looks_sideways_by_bboxes(tall_words, pil_angle=270) is False
    assert _looks_sideways_by_bboxes(tall_words, pil_angle=90) is False

    wide_words = [
        {"raw_text": f"WORD{i}", "bbox": BoundingBox(x=20.0, y=20.0 * i, width=32.0, height=8.0)}
        for i in range(12)
    ]
    assert _looks_sideways_by_bboxes(wide_words, pil_angle=0) is False
    assert _looks_sideways_by_bboxes(wide_words, pil_angle=270) is True
