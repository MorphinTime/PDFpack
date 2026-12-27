"""Tests for patience-anchored Myers word diff, windowed SSIM, and /compare API route."""

from __future__ import annotations

import random
from uuid import uuid4

from fastapi.testclient import TestClient
import pymupdf

from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_common.compare import (
    DiffWord,
    compare_words,
    merge_line_rects,
    structural_similarity_gray,
)
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageTextRegion,
)


def _w(text: str, page: int, idx: int) -> DiffWord:
    x0 = float(idx * 20)
    return DiffWord(text=text, page=page, rect=(x0, 100.0, x0 + 15.0, 112.0))


def test_compare_words_identical_insert_delete_replace():
    a = [_w("VALVE", 1, 0), _w("PT-001A", 1, 1), _w("OPEN", 1, 2)]
    assert compare_words(a, a).identical
    assert compare_words([], []).identical

    ins = [_w("VALVE", 1, 0), _w("PT-001A", 1, 1), _w("BACKUP", 1, 2), _w("OPEN", 1, 3)]
    res_ins = compare_words(a, ins)
    assert res_ins.count("INSERTED") == 1
    assert res_ins.changes[0].new.text == "BACKUP"

    rem = [_w("VALVE", 1, 0), _w("OPEN", 1, 1)]
    res_del = compare_words(a, rem)
    assert res_del.count("DELETED") == 1
    assert res_del.changes[0].old.text == "PT-001A"

    rep = [_w("VALVE", 1, 0), _w("PT-002B", 1, 1), _w("OPEN", 1, 2)]
    res_rep = compare_words(a, rep)
    assert res_rep.count("REPLACED") == 1
    assert res_rep.changes[0].old.text == "PT-001A"
    assert res_rep.changes[0].new.text == "PT-002B"


def test_compare_words_large_patience_anchor_and_disjoint_cap():
    base_old = [_w(f"TOK{i}", 1, i % 50) for i in range(1800)]
    base_new = list(base_old)
    base_new[900] = _w("REV_B_VALVE", 1, 900 % 50)
    res = compare_words(base_old, base_new)
    assert res.count("REPLACED") == 1
    assert res.changes[0].old.text == "TOK900"
    assert res.changes[0].new.text == "REV_B_VALVE"

    # Disjoint > _MAX_EDIT_DISTANCE falls back cleanly without OOM
    d_old = [_w("X", 1, i % 40) for i in range(1200)]
    d_new = [_w("Y", 1, i % 40) for i in range(1200)]
    d_res = compare_words(d_old, d_new)
    assert d_res.count("REPLACED") == 1


def test_merge_line_rects_forward_only_and_tall_height():
    words = [_w("FEED", 1, 0), _w("WATER", 1, 1)]
    assert merge_line_rects(words) == [(0.0, 100.0, 35.0, 112.0)]

    # Backwards jump must NOT merge into the previous rect
    backwards = [_w("RIGHT", 1, 5), _w("LEFT", 1, 0)]
    assert len(merge_line_rects(backwards)) == 2


def test_structural_similarity_gray_properties_and_small_window():
    rng = random.Random(42)
    w, h = 40, 30
    base = bytes(rng.randint(30, 220) for _ in range(w * h))
    light_noise = bytes(min(255, p + 5) for p in base)
    heavy_noise = bytes(max(0, min(255, p + rng.randint(-60, 60))) for p in base)

    s_same = structural_similarity_gray(base, base, w, h)
    s_light = structural_similarity_gray(base, light_noise, w, h)
    s_heavy = structural_similarity_gray(base, heavy_noise, w, h)

    assert s_same is not None and abs(s_same - 1.0) < 1e-9
    assert s_light is not None and s_heavy is not None
    assert s_same > s_light > s_heavy

    # Smaller than 11x11 window exercises global SSIM branch
    small = bytes([100] * (5 * 5))
    assert abs((structural_similarity_gray(small, small, 5, 5) or 0.0) - 1.0) < 1e-9

    assert structural_similarity_gray(base, base[:-10], w, h) is None
    assert structural_similarity_gray(b"", b"", 0, 0) is None


