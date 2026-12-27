"""
Tests for upgraded search lexicon schema, tokenization quality across PDF types,
Active PDF & All vault autocomplete endpoints, cross-process visibility, and CAD stitcher hygiene.
"""

from __future__ import annotations

import time
from uuid import uuid4
import pytest
from httpx import AsyncClient, ASGITransport

from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageTextRegion,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.repository import DurableRepository
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_api.main import app, api_v1
from pdfpack_api.auth import UserIdentity, get_current_identity
from pdfpack_api.repository import repo as api_repo


def _make_region(doc_id, page_id, raw_text, source_type="NATIVE", region_kind=None, x=10.0, y=10.0):
    return PageTextRegion(
        id=uuid4(),
        page_id=page_id,
        document_id=doc_id,
        source_type=source_type,
        raw_text=raw_text,
        normalized_text=TagNormalizer.normalize_text(raw_text),
        bbox=BoundingBox(x=x, y=y, width=20.0, height=10.0),
        confidence=1.0 if source_type == "NATIVE" else 90.0,
        reading_order=0,
        region_kind=region_kind,
    )


def test_extract_suggest_tokens_all_pdf_types_and_noise_filter():
    # Clean tags, specs, numbers, words, Unicode
    tags = TagNormalizer.extract_suggest_tokens("PT-001A", region_kind="WORD")
    assert tags[0]["term_norm"] == "PT-001A"
    assert tags[0]["term_compact"] == "PT001A"
    assert tags[0]["term_kind"] == "TAG"

    specs = TagNormalizer.extract_suggest_tokens('3/4"', region_kind="WORD")
    assert specs[0]["term_norm"] == '3/4"'

    pct = TagNormalizer.extract_suggest_tokens("100%", region_kind="WORD")
    assert pct[0]["term_norm"] == "100%"

    signed = TagNormalizer.extract_suggest_tokens("-25.0", region_kind="WORD")
    assert signed[0]["term_norm"] == "-25.0"

    hash_id = TagNormalizer.extract_suggest_tokens("#101", region_kind="WORD")
    assert hash_id[0]["term_norm"] == "#101"

    pid = TagNormalizer.extract_suggest_tokens("P&ID", region_kind="WORD")
    assert pid[0]["term_norm"] == "P&ID"

    unicode_word = TagNormalizer.extract_suggest_tokens("Wärmetauscher", region_kind="WORD")
    assert unicode_word[0]["term_norm"] == "WÄRMETAUSCHER"
    assert unicode_word[0]["display_term"] == "Wärmetauscher"

    # Curly typographic quotes from OCR are stripped so duplicates like "‘VALVE" are avoided
    curly_single = TagNormalizer.extract_suggest_tokens("‘VALVE’", region_kind="WORD")
    assert curly_single[0]["term_norm"] == "VALVE"
    assert curly_single[0]["display_term"] == "VALVE"
    curly_double = TagNormalizer.extract_suggest_tokens("“VALVE”", region_kind="WORD")
    assert curly_double[0]["term_norm"] == "VALVE"
    assert curly_double[0]["display_term"] == "VALVE"

    # Multi-word composite block gets split cleanly into words
    block_tokens = TagNormalizer.extract_suggest_tokens("Ball valve (suction): PT-001A", region_kind="BLOCK")
    norms = {t["term_norm"] for t in block_tokens}
    assert {"BALL", "VALVE", "SUCTION", "PT-001A"} <= norms

    # Noise & legacy CAD-stitched garbage rejected
    for junk in [
        "-",
        "&",
        "--",
        "...",
        "A",
        "FACILITYSPECIFICATION:HYDROCARBONPROCESSINGUNIT4B",
        "-TRANSMITTERPT_001A",
        "10-FV-102BFEEDWATERCONTROLVALVEPID-4001",
        "TRANSMITTER[PT-001ASPEC",
        "CALIBRATIONCERTIFICATE-TRANSMITTER",
        "\ufffd\ue000BAD",
    ]:
        assert TagNormalizer.extract_suggest_tokens(junk) == [], f"Should reject junk: {junk!r}"


