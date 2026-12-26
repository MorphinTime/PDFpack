"""Regression tests for PDFpack search & OCR pipeline loopholes.

Covers the NA033* / NA0331/U16/001 scenario and related bypasses across:
- Wildcard matching spanning delimiters (/, -, _, .) and OCR lookalikes (0<->O, 1<->I)
- Multi-hit extraction (finditer) inside composite BLOCK/TABLE_ROW regions
- Spatial NMS isolation (broad composite boxes never swallow distinct atomic hits)
- Split-token horizontal reassembly across adjacent OCR/CAD words
- Fail-safe pruning when FTS5 rows are missing or OCR lookalikes appear in compound tags
- Typographic punctuation folding (en-dash, fraction slash, NBSP)
- Phrase search with OCR lookalike words
- Hybrid/image-backed drawing OCR bypass guard
"""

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


def _seed_doc(tmp_path, pages_regions):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 regression")
    repo.create_document(
        doc_id=doc_id,
        filename=f"na0331_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_search_upgrade",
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
                route=PageRoute.SCANNED_RASTER,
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


def test_wildcard_matches_full_drawing_number_and_ocr_lookalike(tmp_path):
    """NA033* must detect both NA0331/01-03 and NAO331/U16/001 (letter O for digit 0)."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("NA0331/01-03", BoundingBox(x=100, y=300, width=90, height=14), "OCR", "OCR_WORD"),
                ("NAO331/U16/001", BoundingBox(x=100, y=120, width=105, height=14), "OCR", "OCR_WORD"),
            ]
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA033*"))
    matched = [h.matched_text for h in res.hits]
    assert "NA0331/01-03" in matched
    assert "NAO331/U16/001" in matched
    assert res.total_hits == 2

    tiers = {h.matched_text: h.match_tier for h in res.hits}
    assert tiers["NA0331/01-03"] == MatchTier.EXACT_OCR
    assert tiers["NAO331/U16/001"] == MatchTier.OCR_CONFUSION

    # Wildcard spanning slashes must also match both exact & confusion forms
    res_span = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA033*001"))
    assert res_span.total_hits == 1
    assert res_span.hits[0].matched_text == "NAO331/U16/001"


def test_wildcard_matches_split_ocr_drawing_number_tokens(tmp_path):
    """NA033* catches drawing numbers split across adjacent OCR tokens ('NA0331' + '/U16/001')."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("NA0331/01-03", BoundingBox(x=100, y=300, width=90, height=14), "OCR", "OCR_WORD"),
                ("NA0331", BoundingBox(x=100, y=120, width=45, height=14), "OCR", "OCR_WORD"),
                ("/U16/001", BoundingBox(x=147, y=120, width=55, height=14), "OCR", "OCR_WORD"),
            ]
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA033*001"))
    assert res.total_hits == 1
    assert res.hits[0].matched_text == "NA0331/U16/001"
    assert res.hits[0].bbox.x == 100.0
    assert res.hits[0].bbox.width == 102.0


def test_wildcard_and_nms_preserve_both_hits_inside_same_block(tmp_path):
    """finditer + NMS must preserve both ORDER NUMBER and DRAWING NUMBER even inside one block."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("NA0331/01-03", BoundingBox(x=100, y=300, width=90, height=14), "OCR", "OCR_WORD"),
                ("NA0331/U16/001", BoundingBox(x=100, y=120, width=105, height=14), "OCR", "OCR_WORD"),
                (
                    "ORDER NUMBER NA0331/01-03 MUSANDAM DRAWING NUMBER NA0331/U16/001",
                    BoundingBox(x=80, y=100, width=220, height=240),
                    "NATIVE",
                    "BLOCK",
                ),
            ]
        ],
    )
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA033*"))
    matched = sorted(h.matched_text for h in res.hits)
    assert matched == ["NA0331/01-03", "NA0331/U16/001"]


def test_missing_fts_rows_never_bypass_wildcard_or_regex_search(tmp_path):
    """Deleting FTS5 rows must fall back safely instead of returning 0 hits."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("NA0331/01-03", BoundingBox(x=100, y=300, width=90, height=14), "OCR", "OCR_WORD"),
                ("NA0331/U16/001", BoundingBox(x=100, y=120, width=105, height=14), "OCR", "OCR_WORD"),
            ]
        ],
    )
    with repo._get_connection() as conn:
        conn.execute("DELETE FROM text_regions_fts WHERE document_id = ?", (str(doc_id),))
        conn.commit()

    # Exact-mode wildcard (case_sensitive=True triggers literal FTS5 pruning path)
    res_wc = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="NA033*", case_sensitive=True)
    )
    assert res_wc.total_hits == 2

    res_rx = SearchService.execute_search(
        doc_id, SearchQueryRequest(query=r"/NA0331\/[A-Z0-9\-\/]+/", case_sensitive=True)
    )
    assert res_rx.total_hits == 2


