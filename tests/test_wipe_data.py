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


def _wait_for_op_terminal(tc: TestClient, op_id: str, headers: dict, timeout_s: float = 5.0) -> dict:
    import time

    deadline = time.monotonic() + timeout_s
    last = {}
    while time.monotonic() < deadline:
        res = tc.get(f"/api/v1/vault/wipe/operations/{op_id}", headers=headers)
        assert res.status_code == 200
        last = res.json()
        if last["status"] in ("CANCELLED", "COMPLETED", "PARTIAL", "TIMED_OUT", "FAILED"):
            return last
        time.sleep(0.03)
    raise AssertionError(f"Operation {op_id} did not settle in {timeout_s}s; last={last}")


def test_wipe_operation_lifecycle_idempotency_and_correlation(tmp_path):
    org = f"org_wipe_op_{uuid4().hex[:8]}"
    ws = f"ws_op_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)
    token = headers["Authorization"].split(" ", 1)[1]
    corr_id = f"corr_{uuid4().hex[:10]}"
    idem_key = f"wipe_{uuid4().hex[:12]}"

    pdf_path = tmp_path / "op_doc.pdf"
    doc_id = _create_scoped_doc(ws, org, pdf_path, "op_doc.pdf", "OP_SECRET_TEXT")

    with TestClient(app) as tc:
        req_headers = {**headers, "Idempotency-Key": idem_key, "X-Correlation-ID": corr_id}
        start_res = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "WIPE"},
            headers=req_headers,
        )
        assert start_res.status_code == 202
        assert start_res.headers.get("X-Correlation-ID") == corr_id
        op = start_res.json()
        op_id = op["operation_id"]
        assert op["correlation_id"] == corr_id
        assert start_res.headers.get("X-Operation-ID") == op_id

        # Invalid phrase fails loudly with 422 CONFIRMATION_MISMATCH
        mismatch_res = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "DELETE"},
            headers=req_headers,
        )
        assert mismatch_res.status_code == 422
        assert mismatch_res.json()["error"]["code"] == "CONFIRMATION_MISMATCH"

        final_op = _wait_for_op_terminal(tc, op_id, headers)
        assert final_op["status"] == "COMPLETED"
        assert final_op["verified"] is True
        assert final_op["purged_documents"] == 1
        assert final_op["purged_files"] == 1
        assert final_op["remaining_documents"] == 0
        assert final_op["remaining_exports"] == 0
        assert not pdf_path.exists()
        assert repo.get_document(doc_id) is None

        # Session stays valid on async operation completion so frontend can verify stats before logout
        assert verify_session_token(token) is not None

        # Replaying same Idempotency-Key returns completed 200 replay without starting a duplicate
        replay_res = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "WIPE"},
            headers=req_headers,
        )
        assert replay_res.status_code == 200
        assert replay_res.headers.get("X-Idempotent-Replay") == "true"
        assert replay_res.json()["operation_id"] == op_id

        # Different workstation cannot inspect this operation (IDOR protection)
        other_headers = _ws_headers(f"ws_other_{uuid4().hex[:8]}", org=org)
        assert tc.get(f"/api/v1/vault/wipe/operations/{op_id}", headers=other_headers).status_code == 404


def test_wipe_operation_double_submit_returns_409(monkeypatch):
    import threading
    from pdfpack_api.services import wipe_service

    org = f"org_wipe_ds_{uuid4().hex[:8]}"
    ws = f"ws_ds_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)
    entered = threading.Event()
    release = threading.Event()

    def blocking_db_wipe(org_id=None, workstation_id=None, **kwargs):
        entered.set()
        release.wait(timeout=3.0)
        return {
            "doc_ids": [],
            "unreferenced_storage_paths": [],
            "export_file_paths": [],
            "purged_documents": 0,
            "purged_exports": 0,
            "remaining_documents": 0,
            "remaining_exports": 0,
            "remaining_scope_documents": 0,
            "remaining_scope_exports": 0,
            "cancelled": False,
            "timed_out": False,
        }

    wipe_service.operation_store.reset_for_tests()
    monkeypatch.setattr(repo, "wipe_scope_data", blocking_db_wipe)

    with TestClient(app) as tc:
        res1 = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "WIPE"},
            headers={**headers, "Idempotency-Key": f"ds1_{uuid4().hex[:8]}"},
        )
        assert res1.status_code == 202
        op_id = res1.json()["operation_id"]
        assert entered.wait(timeout=2.0)

        # Concurrent second submit with a different key is rejected 409 pointing to active operation
        res2 = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "WIPE"},
            headers={**headers, "Idempotency-Key": f"ds2_{uuid4().hex[:8]}"},
        )
        assert res2.status_code == 409
        assert res2.json()["error"]["code"] == "WIPE_IN_PROGRESS"
        assert res2.json()["error"]["details"]["operation_id"] == op_id

        # Active endpoint exposes the running operation
        active_res = tc.get("/api/v1/vault/wipe/operations/active", headers=headers)
        assert active_res.status_code == 200
        assert active_res.json()["operation"]["operation_id"] == op_id

        release.set()
        final_op = _wait_for_op_terminal(tc, op_id, headers)
        assert final_op["status"] == "COMPLETED"


