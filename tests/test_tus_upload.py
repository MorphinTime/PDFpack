"""Phase 1B tests for tus 1.0.0 resumable upload, CORS additive headers, and session isolation."""

from __future__ import annotations

import base64
import hashlib
import os
import time
from pathlib import Path
from uuid import UUID, uuid4

from starlette.testclient import TestClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.storage import storage_vault

CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"

client = TestClient(app)


def _auth_headers(workstation_id: str, org_id: str = "org_default") -> dict[str, str]:
    token = create_session_token(
        sub=f"user_{workstation_id}",
        role="engineer",
        org=org_id,
        workstation_id=workstation_id,
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": workstation_id,
    }


def _b64(val: str) -> str:
    return base64.b64encode(val.encode("utf-8")).decode("ascii")


def _checksum_header(data: bytes) -> str:
    return "sha256 " + base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


def test_tus_flag_off_by_default(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_TUS_UPLOAD", False)
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", False)
    headers = _auth_headers("ws_tus_off_01")

    feat = client.get("/api/v1/documents/features", headers=headers)
    assert feat.status_code == 200
    assert feat.json()["hash_precheck"] is False
    assert feat.json()["tus_upload"] is False

    assert client.options("/api/v1/documents/tus", headers=headers).status_code == 404
    assert client.post("/api/v1/documents/tus", headers={**headers, "Upload-Length": "100"}).status_code == 404
    uid = str(uuid4())
    assert client.head(f"/api/v1/documents/tus/{uid}", headers=headers).status_code == 404
    assert client.patch(f"/api/v1/documents/tus/{uid}", headers=headers).status_code == 404
    assert client.delete(f"/api/v1/documents/tus/{uid}", headers=headers).status_code == 404


def test_cors_preserves_existing_and_adds_head_and_tus_headers():
    origin = settings.ALLOWED_CORS_ORIGINS[0]
    resp = client.options(
        "/api/v1/documents/tus",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "HEAD",
            "Access-Control-Request-Headers": "Authorization, Upload-Offset, Tus-Resumable",
        },
    )
    assert resp.status_code == 200
    allow_methods = {m.strip() for m in resp.headers.get("access-control-allow-methods", "").split(",")}
    for expected in ("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"):
        assert expected in allow_methods

    # Regular request exposes both pre-existing headers and additive tus headers
    r_get = client.get("/api/v1/health", headers={"Origin": origin})
    exposed = {h.strip() for h in r_get.headers.get("access-control-expose-headers", "").split(",")}
    for existing in ("Content-Disposition", "Content-Length", "X-Request-ID", "X-Total-Count"):
        assert existing in exposed
    for tus_hdr in ("Location", "Tus-Resumable", "Upload-Offset", "Upload-Length", "Upload-Expires", "X-Document-Id"):
        assert tus_hdr in exposed


