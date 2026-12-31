"""Regression tests for indexing speed optimizations (digital, OCR, SQLite batching, SHA-256 clone)."""

from __future__ import annotations

import time
from uuid import uuid4

import pymupdf

from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
    SearchType,
)
from pdfpack_worker.tasks.inventory import PageInventoryEngine
from pdfpack_worker.tasks.native import NativeExtractionEngine, _page_likely_has_tables


def test_table_prefilter_skips_plain_text_and_detects_bordered_table(tmp_path, monkeypatch):
    """Plain prose pages skip find_tables(); bordered grids invoke table extraction only when enabled."""
    pdf_path = tmp_path / "tables.pdf"
    doc = pymupdf.open()

    # Page 1: plain text, no lines/grid
    p1 = doc.new_page(width=612, height=792)
    p1.insert_text((72, 100), "Standard engineering specification without tables.", fontsize=12)

    # Page 2: real bordered 2x2 table grid
    p2 = doc.new_page(width=612, height=792)
    xs = [72, 220, 420]
    ys = [100, 140, 180]
    for y in ys:
        p2.draw_line((xs[0], y), (xs[-1], y))
    for x in xs:
        p2.draw_line((x, ys[0]), (x, ys[-1]))
    p2.insert_text((82, 125), "TAG", fontsize=11)
    p2.insert_text((230, 125), "SERVICE", fontsize=11)
    p2.insert_text((82, 165), "PT-101", fontsize=11)
    p2.insert_text((230, 165), "SUCTION", fontsize=11)

    doc.save(str(pdf_path))
    doc.close()

    monkeypatch.delenv("ENABLE_TABLE_EXTRACTION", raising=False)
    with pymupdf.open(str(pdf_path)) as check_doc:
        assert _page_likely_has_tables(check_doc[1], 30) is False

    monkeypatch.setenv("ENABLE_TABLE_EXTRACTION", "true")
    with pymupdf.open(str(pdf_path)) as check_doc:
        assert _page_likely_has_tables(check_doc[0], 50) is False
        assert _page_likely_has_tables(check_doc[1], 30) is True

    regions = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=pdf_path,
        page_number=2,
        document_id=uuid4(),
        page_id=uuid4(),
        run_embedded_ocr=False,
    )
    assert any(r.region_kind == "TABLE_CELL" and "PT-101" in r.raw_text for r in regions)
    assert any(r.region_kind == "TABLE_ROW" for r in regions)


def test_seen_terms_dedup_preserves_symspell_fuzzy_distance_1_and_2():
    """Deduplicating SymSpell delete generation across batches preserves fuzzy d=1 and d=2 hits."""
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="dedup_fuzzy.pdf",
        storage_path="/vault/dedup_fuzzy.pdf",
        sha256=uuid4().hex,
        file_size=128,
        organization_id="org_speed_test",
        workstation_id="ws_speed_1",
    )
    inv = [
        PageInventoryRecord(page_number=1, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL),
        PageInventoryRecord(page_number=2, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL),
        PageInventoryRecord(page_number=3, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL),
    ]
    pid_map = repo.add_pages_bulk(doc_id, inv)
    seen_terms: set[str] = set()

    def _mk(p_num: int, word: str, idx: int) -> PageTextRegion:
        return PageTextRegion(
            page_id=pid_map[p_num],
            document_id=doc_id,
            source_type="NATIVE",
            raw_text=word,
            normalized_text=word.upper(),
            bbox=BoundingBox(x=20.0 + idx * 80.0, y=500.0, width=60.0, height=12.0),
            confidence=1.0,
            reading_order=idx,
            region_kind="WORD",
        )

    try:
        repo.add_regions_and_statuses_batch(
            doc_id,
            [_mk(1, "COMPRESSOR", 0), _mk(1, "HEADER", 1)],
            [(1, PageStatus.INDEXED, None)],
            seen_terms=seen_terms,
            defer_stats=True,
        )
        # Repeat COMPRESSOR on page 2 + add VALVE; seen_terms must skip duplicate deletes safely
        repo.add_regions_and_statuses_batch(
            doc_id,
            [_mk(2, "COMPRESSOR", 0), _mk(2, "VALVE", 1)],
            [(2, PageStatus.INDEXED, None), (3, PageStatus.SKIPPED, None)],
            seen_terms=seen_terms,
            defer_stats=True,
        )
        repo.finalize_document_search_stats(doc_id)
        repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

        # Clear warm caches to force SQLite SymSpell lookup path
        repo.doc_word_index.pop(doc_id, None)
        repo.regions_by_page_cache.pop(doc_id, None)
        repo.regions.pop(doc_id, None)

        res_d1 = SearchService.execute_search(
            doc_id, SearchQueryRequest(query="VAVLE", search_type=SearchType.FUZZY, fuzzy_max_distance=1)
        )
        assert res_d1.pruning_strategy == "SYMSPELL"
        assert res_d1.total_hits == 1
        assert res_d1.hits[0].page_number == 2

        res_d2 = SearchService.execute_search(
            doc_id, SearchQueryRequest(query="COMPRESER", search_type=SearchType.FUZZY, fuzzy_max_distance=2)
        )
        assert res_d2.pruning_strategy == "SYMSPELL"
        assert res_d2.total_hits == 2
        assert sorted(h.page_number for h in res_d2.hits) == [1, 2]
    finally:
        repo.offload_document(doc_id, purge_vault=False)


