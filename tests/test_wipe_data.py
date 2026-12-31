"""
Integration & Security Tests for Zero-Evidence Data Wipe (POST /api/v1/vault/wipe).
Verifies validation boundaries, auth revocation, cookie clearing, SQLite secure erasure,
file zero-fill + unlink, preview/chunk session cleanup, audit/idempotency scrubbing,
and strict workstation isolation.
"""

import json
import sqlite3
from pathlib import Path
from uuid import uuid4
import pytest
from starlette.testclient import TestClient

from pdfpack_api.main import app
from pdfpack_api.auth import create_session_token, verify_session_token
from pdfpack_api.config import settings
from pdfpack_api.storage import storage_vault
from pdfpack_common.repository import repo
from pdfpack_common.models import DocStatus, PageInventoryRecord, PageRoute, PageTextRegion, BoundingBox


client = TestClient(app)


def _ws_headers(ws_id: str, org: str = "org_wipe_test", role: str = "engineer") -> dict:
    token = create_session_token(
        sub="wipe_tester",
        role=role,
        org=org,
        workstation_id=ws_id,
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": ws_id,
    }


def _create_scoped_doc(
    ws_id: str,
    org: str,
    storage_path: Path,
    filename: str,
    secret_text: str,
):
    doc_id = uuid4()
    storage_path.write_bytes(b"%PDF-1.4\n" + secret_text.encode("utf-8"))
    repo.create_document(
        doc_id=doc_id,
        filename=filename,
        storage_path=str(storage_path),
        sha256=uuid4().hex + uuid4().hex,
        file_size=storage_path.stat().st_size,
        organization_id=org,
        uploaded_by="wipe_tester",
        workstation_id=ws_id,
    )
    page_id = repo.add_page(
        doc_id,
        PageInventoryRecord(
            page_number=1,
            width_points=612.0,
            height_points=792.0,
            rotation_degrees=0,
            route=PageRoute.NATIVE_DIGITAL,
            native_char_count=len(secret_text),
            is_large_format=False,
        ),
    )
    repo.add_regions(
        doc_id,
        [
            PageTextRegion(
                id=uuid4(),
                document_id=doc_id,
                page_id=page_id,
                source_type="NATIVE",
                raw_text=secret_text,
                normalized_text=secret_text.lower(),
                bbox=BoundingBox(x=10, y=10, width=100, height=12),
                confidence=1.0,
                reading_order=0,
            )
        ],
    )
    repo.record_hit_verification(
        document_id=doc_id,
        page_number=1,
        hit_text=secret_text,
        decision="ACCEPTED",
        reviewer="wipe_tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    return doc_id


def test_wipe_validation_and_auth(monkeypatch):
    # Unauthenticated request rejected when REQUIRE_AUTH is enabled
    monkeypatch.setattr(settings, "REQUIRE_AUTH", True)
    res_unauth = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "WIPE"},
    )
    assert res_unauth.status_code == 401

    headers = _ws_headers(f"ws_val_{uuid4().hex[:8]}")

    # confirm=False rejected with 400
    res_no_confirm = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": False, "confirmation_phrase": "WIPE"},
        headers=headers,
    )
    assert res_no_confirm.status_code == 400

    # Wrong phrase rejected with 422 CONFIRMATION_MISMATCH
    res_bad_phrase = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "DELETE"},
        headers=headers,
    )
    assert res_bad_phrase.status_code == 422
    assert res_bad_phrase.json()["error"]["code"] == "CONFIRMATION_MISMATCH"