def test_wipe_operation_cancel_preserves_data_and_session(tmp_path, monkeypatch):
    import threading
    from pdfpack_api.services import wipe_service

    org = f"org_wipe_can_{uuid4().hex[:8]}"
    ws = f"ws_can_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)
    token = headers["Authorization"].split(" ", 1)[1]
    pdf_path = tmp_path / "keep_me.pdf"
    doc_id = _create_scoped_doc(ws, org, pdf_path, "keep_me.pdf", "KEEP_ON_CANCEL")

    entered = threading.Event()
    real_wipe = repo.wipe_scope_data

    def cancellable_wipe(org_id=None, workstation_id=None, **kwargs):
        cancel_check = kwargs.get("cancel_check")
        entered.set()
        for _ in range(100):
            if cancel_check and cancel_check():
                return {
                    "doc_ids": [],
                    "unreferenced_storage_paths": [],
                    "export_file_paths": [],
                    "purged_documents": 0,
                    "purged_exports": 0,
                    "remaining_documents": 1,
                    "remaining_exports": 0,
                    "remaining_scope_documents": 1,
                    "remaining_scope_exports": 0,
                    "cancelled": True,
                    "timed_out": False,
                }
            import time as _t
            _t.sleep(0.02)
        return real_wipe(org_id, workstation_id, **kwargs)

    wipe_service.operation_store.reset_for_tests()
    monkeypatch.setattr(repo, "wipe_scope_data", cancellable_wipe)

    with TestClient(app) as tc:
        start_res = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "WIPE"},
            headers=headers,
        )
        assert start_res.status_code == 202
        op_id = start_res.json()["operation_id"]
        assert entered.wait(timeout=2.0)

        cancel_res = tc.post(f"/api/v1/vault/wipe/operations/{op_id}/cancel", headers=headers)
        assert cancel_res.status_code == 200
        assert cancel_res.json()["cancel_requested"] is True

        final_op = _wait_for_op_terminal(tc, op_id, headers)
        assert final_op["status"] == "CANCELLED"
        assert final_op["retryable"] is True
        assert final_op["remaining_documents"] == 1
        assert pdf_path.exists()
        assert repo.get_document(doc_id) is not None
        # Auth session preserved on cancel
        assert verify_session_token(token) is not None

        # Retry cleanly finishes after restoring real wipe
        monkeypatch.setattr(repo, "wipe_scope_data", real_wipe)
        retry_res = tc.post(f"/api/v1/vault/wipe/operations/{op_id}/retry", headers=headers)
        assert retry_res.status_code == 202
        retry_op = _wait_for_op_terminal(tc, retry_res.json()["operation_id"], headers)
        assert retry_op["status"] == "COMPLETED"
        assert retry_op["attempt"] == 2
        assert not pdf_path.exists()


def test_wipe_operation_partial_file_failure_and_retry(tmp_path, monkeypatch):
    from pdfpack_api.services import wipe_service

    org = f"org_wipe_pf_{uuid4().hex[:8]}"
    ws = f"ws_pf_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)
    token = headers["Authorization"].split(" ", 1)[1]
    pdf_path = tmp_path / "locked.pdf"
    _create_scoped_doc(ws, org, pdf_path, "locked.pdf", "LOCKED_PDF_DATA")

    orig_unlink = storage_vault.secure_unlink_detailed
    locked = {"active": True}

    def flaky_unlink(path: Path, *args, **kwargs):
        if locked["active"] and path == pdf_path:
            return (False, "PERMISSION_DENIED")
        return orig_unlink(path, *args, **kwargs)

    wipe_service.operation_store.reset_for_tests()
    monkeypatch.setattr(storage_vault, "secure_unlink_detailed", flaky_unlink)

    with TestClient(app) as tc:
        start_res = tc.post(
            "/api/v1/vault/wipe/operations",
            json={"confirm": True, "confirmation_phrase": "WIPE"},
            headers=headers,
        )
        assert start_res.status_code == 202
        op_id = start_res.json()["operation_id"]

        partial_op = _wait_for_op_terminal(tc, op_id, headers)
        assert partial_op["status"] == "PARTIAL"
        assert partial_op["partial"] is True
        assert partial_op["verified"] is False
        assert partial_op["retryable"] is True
        assert len(partial_op["failed_items"]) == 1
        assert partial_op["failed_items"][0]["reason"] == "PERMISSION_DENIED"
        assert pdf_path.exists()
        # Auth preserved on partial failure
        assert verify_session_token(token) is not None

        # Unlock file and retry — pending_file_paths are carried over and deleted cleanly!
        locked["active"] = False
        retry_res = tc.post(f"/api/v1/vault/wipe/operations/{op_id}/retry", headers=headers)
        assert retry_res.status_code == 202
        retry_op = _wait_for_op_terminal(tc, retry_res.json()["operation_id"], headers)
        assert retry_op["status"] == "COMPLETED"
        assert retry_op["verified"] is True
        assert retry_op["purged_files"] == 1
        assert not pdf_path.exists()