def test_tus_full_resumable_upload_and_resume_after_interrupt(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_TUS_UPLOAD", True)
    ws_id = f"ws_tus_ok_{uuid4().hex[:10]}"
    org_id = f"org_tus_ok_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    pdf_bytes = DIGITAL_PDF.read_bytes()
    expected_sha = hashlib.sha256(pdf_bytes).hexdigest()
    split = len(pdf_bytes) // 2
    part1, part2 = pdf_bytes[:split], pdf_bytes[split:]

    opts = client.options("/api/v1/documents/tus", headers=headers)
    assert opts.status_code == 204
    assert opts.headers["tus-resumable"] == "1.0.0"

    create = client.post(
        "/api/v1/documents/tus",
        headers={
            **headers,
            "Tus-Resumable": "1.0.0",
            "Upload-Length": str(len(pdf_bytes)),
            "Upload-Metadata": f"filename {_b64('resumed_sample.pdf')}",
        },
    )
    assert create.status_code == 201
    loc = create.headers["location"]
    assert loc.startswith("/api/v1/documents/tus/")

    # Send first half with valid SHA-256 checksum
    p1 = client.patch(
        loc,
        content=part1,
        headers={
            **headers,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": "0",
            "Upload-Checksum": _checksum_header(part1),
        },
    )
    assert p1.status_code == 204
    assert int(p1.headers["upload-offset"]) == split

    # Simulate tab close/reopen -> HEAD returns exact persisted offset
    head = client.head(loc, headers=headers)
    assert head.status_code == 200
    assert int(head.headers["upload-offset"]) == split
    assert int(head.headers["upload-length"]) == len(pdf_bytes)

    # Wrong offset rejected with 409 and offset unchanged
    bad_off = client.patch(
        loc,
        content=part2,
        headers={
            **headers,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": "0",
        },
    )
    assert bad_off.status_code == 409
    assert int(client.head(loc, headers=headers).headers["upload-offset"]) == split

    # Bad checksum rejected with 460 and ZERO bytes appended
    bad_ck = client.patch(
        loc,
        content=part2,
        headers={
            **headers,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": str(split),
            "Upload-Checksum": _checksum_header(b"wrong bytes"),
        },
    )
    assert bad_ck.status_code == 460
    assert int(client.head(loc, headers=headers).headers["upload-offset"]) == split

    # Resume second half -> completes and creates document
    p2 = client.patch(
        loc,
        content=part2,
        headers={
            **headers,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": str(split),
            "Upload-Checksum": _checksum_header(part2),
        },
    )
    assert p2.status_code == 204
    doc_id = p2.headers.get("x-document-id")
    assert doc_id
    doc = repo.get_document(UUID(doc_id))
    assert doc is not None
    assert doc["sha256_hash"] == expected_sha
    assert doc["original_filename"] == "resumed_sample.pdf"
    # Session dir cleaned up
    assert client.head(loc, headers=headers).status_code == 404


def test_tus_cross_workstation_isolation_and_concurrent_sessions(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_TUS_UPLOAD", True)
    org_a = f"org_tus_a_{uuid4().hex[:6]}"
    org_b = f"org_tus_b_{uuid4().hex[:6]}"
    ws_a = f"ws_tus_a_{uuid4().hex[:10]}"
    ws_b = f"ws_tus_b_{uuid4().hex[:10]}"
    h_a = _auth_headers(ws_a, org_id=org_a)
    h_b = _auth_headers(ws_b, org_id=org_a)
    h_org_b = _auth_headers(ws_a, org_id=org_b)

    pdf_bytes = DIGITAL_PDF.read_bytes()
    c1 = client.post(
        "/api/v1/documents/tus",
        headers={**h_a, "Upload-Length": str(len(pdf_bytes)), "Upload-Metadata": f"filename {_b64('a.pdf')}"},
    )
    c2 = client.post(
        "/api/v1/documents/tus",
        headers={**h_b, "Upload-Length": str(len(pdf_bytes)), "Upload-Metadata": f"filename {_b64('b.pdf')}"},
    )
    loc1, loc2 = c1.headers["location"], c2.headers["location"]
    uid1, uid2 = loc1.rsplit("/", 1)[-1], loc2.rsplit("/", 1)[-1]

    # Cross-workstation and cross-org HEAD/PATCH/DELETE -> 404
    for bad_h in (h_b, h_org_b):
        assert client.head(loc1, headers=bad_h).status_code == 404
        assert client.patch(
            loc1,
            content=pdf_bytes[:10],
            headers={**bad_h, "Content-Type": "application/offset+octet-stream", "Upload-Offset": "0"},
        ).status_code == 404
        assert client.delete(loc1, headers=bad_h).status_code == 404

    # Deleting session 1 never touches session 2
    assert client.delete(loc1, headers=h_a).status_code == 204
    assert client.head(loc2, headers=h_b).status_code == 200
    assert storage_vault.get_tus_session(uid1) is None
    assert storage_vault.get_tus_session(uid2) is not None

    # Sweeper purges expired session 3 without touching active session 2
    c3 = client.post(
        "/api/v1/documents/tus",
        headers={**h_a, "Upload-Length": str(len(pdf_bytes)), "Upload-Metadata": f"filename {_b64('stale.pdf')}"},
    )
    uid3 = c3.headers["location"].rsplit("/", 1)[-1]
    dir3 = storage_vault._tus_dir(uid3)
    old_ts = time.time() - (3 * 3600)
    os.utime(dir3, (old_ts, old_ts))

    purged = storage_vault.cleanup_expired_sessions(max_age_hours=2)
    assert purged >= 1
    assert storage_vault.get_tus_session(uid3) is None
    assert storage_vault.get_tus_session(uid2) is not None

    # Cleanup remaining test session
    assert client.delete(loc2, headers=h_b).status_code == 204


def test_tus_rejects_oversize_and_non_pdf(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_TUS_UPLOAD", True)
    headers = _auth_headers(f"ws_tus_val_{uuid4().hex[:10]}")

    over = client.post(
        "/api/v1/documents/tus",
        headers={
            **headers,
            "Upload-Length": str(settings.MAX_FILE_SIZE_BYTES + 1),
            "Upload-Metadata": f"filename {_b64('huge.pdf')}",
        },
    )
    assert over.status_code == 413

    create = client.post(
        "/api/v1/documents/tus",
        headers={**headers, "Upload-Length": "16", "Upload-Metadata": f"filename {_b64('fake.pdf')}"},
    )
    assert create.status_code == 201
    loc = create.headers["location"]
    bad_magic = client.patch(
        loc,
        content=b"NOT_A_PDF_HEADER",
        headers={**headers, "Content-Type": "application/offset+octet-stream", "Upload-Offset": "0"},
    )
    assert bad_magic.status_code == 400
    assert client.head(loc, headers=headers).status_code == 404