def test_wipe_zero_evidence_and_isolation(tmp_path):
    org = f"org_wipe_{uuid4().hex[:8]}"
    ws_a = f"ws_a_{uuid4().hex[:8]}"
    ws_b = f"ws_b_{uuid4().hex[:8]}"
    secret_marker_a = f"SECRET_ALPHA_{uuid4().hex}"
    secret_marker_b = f"SECRET_BETA_{uuid4().hex}"

    headers_a = _ws_headers(ws_a, org=org)
    headers_b = _ws_headers(ws_b, org=org)
    token_a = headers_a["Authorization"].split(" ", 1)[1]

    # Create PDFs for both workstations
    pdf_a = tmp_path / "alpha.pdf"
    pdf_b = tmp_path / "beta.pdf"
    doc_a = _create_scoped_doc(ws_a, org, pdf_a, f"{secret_marker_a}.pdf", secret_marker_a)
    doc_b = _create_scoped_doc(ws_b, org, pdf_b, f"{secret_marker_b}.pdf", secret_marker_b)

    # Create exports for both workstations
    exp_a = uuid4()
    exp_b = uuid4()
    exp_file_a = tmp_path / "export_alpha.pdf"
    exp_file_b = tmp_path / "export_beta.pdf"
    exp_file_a.write_bytes(b"%PDF-1.4 export alpha " + secret_marker_a.encode("utf-8"))
    exp_file_b.write_bytes(b"%PDF-1.4 export beta")
    for exp_id, doc_id, fpath, ws in (
        (exp_a, doc_a, exp_file_a, ws_a),
        (exp_b, doc_b, exp_file_b, ws_b),
    ):
        repo.save_export(
            {
                "export_id": exp_id,
                "document_id": doc_id,
                "file_path": str(fpath),
                "status": "READY",
                "output_pages": 1,
                "source_sha256": "0" * 64,
                "output_sha256": "1" * 64,
                "integrity_verified": True,
                "download_url": f"/api/v1/exports/{exp_id}/download",
                "filename": fpath.name,
                "expires_at": "2099-01-01T00:00:00+00:00",
                "organization_id": org,
                "workstation_id": ws,
            }
        )

    # Seed audit logs & idempotency keys for both workstations
    repo.record_audit_log("u_a", "engineer", org, "doc.upload", "document", str(doc_a), ws_a, {"note": secret_marker_a})
    repo.record_audit_log("u_b", "engineer", org, "doc.upload", "document", str(doc_b), ws_b, {"note": secret_marker_b})
    repo.claim_idempotency_key(f"{org}:{ws_a}:POST:/api/v1/vault/empty:key123456", "a" * 64)
    repo.claim_idempotency_key(f"{org}:{ws_b}:POST:/api/v1/vault/empty:key654321", "b" * 64)

    # Create preview & chunk sessions for both workstations
    preview_a = settings.preview_dir / str(uuid4())
    preview_b = settings.preview_dir / str(uuid4())
    for pdir, ws in ((preview_a, ws_a), (preview_b, ws_b)):
        pdir.mkdir(parents=True, exist_ok=True)
        (pdir / "source.pdf").write_bytes(b"%PDF-1.4 preview")
        (pdir / ".session.json").write_text(json.dumps({"organization_id": org, "workstation_id": ws}))

    chunk_a = storage_vault.base_dir / "chunks" / f"up_a_{uuid4().hex[:6]}"
    chunk_b = storage_vault.base_dir / "chunks" / f"up_b_{uuid4().hex[:6]}"
    for cdir, ws in ((chunk_a, ws_a), (chunk_b, ws_b)):
        cdir.mkdir(parents=True, exist_ok=True)
        (cdir / "chunk_00000.part").write_bytes(b"%PDF-1.4 chunk")
        (cdir / ".session.json").write_text(json.dumps({"organization_id": org, "workstation_id": ws}))

    # Execute wipe for ws_a (case-insensitive phrase with whitespace)
    res = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "  wipe  "},
        headers=headers_a,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "DATA_WIPED"
    assert body["purged_documents"] == 1
    assert body["purged_exports"] == 1
    assert body["purged_preview_sessions"] == 1
    assert body["purged_chunk_sessions"] == 1
    assert body["purged_files"] >= 2

    # Active cookies cleared
    set_cookies = " ".join(res.headers.get_list("set-cookie"))
    assert "pdfpack_session=" in set_cookies
    assert "pdfpack_workstation_session=" in set_cookies

    # Active session JWT revoked
    assert verify_session_token(token_a) is None

    # ws_a files & session dirs deleted
    assert not pdf_a.exists()
    assert not exp_file_a.exists()
    assert not preview_a.exists()
    assert not chunk_a.exists()

    # ws_b files & session dirs completely untouched
    assert pdf_b.exists()
    assert exp_file_b.exists()
    assert preview_b.exists()
    assert chunk_b.exists()

    # Verify zero rows left for ws_a across every SQLite table, ws_b preserved
    conn = sqlite3.connect(str(repo.db_path))
    conn.row_factory = sqlite3.Row
    try:
        assert conn.execute("SELECT COUNT(*) FROM documents WHERE id = ?", (str(doc_a),)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM pages WHERE document_id = ?", (str(doc_a),)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM text_regions WHERE document_id = ?", (str(doc_a),)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM hit_verifications WHERE document_id = ?", (str(doc_a),)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM exports WHERE export_id = ?", (str(exp_a),)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE organization_id = ? AND workstation_id = ?", (org, ws_a)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM idempotency_keys WHERE scope_key LIKE ?", (f"{org}:{ws_a}:%",)).fetchone()[0] == 0

        # ws_b intact
        assert conn.execute("SELECT COUNT(*) FROM documents WHERE id = ?", (str(doc_b),)).fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM exports WHERE export_id = ?", (str(exp_b),)).fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE organization_id = ? AND workstation_id = ?", (org, ws_b)).fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM idempotency_keys WHERE scope_key LIKE ?", (f"{org}:{ws_b}:%",)).fetchone()[0] == 1
    finally:
        conn.close()

    # Verify secret_marker_a does not appear anywhere in raw SQLite DB bytes (VACUUM + secure_delete)
    raw_db_bytes = repo.db_path.read_bytes()
    assert secret_marker_a.encode("utf-8") not in raw_db_bytes

    # Calling wipe again on an empty workstation succeeds idempotently with zero counts
    res_retry = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "WIPE"},
        headers=_ws_headers(ws_a, org=org),
    )
    assert res_retry.status_code == 200
    assert res_retry.json()["purged_documents"] == 0

    # Cleanup ws_b test fixture cleanly
    client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "WIPE"},
        headers=headers_b,
    )