def test_scoped_sha256_clone_isolates_org_and_workstation():
    """SHA-256 index reuse clones within same org/workstation and never leaks cross-tenant."""
    sha = f"sha_{uuid4().hex}"
    src_id = uuid4()
    same_id = uuid4()
    other_org_id = uuid4()
    other_ws_id = uuid4()

    repo.create_document(src_id, "src.pdf", "/vault/src.pdf", sha, 1024, "org_a", "u1", "ws_1")
    repo.create_document(same_id, "dup.pdf", "/vault/src.pdf", sha, 1024, "org_a", "u1", "ws_1")
    repo.create_document(other_org_id, "x.pdf", "/vault/src.pdf", sha, 1024, "org_b", "u2", "ws_1")
    repo.create_document(other_ws_id, "y.pdf", "/vault/src.pdf", sha, 1024, "org_a", "u1", "ws_2")

    p_map = repo.add_pages_bulk(
        src_id,
        [PageInventoryRecord(page_number=1, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL)],
    )
    repo.add_regions(
        src_id,
        [
            PageTextRegion(
                page_id=p_map[1],
                document_id=src_id,
                source_type="NATIVE",
                raw_text="XV-9901",
                normalized_text="XV-9901",
                bbox=BoundingBox(x=100, y=400, width=60, height=12),
                confidence=1.0,
                reading_order=0,
                region_kind="WORD",
            ),
            PageTextRegion(
                page_id=p_map[1],
                document_id=src_id,
                source_type="NATIVE",
                raw_text="10 BAR",
                normalized_text="10 BAR",
                bbox=BoundingBox(x=170, y=400, width=50, height=12),
                confidence=1.0,
                reading_order=1,
                region_kind="WORD",
            ),
        ],
    )
    from pdfpack_common.settings import get_indexing_pipeline_version

    repo.update_document_total_pages(src_id, 1)
    repo.update_page_status(src_id, 1, PageStatus.INDEXED)
    repo.update_document_status(
        src_id,
        DocStatus.READY_FOR_SEARCH,
        details={"pipeline_version": get_indexing_pipeline_version()},
    )

    try:
        # Must NOT match different org or different workstation
        assert repo.find_indexed_document_by_sha256(sha, "org_b", "ws_1", other_org_id) is None
        assert repo.find_indexed_document_by_sha256(sha, "org_a", "ws_2", other_ws_id) is None

        # Must match same org & workstation
        matched = repo.find_indexed_document_by_sha256(sha, "org_a", "ws_1", same_id)
        assert matched == src_id

        t0 = time.perf_counter()
        cloned_pages = repo.clone_document_index(src_id, same_id)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        assert cloned_pages == 1
        assert elapsed_ms < 250.0
        repo.update_document_status(same_id, DocStatus.READY_FOR_SEARCH)

        res = SearchService.execute_search(same_id, SearchQueryRequest(query="XV-9901"))
        assert res.total_hits == 1
        assert res.hits[0].matched_text == "XV-9901"

        # Cloned search_specs.region_id must reference cloned text_regions.id, not source doc
        with repo._get_connection() as conn:
            src_spec_rids = {
                r[0] for r in conn.execute(
                    "SELECT region_id FROM search_specs WHERE document_id = ?", (str(src_id),)
                ).fetchall()
            }
            dst_spec_rids = {
                r[0] for r in conn.execute(
                    "SELECT region_id FROM search_specs WHERE document_id = ?", (str(same_id),)
                ).fetchall()
            }
            dst_region_ids = {
                r[0] for r in conn.execute(
                    "SELECT id FROM text_regions WHERE document_id = ?", (str(same_id),)
                ).fetchall()
            }
        assert src_spec_rids
        assert dst_spec_rids
        assert dst_spec_rids.isdisjoint(src_spec_rids)
        assert dst_spec_rids.issubset(dst_region_ids)
    finally:
        for d in (src_id, same_id, other_org_id, other_ws_id):
            repo.offload_document(d, purge_vault=False)