def test_wipe_operation_recovers_after_simulated_server_restart():
    from datetime import datetime, timedelta, timezone
    from pdfpack_api.services import wipe_service

    org = f"org_wipe_rst_{uuid4().hex[:8]}"
    ws = f"ws_rst_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)

    wipe_service.operation_store.reset_for_tests()
    stale_op_id = f"wipeop_stale_{uuid4().hex[:8]}"
    stale_rec = wipe_service._new_operation_record(
        operation_id=stale_op_id,
        correlation_id=f"corr_{uuid4().hex[:8]}",
        org_id=org,
        ws_id=ws,
        is_global_scope=False,
    )
    stale_ts = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
    stale_rec["status"] = "RUNNING"
    stale_rec["heartbeat_at"] = stale_ts
    stale_rec["updated_at"] = stale_ts
    wipe_service.operation_store.save(stale_rec)
    wipe_service.operation_store.claim_active(stale_rec["_scope_hash"], stale_op_id)

    with TestClient(app) as tc:
        poll_res = tc.get(f"/api/v1/vault/wipe/operations/{stale_op_id}", headers=headers)
        assert poll_res.status_code == 200
        body = poll_res.json()
        assert body["status"] == "FAILED"
        assert body["error_code"] == "WIPE_INTERRUPTED"
        assert body["retryable"] is True

        # Lock was released, so retry succeeds immediately
        retry_res = tc.post(f"/api/v1/vault/wipe/operations/{stale_op_id}/retry", headers=headers)
        assert retry_res.status_code == 202
        done = _wait_for_op_terminal(tc, retry_res.json()["operation_id"], headers)
        assert done["status"] == "COMPLETED"


def test_wipe_sqlite_cancel_check_preserves_records(tmp_path):
    org = f"org_wipe_sqlc_{uuid4().hex[:8]}"
    ws = f"ws_sqlc_{uuid4().hex[:8]}"
    doc_id = _create_scoped_doc(ws, org, tmp_path / "keep_sql.pdf", "keep_sql.pdf", "KEEP_SQL_CANCEL")
    res = repo.wipe_scope_data(org, ws, cancel_check=lambda: True)
    assert res["cancelled"] is True
    assert res["purged_documents"] == 0
    assert res["remaining_scope_documents"] == 1
    assert repo.get_document(doc_id) is not None
    # Cleanup
    repo.wipe_scope_data(org, ws)


def test_wipe_production_preserves_504_timeout_message(monkeypatch):
    import time
    from pdfpack_api.routes import vault as vault_route

    org = f"org_wipe_prod504_{uuid4().hex[:8]}"
    ws = f"ws_prod504_{uuid4().hex[:8]}"
    headers = _ws_headers(ws, org=org)

    def slow_db_wipe(org_id=None, workstation_id=None):
        time.sleep(0.4)
        return {}

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(vault_route, "WIPE_DB_TIMEOUT_S", 0.05)
    monkeypatch.setattr(repo, "wipe_scope_data", slow_db_wipe)

    res = client.post(
        "/api/v1/vault/wipe",
        json={"confirm": True, "confirmation_phrase": "WIPE"},
        headers=headers,
    )
    assert res.status_code == 504
    err = res.json()["error"]
    assert err["code"] == "WIPE_TIMEOUT"
    assert "timed out" in err["message"].lower()


def test_wipe_sqlite_skips_blocking_vacuum_on_shared_nonempty_db(tmp_path):
    org = f"org_wipe_novac_{uuid4().hex[:8]}"
    ws_a = f"ws_nv_a_{uuid4().hex[:8]}"
    ws_b = f"ws_nv_b_{uuid4().hex[:8]}"
    _create_scoped_doc(ws_a, org, tmp_path / "a.pdf", "a.pdf", "SECRET_A_NOVAC")
    _create_scoped_doc(ws_b, org, tmp_path / "b.pdf", "b.pdf", "KEEP_B_NOVAC")

    # Audit-only wipe with no documents in scope skips unnecessary VACUUM when DB is populated
    empty_ws = f"ws_nv_empty_{uuid4().hex[:8]}"
    repo.record_audit_log("u", "engineer", org, "test", "doc", None, empty_ws, {"k": "v"})
    res = repo.wipe_scope_data(org, empty_ws, allow_vacuum=True)
    assert res["purged_documents"] == 0
    assert res["purged_audit_logs"] == 1
    assert res["checkpoint_status"] in ("truncated", "passive_busy")

    # Verify ws_a wipe zeroes marker in raw DB + WAL even with allow_vacuum=False
    res_a = repo.wipe_scope_data(org, ws_a, allow_vacuum=False)
    assert res_a["purged_documents"] == 1
    assert res_a["vacuum_status"] == "disabled"
    assert b"SECRET_A_NOVAC" not in repo.db_path.read_bytes()
    assert b"KEEP_B_NOVAC" in repo.db_path.read_bytes()

    # Cleanup ws_b
    repo.wipe_scope_data(org, ws_b)