def test_effective_suggest_token_rules():
    assert TagNormalizer.extract_effective_suggest_token("va") == ("va", False)
    assert TagNormalizer.extract_effective_suggest_token("PT 001") == ("PT 001", False)
    assert TagNormalizer.extract_effective_suggest_token("BALL VA") == ("VA", True)
    assert TagNormalizer.extract_effective_suggest_token("PT-001A AND VA") == ("VA", True)
    assert TagNormalizer.extract_effective_suggest_token("VALVE ") == ("", False)
    assert TagNormalizer.extract_effective_suggest_token("/PT-\\d+/") == ("/PT-\\d+/", False)
    assert TagNormalizer.extract_effective_suggest_token("regex:^VAL") == ("regex:^VAL", False)
    assert TagNormalizer.extract_effective_suggest_token("PT-*") == ("PT-*", False)
    assert TagNormalizer.extract_effective_suggest_token("PT-001A AND VA*") == ("VA*", True)


def test_cad_stitcher_rejects_prose_keeps_tags():
    doc_id = uuid4()
    page_id = uuid4()

    # Adjacent prose words must NOT be stitched into DONOTCONFLATE
    prose = [
        ("DO", 10.0, 100.0, 18.0, 12.0),
        ("NOT", 30.0, 100.0, 24.0, 12.0),
        ("CONFLATE", 56.0, 100.0, 56.0, 12.0),
    ]
    prose_regions = [
        PageTextRegion(
            id=uuid4(),
            page_id=page_id,
            document_id=doc_id,
            source_type="NATIVE",
            raw_text=t,
            normalized_text=TagNormalizer.normalize_text(t),
            bbox=BoundingBox(x=x, y=y, width=w, height=h),
            confidence=1.0,
            reading_order=i,
            region_kind="WORD",
        )
        for i, (t, x, y, w, h) in enumerate(prose)
    ]
    stitched_prose = NativeExtractionEngine._stitch_horizontal_cad_glyphs(
        prose_regions, doc_id, page_id, start_order=10
    )
    assert stitched_prose == []

    # Fragmented tag MUST still stitch into 10-FV-102B
    tag_frags = [
        ("10", 100.0, 650.0, 16.0, 12.0),
        ("-", 118.0, 650.0, 8.0, 12.0),
        ("FV", 128.0, 650.0, 18.0, 12.0),
        ("-", 148.0, 650.0, 8.0, 12.0),
        ("102B", 158.0, 650.0, 32.0, 12.0),
    ]
    tag_regions = [
        PageTextRegion(
            id=uuid4(),
            page_id=page_id,
            document_id=doc_id,
            source_type="NATIVE",
            raw_text=t,
            normalized_text=TagNormalizer.normalize_text(t) or t,
            bbox=BoundingBox(x=x, y=y, width=w, height=h),
            confidence=1.0,
            reading_order=i,
            region_kind="WORD",
        )
        for i, (t, x, y, w, h) in enumerate(tag_frags)
    ]
    stitched_tags = NativeExtractionEngine._stitch_horizontal_cad_glyphs(
        tag_regions, doc_id, page_id, start_order=10
    )
    assert "10-FV-102B" in [r.raw_text for r in stitched_tags]
    assert all(r.region_kind == "TAG_STITCHED" for r in stitched_tags)