def test_sqlite_pragmas_persist_on_new_connections():
    """Every new SQLite connection must have synchronous=NORMAL (1) and temp_store=MEMORY (2)."""
    with repo._get_connection() as conn:
        sync_val = conn.execute("PRAGMA synchronous;").fetchone()[0]
        temp_val = conn.execute("PRAGMA temp_store;").fetchone()[0]
        cache_val = conn.execute("PRAGMA cache_size;").fetchone()[0]
    assert sync_val == 1
    assert temp_val == 2
    assert cache_val <= -8192


def test_inventory_reuses_open_document_handle(tmp_path):
    """inventory_document accepts an already-open pymupdf.Document without closing it."""
    pdf_path = tmp_path / "open_handle.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((72, 100), ("A" * 50 + "\n") * 5, fontsize=11)
    doc.save(str(pdf_path))
    doc.close()

    open_doc = pymupdf.open(str(pdf_path))
    try:
        inv = PageInventoryEngine.inventory_document(pdf_path, doc=open_doc, detect_rotation=False)
        assert len(inv) == 1
        assert inv[0].route == PageRoute.NATIVE_DIGITAL
        assert not open_doc.is_closed
    finally:
        open_doc.close()


def test_deferred_embedded_ocr_unlocks_native_search_before_background_merge(tmp_path, monkeypatch):
    """In deferred mode, native text unlocks READY_FOR_SEARCH first and embedded OCR merges in background."""
    import asyncio
    from PIL import Image, ImageDraw
    from pdfpack_worker.processor import WorkerPipelineProcessor

    monkeypatch.setenv("OCR_EMBEDDED_IMAGES_MODE", "deferred")

    pdf_path = tmp_path / "deferred_emb.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    for row in range(6):
        page.insert_text((72, 60 + row * 14), f"INSTRUMENT INDEX PUMP P-202A LINE {row} SPECIFICATION DATA", fontsize=11)

    img = Image.new("RGB", (320, 100), color="white")
    draw = ImageDraw.Draw(img)
    draw.text((20, 35), "TAG: P-202B", fill="black")
    img_path = tmp_path / "plate.png"
    img.save(str(img_path))
    page.insert_image(pymupdf.Rect(72, 180, 272, 280), filename=str(img_path))
    doc.save(str(pdf_path))
    doc.close()

    # 1. Direct native extraction with run_embedded_ocr=None skips inline embedded OCR in deferred mode
    direct_regs = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=pdf_path,
        page_number=1,
        document_id=uuid4(),
        page_id=uuid4(),
    )
    assert any("P-202A" in r.normalized_text for r in direct_regs)
    assert not any(r.region_kind == "OCR_WORD" for r in direct_regs)

    # 2. Full pipeline unlocks READY_FOR_SEARCH first, then merges embedded OCR in background
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="deferred_emb.pdf",
        storage_path=str(pdf_path),
        sha256=uuid4().hex,
        file_size=pdf_path.stat().st_size,
        organization_id="org_deferred_test",
        workstation_id="ws_deferred_1",
    )
    try:
        async def _run():
            await WorkerPipelineProcessor.process_document(document_id=doc_id, pdf_path=pdf_path)
            doc_meta = repo.get_document(doc_id)
            assert doc_meta["status"] == DocStatus.READY_FOR_SEARCH.value
            initial_regs = repo.get_regions(doc_id)
            assert any("P-202A" in r.normalized_text for r in initial_regs)

            await WorkerPipelineProcessor.drain_background_tasks()
            merged_regs = repo.get_regions(doc_id)
            assert len(merged_regs) >= len(initial_regs)
            assert any(r.region_kind == "OCR_WORD" for r in merged_regs)

        asyncio.run(_run())
    finally:
        repo.offload_document(doc_id, purge_vault=False)