def test_wipe_profiles_stages_and_handles_hung_purge(monkeypatch):
    import time
    from pdfpack_api.routes import vault as vault_route
    from pdfpack_common.tasks import TaskQueue

    org = f"org_wipe_to_{uuid4().hex[:8]}"
    ws = f"ws_to_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)
    token = headers["Authorization"].split(" ", 1)[1]

    def slow_purge_tasks(doc_ids, redis_client=None, deadline_seconds=5.0):
        time.sleep(0.5)
        return 0

    monkeypatch.setattr(vault_route, "WIPE_PURGE_TASK_TIMEOUT_S", 0.05)
    monkeypatch.setattr(TaskQueue, "purge_document_tasks", staticmethod(slow_purge_tasks))

    res = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "WIPE"},
        headers=headers,
    )

    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "DATA_WIPED"
    assert body["partial"] is True
    assert "purge_redis_tasks" in body["timed_out_stages"]
    assert "wipe_scope_data" in body["stage_timings_ms"]
    assert "purge_gather" in body["stage_timings_ms"]
    assert "total" in body["stage_timings_ms"]
    # Request timed out the slow stage at ~50ms rather than waiting for the 500ms sleep
    assert body["stage_timings_ms"]["purge_redis_tasks"] < 250
    assert body["stage_timings_ms"]["total"] < 350
    # Session token was still revoked despite purge timeout
    assert verify_session_token(token) is None


def test_wipe_db_timeout_returns_504(monkeypatch):
    import time
    from pdfpack_api.routes import vault as vault_route

    org = f"org_wipe_dbto_{uuid4().hex[:8]}"
    ws = f"ws_dbto_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)

    def slow_db_wipe(org_id=None, workstation_id=None):
        time.sleep(0.5)
        return {
            "doc_ids": [],
            "unreferenced_storage_paths": [],
            "export_file_paths": [],
            "purged_documents": 0,
            "purged_exports": 0,
            "remaining_documents": 0,
            "remaining_exports": 0,
        }

    monkeypatch.setattr(vault_route, "WIPE_DB_TIMEOUT_S", 0.05)
    monkeypatch.setattr(repo, "wipe_scope_data", slow_db_wipe)

    res = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "WIPE"},
        headers=headers,
    )

    assert res.status_code == 504
    assert "timed out" in res.json()["error"]["message"].lower()


def test_purge_document_tasks_respects_deadline():
    import time
    from pdfpack_common.tasks import TaskQueue

    class FakeSlowRedis:
        def __init__(self):
            self.calls = 0

        def xrange(self, stream, min="-", max="+", count=500):
            self.calls += 1
            time.sleep(0.08)
            return [(f"{self.calls}-0", {"payload": '{"document_id": "other"}'})] * count

        def xdel(self, stream, *ids):
            return len(ids)

        def ping(self):
            return True

        def keys(self, pattern):
            return []

    fake = FakeSlowRedis()
    t0 = time.monotonic()
    removed = TaskQueue.purge_document_tasks(["doc-1"], redis_client=fake, deadline_seconds=0.1)
    elapsed = time.monotonic() - t0

    assert removed == 0
    assert elapsed < 0.4
    assert fake.calls <= 3