def test_typographic_punctuation_folding_matches_ascii_queries(tmp_path):
    """En-dash, non-breaking hyphen, and fraction slash match ASCII '-' and '/' queries."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("NA0331\u204401\u201303", BoundingBox(x=100, y=300, width=90, height=14), "NATIVE", "WORD"),
                ("NA0331\u2044U16\u2044001", BoundingBox(x=100, y=120, width=105, height=14), "NATIVE", "WORD"),
            ]
        ],
    )
    res_exact = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="NA0331/01-03", search_type=SearchType.EXACT)
    )
    assert res_exact.total_hits == 1

    res_wc = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA0331/U16/*"))
    assert res_wc.total_hits == 1


def test_compound_tag_confusion_skeleton_pruning(tmp_path):
    """Searching NA0331 finds NAO331/U16/001 even though term_skeleton holds the whole compound."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [("COVER", BoundingBox(x=10, y=10, width=40, height=12), "NATIVE", "WORD")],
            [("NAO331/U16/001", BoundingBox(x=100, y=120, width=105, height=14), "OCR", "OCR_WORD")],
        ],
    )
    # Clear warm in-memory caches so DB pruning path is exercised directly
    repo.doc_word_index.pop(doc_id, None)
    repo.regions_by_page_cache.pop(doc_id, None)
    repo.regions.pop(doc_id, None)

    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="NA0331"))
    assert res.total_hits == 1
    assert res.hits[0].page_number == 2
    assert res.hits[0].match_tier == MatchTier.OCR_CONFUSION


def test_phrase_search_with_ocr_lookalike_not_pruned(tmp_path):
    """Phrase search must not drop pages where one word has an OCR lookalike."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("INDEX", BoundingBox(x=10, y=500, width=40, height=12), "NATIVE", "WORD"),
            ],
            [
                ("FEEDWA1ER", BoundingBox(x=10, y=100, width=60, height=12), "OCR", "OCR_WORD"),
                ("C0NTROL", BoundingBox(x=75, y=100, width=55, height=12), "OCR", "OCR_WORD"),
            ],
        ],
    )
    repo.doc_word_index.pop(doc_id, None)
    repo.regions_by_page_cache.pop(doc_id, None)
    repo.regions.pop(doc_id, None)

    res = SearchService.execute_search(
        doc_id, SearchQueryRequest(query='"FEEDWATER CONTROL"')
    )
    assert res.total_hits == 1
    assert res.hits[0].page_number == 2
    assert res.hits[0].match_tier == MatchTier.OCR_CONFUSION


def test_block_finditer_emits_multiple_regex_and_exact_hits(tmp_path):
    """Exact and regex modes emit every occurrence inside a composite region, not just the first."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                (
                    "NA0331/01-03 AND NA0331/U16/001",
                    BoundingBox(x=10, y=100, width=200, height=14),
                    "NATIVE",
                    "BLOCK",
                ),
            ]
        ],
    )
    res_exact = SearchService.execute_search(
        doc_id, SearchQueryRequest(query="NA0331", search_type=SearchType.EXACT)
    )
    assert res_exact.total_hits >= 1  # both overlap same BLOCK bbox so NMS may merge identical bbox

    res_rx = SearchService.execute_search(
        doc_id, SearchQueryRequest(query=r"/NA0331\/[A-Z0-9-]+/")
    )
    # Verify both distinct spans exist prior to spatial NMS on identical bbox
    raw_hits, _to = SearchService._execute_regex_search(
        regions_by_page=repo.get_regions_by_page(doc_id),
        regex_query=r"/NA0331\/[A-Z0-9-]+/",
        allowed_modes={MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR},
    )
    assert sorted(h.matched_text for h in raw_hits) == ["NA0331/01-03", "NA0331/U16"]
    assert res_rx.total_hits >= 1