def test_lexicon_prefix_compact_contains_and_cross_process_visibility(tmp_path):
    db_file = tmp_path / "test_lexicon.db"
    writer_repo = DurableRepository(db_path=db_file)
    reader_repo = DurableRepository(db_path=db_file)

    doc1 = uuid4()
    doc2 = uuid4()
    writer_repo.create_document(doc1, "pid_unit_1.pdf", "/tmp/d1.pdf", "sha1", 1000)
    writer_repo.create_document(doc2, "scan_unit_2.pdf", "/tmp/d2.pdf", "sha2", 2000)

    p1_1 = writer_repo.add_page(doc1, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    p1_2 = writer_repo.add_page(doc1, PageInventoryRecord(page_number=2, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    p2_1 = writer_repo.add_page(doc2, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.SCANNED_RASTER))

    writer_repo.add_regions(doc1, [
        _make_region(doc1, p1_1, "Valve", region_kind="WORD"),
        _make_region(doc1, p1_1, "VALVE", region_kind="WORD"),
        # Duplicate composite block must not inflate hit_count for VALVE
        _make_region(doc1, p1_1, "Ball Valve Assembly", region_kind="BLOCK"),
        _make_region(doc1, p1_2, "Valve", region_kind="WORD"),
        _make_region(doc1, p1_2, "Valves", region_kind="WORD"),
        _make_region(doc1, p1_1, "PT-001A", region_kind="WORD"),
        _make_region(doc1, p1_2, "PT-001B", region_kind="WORD"),
    ])
    writer_repo.add_regions(doc2, [
        _make_region(doc2, p2_1, "Valve", source_type="OCR", region_kind="OCR_WORD"),
        _make_region(doc2, p2_1, "Pump", source_type="OCR", region_kind="OCR_WORD"),
        _make_region(doc2, p2_1, "PT-001A", source_type="OCR", region_kind="OCR_WORD"),
    ])

    # Reader instance (simulating separate API worker process) sees terms immediately without get_regions()
    items_doc1, total_doc1 = reader_repo.suggest_terms([doc1], "va", limit=20)
    assert total_doc1 == 2
    assert items_doc1[0]["term"] == "VALVE"
    assert items_doc1[0]["hit_count"] == 3  # 2 on p1 + 1 on p2 (block duplicate ignored)
    assert items_doc1[0]["page_count"] == 2
    assert items_doc1[0]["doc_count"] == 1
    assert items_doc1[1]["term"] == "VALVES"

    # Compact prefix (no hyphen / space variant) matches PT-001A & PT-001B
    compact_items, _ = reader_repo.suggest_terms([doc1], "PT001", limit=20)
    assert [i["term"] for i in compact_items[:2]] == ["PT-001A", "PT-001B"]
    assert compact_items[0]["match_type"] == "COMPACT_PREFIX"

    space_items, _ = reader_repo.suggest_terms([doc1], "PT 001", limit=20)
    assert [i["term"] for i in space_items[:2]] == ["PT-001A", "PT-001B"]

    # Substring / component fallback for >=3 chars
    sub_items, _ = reader_repo.suggest_terms([doc1], "001A", limit=20)
    assert sub_items[0]["term"] == "PT-001A"
    assert sub_items[0]["match_type"] == "CONTAINS"

    # Cross-document aggregation merges NATIVE + OCR provenance and doc_count
    vault_items, _ = reader_repo.suggest_terms([doc1, doc2], "val", limit=20)
    assert vault_items[0]["term"] == "VALVE"
    assert vault_items[0]["doc_count"] == 2
    assert vault_items[0]["hit_count"] == 4
    assert set(vault_items[0]["source_types"]) == {"NATIVE", "OCR"}

    # Offload purge clears lexicon tables
    writer_repo.offload_document(doc1, purge_vault=True)
    after_purge, _ = reader_repo.suggest_terms([doc1], "val", limit=20)
    assert after_purge == []


def test_autocomplete_includes_wildcard_regex_ocr_and_fuzzy(tmp_path):
    db_file = tmp_path / "test_all_modes.db"
    r = DurableRepository(db_path=db_file)
    doc_id = uuid4()
    r.create_document(doc_id, "all_modes.pdf", "/tmp/all.pdf", "sha_all", 1000)
    p_id = r.add_page(doc_id, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    r.add_regions(doc_id, [
        _make_region(doc_id, p_id, "PT-001A", region_kind="WORD"),
        _make_region(doc_id, p_id, "PT-002B", region_kind="WORD"),
        _make_region(doc_id, p_id, "FV-100", region_kind="WORD"),
        _make_region(doc_id, p_id, "VALVE", region_kind="WORD"),
        _make_region(doc_id, p_id, "COMPRESSOR", region_kind="WORD"),
    ])

    # Wildcard (* and ?)
    wc_items, wc_total = r.suggest_terms([doc_id], "PT-*")
    assert wc_total == 2
    assert {i["term"] for i in wc_items} == {"PT-001A", "PT-002B"}
    assert all(i["match_type"] == "WILDCARD" for i in wc_items)

    # Regex (/pattern/)
    rx_items, rx_total = r.suggest_terms([doc_id], r"/^PT-\d{3}[A-Z]$/")
    assert rx_total == 2
    assert all(i["match_type"] == "REGEX" for i in rx_items)

    # OCR confusion (O <-> 0, 1 <-> L)
    ocr_items, _ = r.suggest_terms([doc_id], "PT-O01A")
    assert any(i["term"] == "PT-001A" and i["match_type"] == "OCR_CONFUSION" for i in ocr_items)

    # Fuzzy (Levenshtein <= 1)
    fuzzy_items, _ = r.suggest_terms([doc_id], "COMPRESOR")
    assert any(i["term"] == "COMPRESSOR" and i["match_type"] == "FUZZY" for i in fuzzy_items)


def test_ocr_skeleton_bigrams_and_vault_candidate_pruning(tmp_path):
    db_file = tmp_path / "test_v3_lexicon.db"
    r = DurableRepository(db_path=db_file)

    assert TagNormalizer.ocr_skeleton("PT-001A") == TagNormalizer.ocr_skeleton("PT-O01A")
    assert TagNormalizer.ocr_skeleton("FV-102B") == TagNormalizer.ocr_skeleton("FV-I028")

    doc1 = uuid4()
    doc2 = uuid4()
    r.create_document(doc1, "pid_1.pdf", "/tmp/p1.pdf", "s1", 100)
    r.create_document(doc2, "pid_2.pdf", "/tmp/p2.pdf", "s2", 100)
    p1 = r.add_page(doc1, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    p2 = r.add_page(doc2, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))

    ball = _make_region(doc1, p1, "Ball", region_kind="WORD", x=10.0, y=500.0)
    ball.reading_order = 0
    valve = _make_region(doc1, p1, "Valve", region_kind="WORD", x=36.0, y=500.0)
    valve.reading_order = 1
    far_pump = _make_region(doc1, p1, "Pump", region_kind="WORD", x=400.0, y=100.0)
    far_pump.reading_order = 2
    tag = _make_region(doc1, p1, "PT-001A", region_kind="WORD", x=10.0, y=200.0)
    tag.reading_order = 3
    r.add_regions(doc1, [ball, valve, far_pump, tag])

    check_block = _make_region(doc2, p2, "Check Valve Assembly", region_kind="BLOCK")
    r.add_regions(doc2, [check_block])

    # Real bigram phrases match adjacent words, reject distant pairs
    bg_items, _ = r.suggest_phrases([doc1], "BALL VA")
    assert [i["term"] for i in bg_items] == ["BALL VALVE"]
    assert bg_items[0]["term_kind"] == "PHRASE"
    assert r.suggest_phrases([doc1], "VALVE PU")[0] == []

    # Vault phrase lookup merges doc1 & doc2
    vault_bg, _ = r.suggest_phrases([doc1, doc2], "CHECK VA")
    assert [i["term"] for i in vault_bg] == ["CHECK VALVE"]

    # term_skeleton index finds PT-001A from OCR-confused PT-O01A
    with r._get_connection() as conn:
        skel = conn.execute(
            "SELECT term_skeleton FROM search_terms WHERE document_id = ? AND term_norm = 'PT-001A'",
            (str(doc1),),
        ).fetchone()[0]
    assert skel == TagNormalizer.ocr_skeleton("PT-O01A")

    # Single-query vault candidate pruning finds exact doc/page for both exact and OCR skeleton tokens
    cand = r.get_vault_candidate_pages([doc1, doc2], {"VALVE"}, match_any=True)
    assert cand == {doc1: {1}, doc2: {1}}

    cand_skel = r.get_vault_candidate_pages(
        [doc1, doc2],
        {"PT-O01A"},
        skeleton_tokens={TagNormalizer.ocr_skeleton("PT-O01A")},
        match_any=True,
    )
    assert cand_skel == {doc1: {1}}

    # Offload purge clears bigrams too
    r.offload_document(doc1, purge_vault=True)
    assert r.suggest_phrases([doc1], "BALL VA")[0] == []


@pytest.mark.anyio
async def test_suggest_api_returns_real_phrase_first():
    org = f"org_bg_{uuid4().hex[:6]}"
    ws = f"ws_bg_{uuid4().hex[:6]}"
    doc_id = uuid4()
    api_repo.create_document(doc_id, "bg.pdf", "/tmp/bg.pdf", "shabg", 100, organization_id=org, workstation_id=ws)
    p1 = api_repo.add_page(doc_id, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))

    b = _make_region(doc_id, p1, "Ball", region_kind="WORD", x=10.0, y=500.0)
    b.reading_order = 0
    v = _make_region(doc_id, p1, "Valve", region_kind="WORD", x=36.0, y=500.0)
    v.reading_order = 1
    api_repo.add_regions(doc_id, [b, v])

    async def _override():
        return UserIdentity(user_id="eng_bg", organization_id=org, role="engineer", workstation_id=ws)

    api_v1.dependency_overrides[get_current_identity] = _override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.get(f"/api/v1/documents/{doc_id}/suggest", params={"q": "BALL VA"})
            assert resp.status_code == 200
            items = resp.json()["suggestions"]
            assert items[0]["term"] == "BALL VALVE"
            assert items[0]["term_kind"] == "PHRASE"
    finally:
        api_v1.dependency_overrides.pop(get_current_identity, None)
        api_repo.offload_document(doc_id, purge_vault=True)


def test_backfill_legacy_document_without_lexicon(tmp_path):
    db_file = tmp_path / "test_backfill.db"
    r = DurableRepository(db_path=db_file)
    doc_id = uuid4()
    r.create_document(doc_id, "legacy.pdf", "/tmp/legacy.pdf", "shaleg", 500)
    p_id = r.add_page(doc_id, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    r.add_regions(doc_id, [
        _make_region(doc_id, p_id, "Compressor"),
        _make_region(doc_id, p_id, "FV-202"),
    ])

    # Simulate legacy DB state where search_terms did not exist
    with r._get_connection() as conn:
        conn.execute("DELETE FROM search_terms WHERE document_id = ?", (str(doc_id),))
        conn.execute("DELETE FROM search_term_pages WHERE document_id = ?", (str(doc_id),))
        conn.commit()

    assert r.suggest_terms([doc_id], "comp")[0] == []
    r.ensure_search_terms_indexed(doc_id)
    found, _ = r.suggest_terms([doc_id], "comp")
    assert [i["term"] for i in found] == ["COMPRESSOR"]


@pytest.mark.anyio
async def test_suggest_api_endpoints_isolation_and_limit():
    org_a = f"org_a_{uuid4().hex[:6]}"
    org_b = f"org_b_{uuid4().hex[:6]}"
    ws_a = f"ws_a_{uuid4().hex[:6]}"

    doc_a = uuid4()
    doc_a2 = uuid4()
    doc_b = uuid4()
    doc_cancelled = uuid4()

    api_repo.create_document(doc_a, "alpha.pdf", "/tmp/a.pdf", "sha_a", 100, organization_id=org_a, workstation_id=ws_a)
    api_repo.create_document(doc_a2, "alpha2.pdf", "/tmp/a2.pdf", "sha_a2", 100, organization_id=org_a, workstation_id=ws_a)
    api_repo.create_document(doc_b, "beta.pdf", "/tmp/b.pdf", "sha_b", 100, organization_id=org_b, workstation_id="ws_b")
    api_repo.create_document(doc_cancelled, "cancelled.pdf", "/tmp/c.pdf", "sha_c", 100, organization_id=org_a, workstation_id=ws_a)
    api_repo.update_document_status(doc_cancelled, DocStatus.CANCELLED)

    pa = api_repo.add_page(doc_a, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    pa2 = api_repo.add_page(doc_a2, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    pb = api_repo.add_page(doc_b, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))
    pc = api_repo.add_page(doc_cancelled, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL))

    # Insert 25 distinct "TURBINE_xx" words in doc_a to test limit=20 & total_candidates=25
    api_repo.add_regions(doc_a, [_make_region(doc_a, pa, f"TURBINE-{i:02d}") for i in range(25)])
    api_repo.add_regions(doc_a2, [_make_region(doc_a2, pa2, "TURBINE-01"), _make_region(doc_a2, pa2, "TURBINE-VAULT")])
    api_repo.add_regions(doc_b, [_make_region(doc_b, pb, "TURBINE-SECRET-B")])
    api_repo.add_regions(doc_cancelled, [_make_region(doc_cancelled, pc, "TURBINE-CANCELLED")])

    async def _override_identity():
        return UserIdentity(
            user_id="eng_1",
            organization_id=org_a,
            role="engineer",
            workstation_id=ws_a,
        )

    api_v1.dependency_overrides[get_current_identity] = _override_identity
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1-char query returns empty list (min 2 chars enforced)
            r_short = await client.get(f"/api/v1/documents/{doc_a}/suggest", params={"q": "T"})
            assert r_short.status_code == 200
            assert r_short.json()["suggestions"] == []

            # Active PDF with no limit returns ALL 25 total found
            t0 = time.perf_counter()
            r_doc = await client.get(f"/api/v1/documents/{doc_a}/suggest", params={"q": "TURBINE"})
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            assert r_doc.status_code == 200
            data_doc = r_doc.json()
            assert data_doc["scope"] == "ACTIVE_DOC"
            assert len(data_doc["suggestions"]) == 25
            assert data_doc["total_candidates"] == 25
            assert elapsed_ms < 200.0

            # Explicit limit still works if caller specifies one
            r_limited = await client.get(f"/api/v1/documents/{doc_a}/suggest", params={"q": "TURBINE", "limit": 5})
            assert r_limited.status_code == 200
            assert len(r_limited.json()["suggestions"]) == 5
            assert r_limited.json()["total_candidates"] == 25

            # Cross-tenant doc returns 404
            r_forbidden = await client.get(f"/api/v1/documents/{doc_b}/suggest", params={"q": "TURB"})
            assert r_forbidden.status_code == 404

            # All vault merges doc_a + doc_a2, excludes doc_b and doc_cancelled
            r_vault = await client.get("/api/v1/vault/suggest", params={"q": "TURB", "limit": 50})
            assert r_vault.status_code == 200
            data_vault = r_vault.json()
            terms = {s["term"] for s in data_vault["suggestions"]}
            assert "TURBINE-01" in terms
            assert "TURBINE-VAULT" in terms
            assert "TURBINE-SECRET-B" not in terms
            assert "TURBINE-CANCELLED" not in terms

            t01 = next(s for s in data_vault["suggestions"] if s["term"] == "TURBINE-01")
            assert t01["doc_count"] == 2
    finally:
        api_v1.dependency_overrides.pop(get_current_identity, None)
        for d in (doc_a, doc_a2, doc_b, doc_cancelled):
            api_repo.offload_document(d, purge_vault=True)


@pytest.mark.anyio
async def test_suggest_api_source_types_filter_and_validation():
    org = f"org_src_{uuid4().hex[:6]}"
    ws = f"ws_src_{uuid4().hex[:6]}"
    doc_id = uuid4()
    api_repo.create_document(doc_id, "src.pdf", "/tmp/src.pdf", "shasrc", 100, organization_id=org, workstation_id=ws)
    p1 = api_repo.add_page(doc_id, PageInventoryRecord(page_number=1, width_points=612, height_points=792, route=PageRoute.HYBRID_MIXED))

    n1 = _make_region(doc_id, p1, "ValveNative", region_kind="WORD", source_type="NATIVE", x=10.0, y=500.0)
    n1.reading_order = 0
    n2 = _make_region(doc_id, p1, "Control", region_kind="WORD", source_type="NATIVE", x=70.0, y=500.0)
    n2.reading_order = 1
    o1 = _make_region(doc_id, p1, "ValveScan", region_kind="OCR_WORD", source_type="OCR", x=10.0, y=400.0)
    o1.reading_order = 2
    o2 = _make_region(doc_id, p1, "Pump", region_kind="OCR_WORD", source_type="OCR", x=70.0, y=400.0)
    o2.reading_order = 3
    m1 = _make_region(doc_id, p1, "ValveBoth", region_kind="WORD", source_type="NATIVE", x=10.0, y=300.0)
    m1.reading_order = 4
    m2 = _make_region(doc_id, p1, "ValveBoth", region_kind="OCR_WORD", source_type="OCR", x=10.0, y=280.0)
    m2.reading_order = 5
    api_repo.add_regions(doc_id, [n1, n2, o1, o2, m1, m2])

    async def _override():
        return UserIdentity(user_id="eng_src", organization_id=org, role="engineer", workstation_id=ws)

    api_v1.dependency_overrides[get_current_identity] = _override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r_all = await client.get(f"/api/v1/documents/{doc_id}/suggest", params={"q": "VALVE"})
            assert r_all.status_code == 200
            assert r_all.json()["total_candidates"] == 3

            r_nat = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params={"q": "VALVE", "source_types": "NATIVE"},
            )
            assert r_nat.status_code == 200
            nat_terms = {s["term"] for s in r_nat.json()["suggestions"]}
            assert nat_terms == {"VALVENATIVE", "VALVEBOTH"}
            assert r_nat.json()["total_candidates"] == 2

            r_ocr = await client.get(
                "/api/v1/vault/suggest",
                params={"q": "VALVE", "source_types": "OCR"},
            )
            assert r_ocr.status_code == 200
            ocr_terms = {s["term"] for s in r_ocr.json()["suggestions"]}
            assert ocr_terms == {"VALVESCAN", "VALVEBOTH"}
            assert r_ocr.json()["total_candidates"] == 2

            r_phr_nat = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params={"q": "VALVENATIVE CO", "source_types": "NATIVE"},
            )
            assert r_phr_nat.status_code == 200
            assert any(s["term"] == "VALVENATIVE CONTROL" for s in r_phr_nat.json()["suggestions"])

            r_phr_ocr = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params={"q": "VALVENATIVE CO", "source_types": "OCR"},
            )
            assert r_phr_ocr.status_code == 200
            assert all(s["term"] != "VALVENATIVE CONTROL" for s in r_phr_ocr.json()["suggestions"])

            r_bad = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params={"q": "VALVE", "source_types": "BOGUS"},
            )
            assert r_bad.status_code == 422
            assert r_bad.json()["error"]["code"] == "INVALID_SOURCE_FILTER"

            # Repeatable query params preserve all values and validate every entry
            r_repeat = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params=[("q", "VALVE"), ("source_types", "NATIVE"), ("source_types", "OCR")],
            )
            assert r_repeat.status_code == 200
            assert {s["term"] for s in r_repeat.json()["suggestions"]} == {
                "VALVENATIVE",
                "VALVESCAN",
                "VALVEBOTH",
            }
            assert r_repeat.json()["total_candidates"] == 3

            r_repeat_bad = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params=[("q", "VALVE"), ("source_types", "BOGUS"), ("source_types", "NATIVE")],
            )
            assert r_repeat_bad.status_code == 422
            assert r_repeat_bad.json()["error"]["code"] == "INVALID_SOURCE_FILTER"

            r_too_long = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params={"q": "VALVE", "source_types": "N" * 80},
            )
            assert r_too_long.status_code == 422
            assert r_too_long.json()["error"]["code"] == "INVALID_SOURCE_FILTER"

            # Phrase + term merge preserves total_candidates accurately when limit is small
            r_merged = await client.get(
                f"/api/v1/documents/{doc_id}/suggest",
                params={"q": "VALVENATIVE CO", "limit": 1},
            )
            assert r_merged.status_code == 200
            assert len(r_merged.json()["suggestions"]) == 1
            assert r_merged.json()["total_candidates"] >= 2
    finally:
        api_v1.dependency_overrides.pop(get_current_identity, None)
        api_repo.offload_document(doc_id, purge_vault=True)