def test_compare_api_endpoint_full_lifecycle(tmp_path):
    doc1_id = uuid4()
    doc2_id = uuid4()
    doc_empty_id = uuid4()
    doc_other_org_id = uuid4()

    pdf_a = tmp_path / "rev_a.pdf"
    pdf_b = tmp_path / "rev_b.pdf"
    for p, txt in ((pdf_a, "PT-101A"), (pdf_b, "PT-101B")):
        d = pymupdf.open()
        pg = d.new_page(width=160, height=160)
        pg.insert_text((20, 40), txt, fontsize=12)
        d.save(str(p))
        d.close()

    try:
        repo.create_document(doc1_id, "rev_a.pdf", str(pdf_a), "a" * 64, 15, organization_id="org_default")
        repo.create_document(doc2_id, "rev_b.pdf", str(pdf_b), "b" * 64, 15, organization_id="org_default")
        repo.create_document(doc_empty_id, "empty.pdf", str(pdf_a), "c" * 64, 15, organization_id="org_default")
        repo.create_document(doc_other_org_id, "secret.pdf", str(pdf_a), "d" * 64, 15, organization_id="org_other")

        repo.update_document_total_pages(doc1_id, 1)
        repo.update_document_total_pages(doc2_id, 1)
        repo.update_document_status(doc1_id, DocStatus.READY_FOR_SEARCH)
        repo.update_document_status(doc2_id, DocStatus.READY_FOR_SEARCH)

        # Capture real returned page_ids (valid PageInventoryRecord schema)
        p1_id = repo.add_page(
            doc1_id,
            PageInventoryRecord(
                page_number=1,
                width_points=160,
                height_points=160,
                rotation_degrees=0,
                route=PageRoute.NATIVE_DIGITAL,
                native_char_count=7,
                embedded_fonts_count=1,
            ),
        )
        p2_id = repo.add_page(
            doc2_id,
            PageInventoryRecord(
                page_number=1,
                width_points=160,
                height_points=160,
                rotation_degrees=0,
                route=PageRoute.NATIVE_DIGITAL,
                native_char_count=7,
                embedded_fonts_count=1,
            ),
        )

        # Include a legacy region_kind=None word row to confirm it is not dropped
        repo.add_regions(
            doc1_id,
            [
                PageTextRegion(
                    id=uuid4(),
                    page_id=p1_id,
                    document_id=doc1_id,
                    source_type="NATIVE",
                    raw_text="PT-101A",
                    normalized_text="PT101A",
                    bbox=BoundingBox(x=10, y=100, width=40, height=12),
                    confidence=1.0,
                    reading_order=0,
                    region_kind=None,
                )
            ],
        )
        repo.add_regions(
            doc2_id,
            [
                PageTextRegion(
                    id=uuid4(),
                    page_id=p2_id,
                    document_id=doc2_id,
                    source_type="NATIVE",
                    raw_text="PT-101B",
                    normalized_text="PT101B",
                    bbox=BoundingBox(x=10, y=100, width=40, height=12),
                    confidence=1.0,
                    reading_order=0,
                    region_kind="WORD",
                )
            ],
        )

        client = TestClient(app)

        # Happy path + visual SSIM
        resp = client.post(
            "/api/v1/documents/compare",
            json={
                "old_document_id": str(doc1_id),
                "new_document_id": str(doc2_id),
                "include_visual_ssim": True,
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["summary"]["replaced"] == 1
        assert body["changes"][0]["old"]["text"] == "PT-101A"
        assert body["changes"][0]["new"]["text"] == "PT-101B"
        assert body["visual_ssim"] is not None
        assert body["visual_ssim"][0]["old_page"] == 1
        assert body["visual_ssim"][0]["page"] == 1
        assert 0.0 <= body["visual_ssim"][0]["ssim"] < 1.0

        # Self-compare shortcut returns identical
        same = client.post(
            "/api/v1/documents/compare",
            json={"old_document_id": str(doc1_id), "new_document_id": str(doc1_id)},
        )
        assert same.status_code == 200
        assert same.json()["summary"]["identical"] is True

        # Empty document (total_pages=0) rejects requested page 1 with 422
        empty_bad = client.post(
            "/api/v1/documents/compare",
            json={"old_document_id": str(doc_empty_id), "new_document_id": str(doc2_id), "old_pages": [1]},
        )
        assert empty_bad.status_code == 422

        # Out-of-range page rejected with 422
        bad = client.post(
            "/api/v1/documents/compare",
            json={"old_document_id": str(doc1_id), "new_document_id": str(doc2_id), "old_pages": [99]},
        )
        assert bad.status_code == 422

        # Missing doc and cross-org doc return IDENTICAL 404 message (no enumeration leak)
        missing = client.post(
            "/api/v1/documents/compare",
            json={"old_document_id": str(uuid4()), "new_document_id": str(doc2_id)},
        )
        other_org = client.post(
            "/api/v1/documents/compare",
            json={"old_document_id": str(doc_other_org_id), "new_document_id": str(doc2_id)},
        )
        assert missing.status_code == 404
        assert other_org.status_code == 404
        assert missing.json()["detail"] == other_org.json()["detail"] == "Document not found."
    finally:
        for did in (doc1_id, doc2_id, doc_empty_id, doc_other_org_id):
            try:
                repo.offload_document(did, purge_vault=True)
            except Exception:
                pass