def test_sqlite_write_tx_retries_locked_and_fails_loud(monkeypatch):
    """_run_write_tx retries database-locked errors with backoff and raises if exhausted."""
    import sqlite3
    import pytest

    attempts = [0]
    sleeps: list[float] = []
    monkeypatch.setattr(time, "sleep", lambda s: sleeps.append(s))

    def _flaky_ok(conn):
        attempts[0] += 1
        if attempts[0] < 3:
            raise sqlite3.OperationalError("database is locked")
        return "ok"

    assert repo._run_write_tx("test_op", _flaky_ok, max_attempts=4) == "ok"
    assert attempts[0] == 3
    assert len(sleeps) == 2

    def _always_locked(conn):
        raise sqlite3.OperationalError("database is locked")

    with pytest.raises(sqlite3.OperationalError, match="database is locked"):
        repo._run_write_tx("test_fail_loud", _always_locked, max_attempts=3)


def test_restart_safe_idempotent_batch_replace_zero_duplicates():
    """Simulates a mid-job worker restart: re-running add_pages_bulk + add_regions_and_statuses_batch yields zero duplicates."""
    doc_id = uuid4()
    repo.create_document(
        doc_id,
        "restart_idempotent.pdf",
        "/tmp/restart_idempotent.pdf",
        f"sha_{uuid4().hex}",
        512,
        "org_test",
        "u1",
        "ws_test",
    )
    inv = [
        PageInventoryRecord(page_number=1, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL),
        PageInventoryRecord(page_number=2, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL),
    ]

    def _mk(pid, word: str, idx: int) -> PageTextRegion:
        return PageTextRegion(
            page_id=pid,
            document_id=doc_id,
            source_type="NATIVE",
            raw_text=word,
            normalized_text=word.upper(),
            bbox=BoundingBox(x=10.0 + idx * 50.0, y=100.0, width=40.0, height=12.0),
            confidence=1.0,
            reading_order=idx,
            region_kind="WORD",
        )

    try:
        # Attempt 1: pages 1 and 2 inserted
        pid_map_1 = repo.add_pages_bulk(doc_id, inv)
        repo.add_regions_and_statuses_batch(
            doc_id,
            [_mk(pid_map_1[1], "PUMP", 0), _mk(pid_map_1[1], "VALVE", 1)],
            [(1, PageStatus.INDEXED, None)],
            include_lexicon=False,
        )
        repo.add_regions_and_statuses_batch(
            doc_id,
            [_mk(pid_map_1[2], "HEADER", 0)],
            [(2, PageStatus.INDEXED, None)],
            include_lexicon=False,
        )

        # Attempt 2 (worker restart): deterministic page_ids + fresh uuid4() region_ids
        pid_map_2 = repo.add_pages_bulk(doc_id, inv)
        assert pid_map_2 == pid_map_1
        repo.add_regions_and_statuses_batch(
            doc_id,
            [_mk(pid_map_2[1], "PUMP", 0), _mk(pid_map_2[1], "VALVE", 1)],
            [(1, PageStatus.INDEXED, None)],
            include_lexicon=False,
        )
        # Page 2 retried with empty regions (e.g. skipped) -> old page 2 region must be removed
        repo.add_regions_and_statuses_batch(
            doc_id,
            [],
            [(2, PageStatus.SKIPPED, None)],
            include_lexicon=False,
        )

        with repo._get_connection() as conn:
            reg_count = conn.execute(
                "SELECT COUNT(*) FROM text_regions WHERE document_id = ?", (str(doc_id),)
            ).fetchone()[0]
            fts_count = conn.execute(
                "SELECT COUNT(*) FROM text_regions_fts WHERE document_id = ?", (str(doc_id),)
            ).fetchone()[0]
            page_count = conn.execute(
                "SELECT COUNT(*) FROM pages WHERE document_id = ?", (str(doc_id),)
            ).fetchone()[0]

        assert reg_count == 2
        assert fts_count == 2
        assert page_count == 2
    finally:
        repo.offload_document(doc_id, purge_vault=False)