def test_vault_wildcard_search_finds_ocr_lookalike_across_docs(tmp_path):
    """Vault search must not prune away a document whose match has an OCR lookalike."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [("NAO331/U16/001", BoundingBox(x=100, y=120, width=105, height=14), "OCR", "OCR_WORD")],
        ],
    )
    doc = repo.get_document(doc_id)
    assert doc is not None
    res = SearchService.execute_vault_search([doc], SearchQueryRequest(query="NA033*"))
    assert res.total_hits == 1
    assert res.hits[0].matched_text == "NAO331/U16/001"


def test_boolean_ast_multi_literal_wildcard_and_vault_pruning(tmp_path):
    """Multi-literal wildcards in Boolean AST use skeleton pruning without false negatives,
    and vault-wide Boolean/Proximity prunes non-matching documents at the DB layer."""
    doc_match = _seed_doc(
        tmp_path,
        [
            [
                ("NAO331/U16/001", BoundingBox(x=10, y=100, width=90, height=12), "OCR", "OCR_WORD"),
                ("VALVE", BoundingBox(x=115, y=100, width=40, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    doc_skip = _seed_doc(
        tmp_path,
        [
            [
                ("PUMP", BoundingBox(x=10, y=100, width=40, height=12), "NATIVE", "WORD"),
                ("MOTOR", BoundingBox(x=60, y=100, width=40, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    d1 = repo.get_document(doc_match)
    d2 = repo.get_document(doc_skip)
    assert d1 is not None and d2 is not None

    # Clear warm caches so DB pruning executes
    for d_id in (doc_match, doc_skip):
        repo.doc_word_index.pop(d_id, None)
        repo.regions_by_page_cache.pop(d_id, None)
        repo.regions.pop(d_id, None)

    res_single = SearchService.execute_search(doc_match, SearchQueryRequest(query="NA033*001 AND VALVE"))
    assert res_single.total_hits >= 1
    assert res_single.pruning_strategy == "AST_POSTINGS"

    res_vault = SearchService.execute_vault_search([d1, d2], SearchQueryRequest(query="NA033*001 AND VALVE"))
    assert res_vault.total_hits >= 1
    assert res_vault.pruning_strategy == "AST_POSTINGS"
    assert res_vault.pages_scanned == 1
    assert all(str(h.document_id) == str(doc_match) for h in res_vault.hits)

    res_prox = SearchService.execute_vault_search([d1, d2], SearchQueryRequest(query="NA033*001 NEAR/150 VALVE"))
    assert res_prox.total_hits >= 1
    assert res_prox.pruning_strategy == "AST_POSTINGS"

    # Unary NOT remains safely unpruned (no false negatives)
    res_not = SearchService.execute_vault_search([d1, d2], SearchQueryRequest(query="NOT VALVE"))
    assert res_not.total_hits == 0 or res_not.pruning_strategy in ("PER_DOC_AST", "FULL_SCAN")


def test_phrase_hyphenated_line_break_matching(tmp_path):
    """Multi-word phrase search matches hyphenated line-break tokens with union bbox
    and NORMALIZED_VARIANT tier ceiling, while EXACT mode rejects them."""
    doc_id = _seed_doc(
        tmp_path,
        [
            [
                ("CONTROL", BoundingBox(x=10, y=500, width=50, height=12), "NATIVE", "WORD"),
                ("FEED-", BoundingBox(x=66, y=500, width=32, height=12), "NATIVE", "WORD"),
                ("WATER", BoundingBox(x=10, y=484, width=38, height=12), "NATIVE", "WORD"),
            ],
            [
                ("FEED-", BoundingBox(x=10, y=500, width=32, height=12), "NATIVE", "WORD"),
                ("WATER", BoundingBox(x=10, y=484, width=38, height=12), "NATIVE", "WORD"),
                ("CONTROL", BoundingBox(x=54, y=484, width=50, height=12), "NATIVE", "WORD"),
            ],
            [
                # Non-adjacent hyphenated words far apart must NOT merge
                ("FEED-", BoundingBox(x=10, y=700, width=32, height=12), "NATIVE", "WORD"),
                ("WATER", BoundingBox(x=300, y=100, width=38, height=12), "NATIVE", "WORD"),
                ("CONTROL", BoundingBox(x=344, y=100, width=50, height=12), "NATIVE", "WORD"),
            ],
        ],
    )
    res_first = SearchService.execute_search(doc_id, SearchQueryRequest(query='"FEEDWATER CONTROL"'))
    assert [h.page_number for h in res_first.hits] == [2]
    assert res_first.hits[0].match_tier == MatchTier.NORMALIZED_VARIANT
    assert res_first.hits[0].confidence <= 0.90
    assert res_first.hits[0].bbox.height > 20.0  # union covers both wrapped lines

    res_second = SearchService.execute_search(doc_id, SearchQueryRequest(query='"CONTROL FEEDWATER"'))
    assert [h.page_number for h in res_second.hits] == [1]
    assert res_second.hits[0].match_tier == MatchTier.NORMALIZED_VARIANT

    res_exact = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(
            query='"FEEDWATER CONTROL"',
            search_type=SearchType.EXACT,
            modes=[MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR],
        ),
    )
    assert res_exact.total_hits == 0


def test_nms_promotion_keeps_matched_text_consistent_with_tier():
    """Promoting a survivor's tier in NMS also promotes matched_text so provenance stays consistent."""
    from pdfpack_common.models import SearchHit

    bbox = BoundingBox(x=10, y=100, width=120, height=28)
    hyphen_hit = SearchHit(
        page_number=1,
        match_tier=MatchTier.NORMALIZED_VARIANT,
        matched_text="FEED- WATER CONTROL",
        confidence=0.90,
        bbox=bbox,
        context_snippet="",
        source_type="NATIVE",
        region_kind="WORD",
    )
    exact_block_hit = SearchHit(
        page_number=1,
        match_tier=MatchTier.EXACT_NATIVE,
        matched_text="FEEDWATER CONTROL",
        confidence=1.0,
        bbox=bbox,
        context_snippet="",
        source_type="NATIVE",
        region_kind="BLOCK",
    )
    fused, _ = SearchService._fuse_and_deduplicate_hits_with_consensus(
        [hyphen_hit, exact_block_hit], query="FEEDWATER CONTROL"
    )
    assert len(fused) == 1
    assert fused[0].match_tier == MatchTier.EXACT_NATIVE
    assert fused[0].matched_text == "FEEDWATER CONTROL"
