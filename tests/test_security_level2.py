"""
Regression tests for PDFpack Security Level-2 remediation (branch: security_fix_l2).
Covers L2-1 through L2-7 plus strict missing-workstation-ID enforcement in production.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import importlib
import io
import json
import os
import time
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pymupdf
import pytest
from fastapi.testclient import TestClient

from pdfpack_api.auth import (
    JWT_AUDIENCE,
    JWT_ISSUER,
    create_session_token,
    verify_session_token,
)
from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.routes import auth as auth_routes
from pdfpack_api.routes.documents import MAX_PREVIEW_BYTES, MAX_PREVIEW_DIM_PX
from pdfpack_api.storage import storage_vault


client = TestClient(app)


def _auth_headers(ws_id: str | None = "ws_test_alpha_123456") -> dict[str, str]:
    token = create_session_token(sub="tester", role="admin", expires_in_seconds=3600)
    headers = {"Authorization": f"Bearer {token}"}
    if ws_id is not None:
        headers["X-Workstation-Session"] = ws_id
    return headers


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _sign_custom_jwt(header: dict, payload: dict) -> str:
    h = _b64url(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p = _b64url(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), f"{h}.{p}".encode("utf-8"), hashlib.sha256).digest()
    return f"{h}.{p}.{_b64url(sig)}"


def _make_pdf_bytes(width: float = 200, height: float = 200) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=width, height=height)
    page.insert_text((20, 40), "PDFpack Level 2 Test")
    data = doc.tobytes()
    doc.close()
    return data


# --- L2-1: API docs disabled in production ---

def test_l2_1_docs_disabled_in_production():
    import pdfpack_api.main as main_mod
    orig_env = settings.ENVIRONMENT
    try:
        settings.ENVIRONMENT = "production"
        importlib.reload(main_mod)
        prod_client = TestClient(main_mod.app)
        for path in ("/docs", "/redoc", "/openapi.json", "/api/v1/docs", "/api/v1/redoc", "/api/v1/openapi.json"):
            res = prod_client.get(path)
            assert res.status_code == 404, f"Expected 404 for {path}, got {res.status_code}"
    finally:
        settings.ENVIRONMENT = orig_env
        importlib.reload(main_mod)


# --- L2-2: Quick-preview size, magic, dimension caps, generic errors ---

def test_l2_2_quick_preview_rejects_non_pdf_magic():
    res = client.post(
        "/api/v1/documents/quick-preview",
        headers=_auth_headers(),
        files={"file": ("fake.pdf", b"NOT_A_PDF_HEADER", "application/pdf")},
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "Invalid PDF file."


def test_l2_2_quick_preview_rejects_corrupt_pdf_generic_error():
    res = client.post(
        "/api/v1/documents/quick-preview",
        headers=_auth_headers(),
        files={"file": ("broken.pdf", b"%PDF-1.4 garbage corrupted bytes", "application/pdf")},
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "Unable to render PDF preview."


def test_l2_2_quick_preview_rejects_oversized_file():
    oversized = b"%PDF-1.4" + (b"0" * (MAX_PREVIEW_BYTES + 1))
    res = client.post(
        "/api/v1/documents/quick-preview",
        headers=_auth_headers(),
        files={"file": ("huge.pdf", oversized, "application/pdf")},
    )
    assert res.status_code == 413


def test_l2_2_quick_preview_caps_huge_page_dimensions():
    huge_pdf = _make_pdf_bytes(width=10000, height=5000)
    res = client.post(
        "/api/v1/documents/quick-preview",
        headers=_auth_headers(),
        files={"file": ("huge_dims.pdf", huge_pdf, "application/pdf")},
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "image/jpeg"
    img_doc = pymupdf.open(stream=res.content, filetype="jpeg")
    try:
        rect = img_doc[0].rect
        assert max(rect.width, rect.height) <= MAX_PREVIEW_DIM_PX + 1
    finally:
        img_doc.close()


# --- L2-3: Chunked upload quota, session binding, total_chunks validation ---

def test_l2_3_chunk_quota_and_session_binding():
    ws_a = f"ws_a_{uuid4().hex[:12]}"
    ws_b = f"ws_b_{uuid4().hex[:12]}"
    pdf_bytes = _make_pdf_bytes()

    init_res = client.post(
        "/api/v1/documents/upload/init",
        headers=_auth_headers(ws_a),
        json={"filename": "bound.pdf", "total_size": len(pdf_bytes), "total_chunks": 2},
    )
    assert init_res.status_code == 200
    upload_id = init_res.json()["upload_id"]

    try:
        # Cross-workspace chunk upload blocked
        cross_res = client.post(
            "/api/v1/documents/upload/chunk",
            headers=_auth_headers(ws_b),
            data={"upload_id": upload_id, "chunk_index": "0"},
            files={"chunk_file": ("chunk0", pdf_bytes[:100], "application/octet-stream")},
        )
        assert cross_res.status_code == 404

        # Exceeding declared total_size during chunk upload returns 413
        over_res = client.post(
            "/api/v1/documents/upload/chunk",
            headers=_auth_headers(ws_a),
            data={"upload_id": upload_id, "chunk_index": "0"},
            files={"chunk_file": ("chunk0", pdf_bytes + b"EXTRA", "application/octet-stream")},
        )
        assert over_res.status_code == 413

        # Mismatched total_chunks on complete rejected
        bad_complete = client.post(
            "/api/v1/documents/upload/complete",
            headers=_auth_headers(ws_a),
            json={"upload_id": upload_id, "filename": "bound.pdf", "total_chunks": 1},
        )
        assert bad_complete.status_code == 400
    finally:
        storage_vault.cleanup_chunks(upload_id)


def test_l2_3_cleanup_expired_sessions_removes_meta_file(tmp_path):
    upload_id = str(uuid4())
    storage_vault.init_chunk_session(
        upload_id=upload_id,
        filename="stale.pdf",
        total_size=100,
        total_chunks=1,
        organization_id="org_default",
        workstation_id=f"ws_stale_{uuid4().hex[:8]}",
    )
    chunk_dir = storage_vault._chunk_dir(upload_id)
    old_time = time.time() - (3 * 3600)
    os.utime(chunk_dir, (old_time, old_time))
    purged = storage_vault.cleanup_expired_sessions(max_age_hours=2)
    assert purged >= 1
    assert not chunk_dir.exists()


# --- L2-4: Export ownership & Option B strict missing workstation ID ---

def test_l2_4_export_ownership_and_no_disk_fallback(tmp_path):
    ws_a = f"ws_exp_a_{uuid4().hex[:10]}"
    ws_b = f"ws_exp_b_{uuid4().hex[:10]}"
    export_id = uuid4()
    dummy_file = tmp_path / f"{export_id}.pdf"
    dummy_file.write_bytes(b"%PDF-1.4 dummy export")

    repo.save_export({
        "export_id": export_id,
        "document_id": uuid4(),
        "file_path": str(dummy_file),
        "status": "VALIDATED_AND_READY",
        "output_pages": 1,
        "source_sha256": "abc",
        "output_sha256": "def",
        "integrity_verified": True,
        "download_url": f"/api/v1/exports/{export_id}/download/test.pdf",
        "filename": "test.pdf",
        "organization_id": "pdfpack_engineering_vault",
        "workstation_id": ws_a,
    })

    # Same workspace succeeds
    ok_res = client.get(f"/api/v1/exports/{export_id}/download/test.pdf", headers=_auth_headers(ws_a))
    assert ok_res.status_code == 200

    # Different workspace gets 404 on download and rename
    deny_dl = client.get(f"/api/v1/exports/{export_id}/download/test.pdf", headers=_auth_headers(ws_b))
    assert deny_dl.status_code == 404
    deny_rn = client.patch(
        f"/api/v1/exports/{export_id}/filename",
        headers=_auth_headers(ws_b),
        json={"filename": "hijack.pdf"},
    )
    assert deny_rn.status_code == 404

    # Missing workstation_id in production gets 404 (Option B strict)
    orig_env = settings.ENVIRONMENT
    try:
        settings.ENVIRONMENT = "production"
        strict_res = client.get(
            f"/api/v1/exports/{export_id}/download/test.pdf",
            headers=_auth_headers(ws_id=None),
        )
        assert strict_res.status_code == 404
    finally:
        settings.ENVIRONMENT = orig_env

    # Orphan file on disk without DB record returns 404 (disk fallback removed)
    orphan_id = uuid4()
    orphan_dir = settings.VAULT_DIR / "exports"
    orphan_dir.mkdir(parents=True, exist_ok=True)
    orphan_path = orphan_dir / f"{orphan_id}.pdf"
    orphan_path.write_bytes(b"%PDF-1.4 orphan")
    try:
        orphan_res = client.get(
            f"/api/v1/exports/{orphan_id}/download/orphan.pdf",
            headers=_auth_headers(ws_a),
        )
        assert orphan_res.status_code == 404
    finally:
        orphan_path.unlink(missing_ok=True)


# --- L2-5: Login rate-limit fallback when Redis down & password max_length ---

def test_l2_5_rate_limit_fallback_when_redis_unavailable():
    test_ip = "203.0.113.222"
    auth_routes._login_attempts_fallback.pop(test_ip, None)
    orig_pwd = settings.APP_ACCESS_PASSWORD
    settings.APP_ACCESS_PASSWORD = "correct_password_123"
    def _raise_redis_down():
        raise ConnectionError("redis down")

    try:
        auth_routes.set_redis_client_override(_raise_redis_down)
        for _ in range(5):
            res = client.post(
                "/api/v1/auth/login",
                headers={"CF-Connecting-IP": test_ip},
                json={"password": "wrong_password"},
            )
            assert res.status_code == 401
        locked = client.post(
            "/api/v1/auth/login",
            headers={"CF-Connecting-IP": test_ip},
            json={"password": "wrong_password"},
        )
        assert locked.status_code == 429
        assert "Retry-After" in locked.headers
    finally:
        auth_routes.set_redis_client_override(None)
        settings.APP_ACCESS_PASSWORD = orig_pwd
        auth_routes._login_attempts_fallback.pop(test_ip, None)


def test_l2_5_login_password_max_length():
    res = client.post("/api/v1/auth/login", json={"password": "a" * 300})
    assert res.status_code == 422


# --- L2-6: JWT alg / exp / iat / iss / aud verification ---

def test_l2_6_jwt_verification_hardening():
    now = int(time.time())
    base_payload = {
        "jti": uuid4().hex,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "sub": "tester",
        "role": "admin",
        "iat": now,
        "exp": now + 3600,
    }
    # Valid token
    assert verify_session_token(create_session_token()) is not None

    # Wrong alg
    assert verify_session_token(_sign_custom_jwt({"alg": "none", "typ": "JWT"}, base_payload)) is None
    assert verify_session_token(_sign_custom_jwt({"alg": "HS512", "typ": "JWT"}, base_payload)) is None

    # Missing exp or iat
    no_exp = {k: v for k, v in base_payload.items() if k != "exp"}
    assert verify_session_token(_sign_custom_jwt({"alg": "HS256", "typ": "JWT"}, no_exp)) is None
    no_iat = {k: v for k, v in base_payload.items() if k != "iat"}
    assert verify_session_token(_sign_custom_jwt({"alg": "HS256", "typ": "JWT"}, no_iat)) is None

    # Future iat beyond skew
    future_iat = dict(base_payload, iat=now + 600)
    assert verify_session_token(_sign_custom_jwt({"alg": "HS256", "typ": "JWT"}, future_iat)) is None

    # Wrong iss / aud
    assert verify_session_token(_sign_custom_jwt({"alg": "HS256", "typ": "JWT"}, dict(base_payload, iss="evil"))) is None
    assert verify_session_token(_sign_custom_jwt({"alg": "HS256", "typ": "JWT"}, dict(base_payload, aud="evil"))) is None


# --- L2-7: Minimal health endpoint & X-Request-ID validation ---

def test_l2_7_health_minimal_and_request_id_sanitized():
    h = client.get("/api/v1/health")
    assert h.status_code == 200
    assert h.json() == {"status": "healthy"}

    bad_req = client.get("/api/v1/health", headers={"X-Request-ID": "bad id; injected=1"})
    returned_id = bad_req.headers.get("x-request-id", "")
    assert returned_id != "bad id; injected=1"
    assert len(returned_id) == 32

    good_req = client.get("/api/v1/health", headers={"X-Request-ID": "req_valid-123"})
    assert good_req.headers.get("x-request-id") == "req_valid-123"
