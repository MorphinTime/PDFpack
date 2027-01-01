"""
Regression tests for Phase 1 hardening fixes:
- P0-1: Offloading one document must never purge other users' active chunk upload sessions.
- P0-2: Isolated engineer can delete their own document; deleting missing doc returns 404;
        ROLE_PERMISSIONS aligns with single-user isolated workstation model.
- P0-3 / P0-4: Queue publish failure fails closed (503) in production-like mode;
               retry_or_dlq never ACKs the message when re-enqueue or DLQ publish fails.
- P0-5: Export failures before completion release Idempotency-Key so retries succeed.
- P0-6: is_token_revoked_async fails closed in production-like mode when Redis client is None.
- P0-7: wipe_scope_data escapes SQL LIKE wildcards (_ and %) so ws_1 never wipes wsA1 keys.
- Quota / disk space guards return HTTP 507 with plain-English messages.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pymupdf
from fastapi.testclient import TestClient

from pdfpack_api.auth import create_session_token, has_permission, is_token_revoked_async
from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.storage import storage_vault
from pdfpack_common.exporter import LosslessExportEngine
from pdfpack_common.tasks import TaskQueue

client = TestClient(app)


def _auth_headers(ws_id: str, role: str = "user", org: str = "org_p1") -> dict[str, str]:
    token = create_session_token(
        sub="p1_user",
        role=role,
        org=org,
        expires_in_seconds=3600,
        workstation_id=ws_id,
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": ws_id,
    }


def _make_pdf(tmp_path: Path, name: str = "p1.pdf") -> tuple[Path, str]:
    p = tmp_path / name
    doc = pymupdf.open()
    pg = doc.new_page(width=595, height=842)
    pg.insert_text((72, 72), "PT-101 Phase One")
    doc.save(str(p))
    doc.close()
    return p, LosslessExportEngine.calculate_sha256(p)


def test_p0_1_offload_does_not_wipe_other_chunk_sessions(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path)
    doc_id = uuid4()
    ws_a = f"ws_p1_a_{uuid4().hex[:6]}"
    ws_b = f"ws_p1_b_{uuid4().hex[:6]}"
    repo.create_document(
        doc_id=doc_id,
        filename="offload_me.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_p1",
        uploaded_by="p1_user",
        workstation_id=ws_a,
    )

    upload_id = str(uuid4())
    storage_vault.init_chunk_session(
        upload_id=upload_id,
        filename="active_upload.pdf",
        total_size=1024,
        total_chunks=1,
        organization_id="org_p1",
        workstation_id=ws_b,
    )
    try:
        res = client.post(
            f"/api/v1/documents/{doc_id}/offload?purge_vault=false",
            headers=_auth_headers(ws_a),
        )
        assert res.status_code == 200
        assert storage_vault.get_chunk_session(upload_id) is not None
    finally:
        storage_vault.cleanup_chunks(upload_id)
        repo.offload_document(doc_id, purge_vault=True)


def test_p0_2_engineer_can_delete_own_doc_and_missing_returns_404(tmp_path):
    assert has_permission("user", "delete") is True
    assert has_permission("user", "override_safety") is False
    assert has_permission("user", "admin") is False

    ws = f"ws_p1_del_{uuid4().hex[:6]}"
    headers = _auth_headers(ws, role="user")

    # Deleting a non-existent document must return 404
    missing_res = client.delete(f"/api/v1/documents/{uuid4()}", headers=headers)
    assert missing_res.status_code == 404

    pdf_path, sha = _make_pdf(tmp_path)
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="mine.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_p1",
        uploaded_by="p1_user",
        workstation_id=ws,
    )
    own_res = client.delete(f"/api/v1/documents/{doc_id}", headers=headers)
    assert own_res.status_code == 200


def test_p0_4_retry_or_dlq_does_not_ack_when_publish_fails():
    fake_redis = MagicMock()
    task = {
        "document_id": str(uuid4()),
        "pdf_path": "/tmp/fake.pdf",
        "attempt": 1,
    }
    with patch.object(TaskQueue, "publish_task", return_value=False), patch("time.sleep"):
        outcome = TaskQueue.retry_or_dlq(fake_redis, "1-0", task, "transient error", retryable=True)
    assert outcome == "RETRY_FAILED"
    fake_redis.xack.assert_not_called()

    with patch.object(TaskQueue, "route_to_dlq", return_value=False):
        outcome_dlq = TaskQueue.retry_or_dlq(fake_redis, "1-0", task, "fatal error", retryable=False)
    assert outcome_dlq == "DLQ_FAILED"
    fake_redis.xack.assert_not_called()


def test_p0_3_upload_returns_503_when_queue_unavailable_in_production(tmp_path):
    pdf_path, _ = _make_pdf(tmp_path)
    ws = f"ws_p1_q_{uuid4().hex[:6]}"
    orig_env = settings.ENVIRONMENT
    orig_redis = settings.REDIS_URL
    settings.ENVIRONMENT = "production"
    settings.REDIS_URL = "redis://localhost:6379/0"
    try:
        with (
            patch("pdfpack_api.auth.is_token_revoked_async", new_callable=AsyncMock, return_value=False),
            patch("pdfpack_api.services.auth_service.is_user_session_revoked_async", new_callable=AsyncMock, return_value=False),
            patch.object(TaskQueue, "is_worker_fleet_active", return_value=False),
            patch.object(TaskQueue, "publish_task", return_value=False),
        ):
            res = client.post(
                "/api/v1/documents/upload",
                headers=_auth_headers(ws),
                files={"file": ("test.pdf", pdf_path.read_bytes(), "application/pdf")},
            )
            assert res.status_code == 503
            assert "queue" in res.json()["error"]["message"].lower()
    finally:
        settings.ENVIRONMENT = orig_env
        settings.REDIS_URL = orig_redis


def test_p0_5_export_early_failure_releases_idempotency_key():
    ws = f"ws_p1_idem_{uuid4().hex[:6]}"
    idem_key = f"exp_retry_{uuid4().hex[:8]}"
    headers = {**_auth_headers(ws), "Idempotency-Key": idem_key}

    # First call fails with 404 (missing document)
    r1 = client.post(
        f"/api/v1/documents/{uuid4()}/export",
        headers=headers,
        json={"selected_pages": [1]},
    )
    assert r1.status_code == 404

    # Second call with the same key must NOT be stuck at 409 IN_PROGRESS
    r2 = client.post(
        f"/api/v1/documents/{uuid4()}/export",
        headers=headers,
        json={"selected_pages": [1]},
    )
    assert r2.status_code == 404


def test_p0_6_token_revocation_fails_closed_when_redis_none_in_production():
    orig_env = settings.ENVIRONMENT
    orig_redis = settings.REDIS_URL
    settings.ENVIRONMENT = "staging"
    settings.REDIS_URL = "redis://localhost:6379/0"
    try:
        with patch("pdfpack_api.auth.get_async_redis", return_value=None):
            revoked = asyncio.run(is_token_revoked_async(f"jti_{uuid4().hex}"))
            assert revoked is True
    finally:
        settings.ENVIRONMENT = orig_env
        settings.REDIS_URL = orig_redis


def test_p0_7_wipe_escapes_sql_like_wildcards():
    org = f"org_like_{uuid4().hex[:6]}"
    ws_under = "ws_1"
    ws_other = "wsA1"
    key_under = f"{org}:{ws_under}:POST:/x:{uuid4().hex[:8]}"
    key_other = f"{org}:{ws_other}:POST:/x:{uuid4().hex[:8]}"

    state1, _ = repo.claim_idempotency_key(key_under, "a" * 64)
    state2, _ = repo.claim_idempotency_key(key_other, "b" * 64)
    assert state1 == "CLAIMED"
    assert state2 == "CLAIMED"

    try:
        repo.wipe_scope_data(org, ws_under)
        with repo._get_connection() as conn:
            row_under = conn.execute(
                "SELECT scope_key FROM idempotency_keys WHERE scope_key = ?",
                (key_under,),
            ).fetchone()
            row_other = conn.execute(
                "SELECT scope_key FROM idempotency_keys WHERE scope_key = ?",
                (key_other,),
            ).fetchone()
        assert row_under is None
        assert row_other is not None
    finally:
        repo.release_idempotency_key(key_under)
        repo.release_idempotency_key(key_other)


def test_session_storage_quota_returns_507(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path)
    ws = f"ws_p1_quota_{uuid4().hex[:6]}"
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="big.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=5000,
        organization_id="org_p1",
        uploaded_by="p1_user",
        workstation_id=ws,
    )
    orig_limit = settings.MAX_SESSION_STORAGE_BYTES
    settings.MAX_SESSION_STORAGE_BYTES = 5500
    try:
        res = client.post(
            "/api/v1/documents/upload/init",
            headers=_auth_headers(ws),
            json={"filename": "second.pdf", "total_size": 1000, "total_chunks": 1},
        )
        assert res.status_code == 507
        assert "storage is full" in res.json()["error"]["message"].lower()
    finally:
        settings.MAX_SESSION_STORAGE_BYTES = orig_limit
        repo.offload_document(doc_id, purge_vault=True)
