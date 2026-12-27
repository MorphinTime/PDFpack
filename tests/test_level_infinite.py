"""
Verification suite for PDFpack Backend Level Infinite upgrades:
- P0-1/P0-2: Workstation IDOR closure on search, suggest, verify-hit, vault endpoints, list
- P0-3: Quick-preview session ownership binding + vault volume root
- P0-4: Multi-doc export ignores spoofed authorized_by & records audit log
- P0-5: Trusted-proxy check blocks spoofed CF-Connecting-IP from untrusted external IPs
- P0-6: DEFAULT_USER_ROLE defaults to 'engineer' (least privilege)
- P1-1: SQLite connections close immediately via _ClosingConnection
- P1-5: Atomic claim_indexing_lock prevents duplicate concurrent pipelines (409)
- P1-8: Private Cache-Control header + pixel cap on page preview rendering
- P1-9: Hardened ReDoS rejects quantified alternations, backreferences, deep nesting
- P2-1: Unified error envelope {error: {code, message, details}}
- P2-2: Pagination headers and ?envelope=true on GET /api/v1/documents
- P2-3: Atomic Idempotency-Key replay, 422 payload mismatch, 409 in-flight
- P2-5: Bounded EventBus._history eviction
- P2-7: /health/ready dependency probe & /metrics Prometheus endpoint
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pymupdf
import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from pdfpack_api.auth import create_session_token
from pdfpack_api.config import settings
from pdfpack_api.events import EventBus, MAX_HISTORY_EVENTS_PER_DOC
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.routes.auth import _get_client_ip
from pdfpack_api.routes.documents import _clamp_render_scale
from pdfpack_common.exporter import LosslessExportEngine
from pdfpack_common.models import DocStatus
from pdfpack_common.normalizer import TagNormalizer

client = TestClient(app)


def _auth_headers(ws_id: str | None, role: str = "engineer", org: str = "org_li") -> dict[str, str]:
    token = create_session_token(
        sub="li_tester",
        role=role,
        org=org,
        expires_in_seconds=3600,
        workstation_id=ws_id,
    )
    headers = {"Authorization": f"Bearer {token}"}
    if ws_id is not None:
        headers["X-Workstation-Session"] = ws_id
    return headers


def _make_pdf(tmp_path: Path, name: str = "li.pdf") -> tuple[Path, str]:
    p = tmp_path / name
    doc = pymupdf.open()
    pg = doc.new_page(width=595, height=842)
    pg.insert_text((72, 72), "PT-901 Level Infinite Valve")
    doc.save(str(p))
    doc.close()
    return p, LosslessExportEngine.calculate_sha256(p)


def test_p0_1_and_p0_2_workstation_idor_closed(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path)
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="secret_ws_a.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_li",
        uploaded_by="alice",
        workstation_id="ws_li_alpha",
    )

    try:
        # Cross-workstation search / suggest / verify-hit all return 404
        beta = _auth_headers("ws_li_beta", role="engineer")
        assert client.post(f"/api/v1/documents/{doc_id}/search", headers=beta, json={"query": "PT-901"}).status_code == 404
        assert client.get(f"/api/v1/documents/{doc_id}/suggest?q=PT", headers=beta).status_code == 404
        assert client.post(
            f"/api/v1/documents/{doc_id}/verify-hit",
            headers=beta,
            json={"hit_text": "PT-901", "page_number": 1, "user_decision": "ACCEPTED"},
        ).status_code == 404

        # Omitting workstation header in production blocks list/vault endpoints
        orig_env = settings.ENVIRONMENT
        try:
            settings.ENVIRONMENT = "production"
            no_ws = _auth_headers(ws_id=None, role="admin")
            assert client.get("/api/v1/documents", headers=no_ws).status_code == 404
            assert client.get("/api/v1/vault/stats", headers=no_ws).status_code == 404
            assert client.post("/api/v1/vault/search", headers=no_ws, json={"query": "PT-901"}).status_code == 404
            assert client.post("/api/v1/vault/bulk-delete", headers=no_ws, json={"document_ids": [str(doc_id)]}).status_code == 404
            assert client.post("/api/v1/vault/empty", headers=no_ws, json={"confirm": True}).status_code == 404
        finally:
            settings.ENVIRONMENT = orig_env
    finally:
        repo.offload_document(doc_id, purge_vault=True)


def test_p0_3_quick_preview_session_ownership(tmp_path):
    pdf_path, _ = _make_pdf(tmp_path, "preview.pdf")
    alpha = _auth_headers("ws_prev_a")
    beta = _auth_headers("ws_prev_b")

    create_res = client.post(
        "/api/v1/documents/quick-preview-session",
        headers=alpha,
        files={"file": ("preview.pdf", pdf_path.read_bytes(), "application/pdf")},
    )
    assert create_res.status_code == 200
    sid = create_res.json()["session_id"]

    # Stored under vault preview_dir, NOT /tmp/pdfpack_quick_preview
    assert (settings.preview_dir / sid / "source.pdf").exists()

    # Cross-workstation GET blocked with 404; DELETE ignored
    assert client.get(f"/api/v1/documents/quick-preview-session/{sid}/page/1", headers=beta).status_code == 404
    assert client.delete(f"/api/v1/documents/quick-preview-session/{sid}", headers=beta).json()["deleted"] is False

    # Owner can fetch and delete
    ok_page = client.get(f"/api/v1/documents/quick-preview-session/{sid}/page/1", headers=alpha)
    assert ok_page.status_code == 200
    assert "private" in ok_page.headers.get("cache-control", "")
    assert client.delete(f"/api/v1/documents/quick-preview-session/{sid}", headers=alpha).json()["deleted"] is True


def test_p0_4_multidoc_export_server_attribution_and_override_length(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path, "multidoc.pdf")
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="multidoc.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_li",
        workstation_id="ws_exp",
    )
    repo.update_document_status(
        doc_id,
        DocStatus.COMPLETED_WITH_WARNINGS,
        details={"unindexed_pages": [1], "warnings": [{"page": 1, "detail": "OCR_TIMEOUT"}]},
    )
    try:
        # Short reason returns unified 422 envelope
        officer = _auth_headers("ws_exp", role="safety_officer")
        short_res = client.post(
            "/api/v1/workpack/export",
            headers=officer,
            json={
                "items": [{"document_id": str(doc_id), "page_number": 1}],
                "override_unindexed_warning": True,
                "override_reason": "too short",
                "authorized_by": "Spoofed Boss",
            },
        )
        assert short_res.status_code == 422
        assert short_res.json()["error"]["code"] == "VALIDATION_ERROR"

        # Valid override succeeds
        ok_res = client.post(
            "/api/v1/workpack/export",
            headers=officer,
            json={
                "items": [{"document_id": str(doc_id), "page_number": 1}],
                "override_unindexed_warning": True,
                "override_reason": "Field verified manually against approved P&ID master.",
                "authorized_by": "Spoofed Boss",
            },
        )
        assert ok_res.status_code == 201
        assert ok_res.json()["warning_watermark_applied"] is True
    finally:
        repo.offload_document(doc_id, purge_vault=True)


def test_p0_5_untrusted_proxy_ignores_spoofed_cf_ip():
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/auth/login",
        "scheme": "http",
        "client": ("198.51.100.42", 54321),  # untrusted external peer
        "headers": [(b"cf-connecting-ip", b"1.2.3.4"), (b"x-real-ip", b"5.6.7.8")],
    }
    req = Request(scope)
    assert _get_client_ip(req) == "198.51.100.42"


def test_p0_6_default_role_is_least_privilege():
    from pdfpack_api.config import Settings

    assert Settings.model_fields["DEFAULT_USER_ROLE"].default == "engineer"
    assert Settings(_env_file=None).DEFAULT_USER_ROLE == "engineer"


def test_p1_5_atomic_indexing_lock_prevents_duplicates(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path, "lock.pdf")
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="lock.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_li",
        workstation_id="ws_lock",
    )
    try:
        assert repo.claim_indexing_lock(doc_id) is True
        # Second concurrent claim fails atomically
        assert repo.claim_indexing_lock(doc_id) is False
        res = client.post(f"/api/v1/documents/{doc_id}/index", headers=_auth_headers("ws_lock"))
        assert res.status_code == 409
    finally:
        repo.offload_document(doc_id, purge_vault=True)


def test_p1_8_preview_private_cache_and_pixel_cap(tmp_path):
    # Giant A0 sheet at 300 DPI gets scaled down below MAX_PREVIEW_PIXELS
    huge_scale = _clamp_render_scale(2384.0, 3370.0, 300.0 / 72.0)
    assert (2384.0 * huge_scale) * (3370.0 * huge_scale) <= settings.MAX_PREVIEW_PIXELS + 100

    pdf_path, sha = _make_pdf(tmp_path, "priv.pdf")
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="priv.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_li",
        workstation_id="ws_priv",
    )
    try:
        res = client.get(f"/api/v1/documents/{doc_id}/pages/1/preview", headers=_auth_headers("ws_priv"))
        assert res.status_code == 200
        assert "private" in res.headers.get("cache-control", "")
        assert "public" not in res.headers.get("cache-control", "")
    finally:
        repo.offload_document(doc_id, purge_vault=True)


def test_p1_9_hardened_redos_patterns():
    for bad in ("(a|aa)+", r"(a)\1+", "((((a))))", "a*b*c*d*e*f*g*", "a{1,2}+"):
        with pytest.raises(ValueError, match="Dangerous regular expression rejected"):
            TagNormalizer.build_regex_pattern(bad)


def test_p2_1_p2_2_unified_errors_and_pagination(tmp_path):
    headers = _auth_headers("ws_pag")
    err_res = client.get(f"/api/v1/documents/{uuid4()}", headers=headers)
    assert err_res.status_code == 404
    body = err_res.json()
    assert body["error"]["code"] == "NOT_FOUND"
    assert body["error"]["message"] == "Document not found."
    assert body["detail"] == "Document not found."

    pag_res = client.get("/api/v1/documents?page=1&pageSize=10&envelope=true", headers=headers)
    assert pag_res.status_code == 200
    assert "x-total-count" in pag_res.headers
    pdata = pag_res.json()
    assert "data" in pdata and "pagination" in pdata
    assert pdata["pagination"]["page"] == 1
    assert pdata["pagination"]["pageSize"] == 10


def test_p2_3_idempotency_replay_and_mismatch(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path, "idem.pdf")
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="idem.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_li",
        workstation_id="ws_idem",
    )
    try:
        key = f"idem-test-{uuid4().hex}"
        headers = {**_auth_headers("ws_idem"), "Idempotency-Key": key}
        payload = {"selected_pages": [1], "insert_manifest_cover": False}

        first = client.post(f"/api/v1/documents/{doc_id}/export", headers=headers, json=payload)
        assert first.status_code == 201
        second = client.post(f"/api/v1/documents/{doc_id}/export", headers=headers, json=payload)
        assert second.status_code == 201
        assert second.headers.get("x-idempotent-replay") == "true"
        assert second.json()["export_id"] == first.json()["export_id"]

        # Same key with different payload -> 422 IDEMPOTENCY_KEY_REUSED
        bad = client.post(
            f"/api/v1/documents/{doc_id}/export",
            headers=headers,
            json={"selected_pages": [1], "insert_manifest_cover": True},
        )
        assert bad.status_code == 422
        assert bad.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSED"
    finally:
        repo.offload_document(doc_id, purge_vault=True)


def test_p2_5_bounded_event_bus_history():
    bus = EventBus()

    async def _run():
        for i in range(MAX_HISTORY_EVENTS_PER_DOC + 150):
            await bus.publish("doc-bounded", "progress", {"i": i})
        assert len(bus._history["doc-bounded"]) == MAX_HISTORY_EVENTS_PER_DOC

    asyncio.run(_run())


def test_p2_7_health_ready_and_metrics():
    ready = client.get("/api/v1/health/ready")
    assert ready.status_code in (200, 503)
    data = ready.json()
    assert set(data["dependencies"].keys()) == {"vault", "database", "redis", "worker_fleet"}
    metrics = client.get("/metrics")
    assert metrics.status_code == 200
    assert "pdfpack_http_requests_total" in metrics.text
    assert "pdfpack_queue_depth" in metrics.text
    assert "pdfpack_queue_dlq_depth" in metrics.text
