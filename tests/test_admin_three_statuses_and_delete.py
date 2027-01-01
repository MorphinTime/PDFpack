"""
Tests for the simplified 3-status Admin model (Waiting / Approved / Rejected) and full Admin control:
- Legacy 'disabled' row migration & safe read normalization
- Global status counts in GET /api/v1/admin/users
- Delete request record (confirmation required, session revocation, audit without PII)
- Delete user record (confirmation required, keep vs delete workspace files, session revocation, audit without PII)
- Safety guards: last-admin guard and self-delete / self-reject lockout guard
- Authorization: non-admin cannot delete requests or users
- Legacy /disable and /enable aliases map cleanly to rejected / approved
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.routes import admin as admin_routes
from pdfpack_api.routes import auth as auth_routes
from pdfpack_api.services import auth_service
from pdfpack_common.repository import DurableRepository


@pytest.fixture()
def isolated_admin_env(tmp_path, monkeypatch):
    test_db = tmp_path / "test_admin_3status.db"
    test_repo = DurableRepository(db_path=test_db)

    import pdfpack_api.repository as repo_mod

    monkeypatch.setattr(repo_mod, "repo", test_repo)
    monkeypatch.setattr(auth_routes, "repo", test_repo)
    monkeypatch.setattr(admin_routes, "repo", test_repo)
    monkeypatch.setattr(settings, "REQUIRE_AUTH", True)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")
    monkeypatch.setattr(settings, "REDIS_URL", "")
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://pdfpack.test")

    auth_routes._login_attempts_fallback.clear()
    auth_routes._register_attempts_fallback.clear()
    auth_service._user_revoked_after_fallback.clear()

    client = TestClient(app)
    yield client, test_repo, tmp_path


def _setup_admin(client: TestClient, email: str = "admin@pdfpack.test", pin: str = "123456"):
    res = client.post(
        "/api/v1/auth/setup",
        json={"name": "Main Admin", "email": email, "pin": pin, "rememberMe": True},
    )
    assert res.status_code == 201, res.text
    return res.json()["user"], res.cookies.get("pdfpack_session")


def _register_user(client: TestClient, name: str, email: str, pin: str = "246810"):
    res = client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "pin": pin, "rememberMe": True},
    )
    assert res.status_code == 201, res.text
    return res.json()["user"]


def test_legacy_disabled_migration_and_read_normalization(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    _, admin_cookie = _setup_admin(client)

    legacy_id = f"usr_legacy_{uuid4().hex[:8]}"
    now = datetime.now(timezone.utc).isoformat()
    with sqlite3.connect(str(test_repo.db_path)) as conn:
        conn.execute(
            """
            INSERT INTO users (
                id, name, email, role, status, workspace_id, pin_hash,
                failed_pin_attempts, locked_until, created_at, updated_at
            ) VALUES (?, ?, ?, 'user', 'disabled', NULL, NULL, 0, NULL, ?, ?)
            """,
            (legacy_id, "Legacy User", "legacy@pdfpack.test", now, now),
        )
        conn.commit()

    # Before re-init migration, reads and filters still treat 'disabled' as 'rejected'
    before = client.get("/api/v1/admin/users?status=rejected", cookies={"pdfpack_session": admin_cookie})
    assert before.status_code == 200
    body_before = before.json()
    assert any(u["id"] == legacy_id and u["status"] == "rejected" for u in body_before["data"])
    assert body_before["counts"]["rejected"] == 1

    # Re-running _init_db() migrates legacy 'disabled' rows to 'rejected' safely with no data loss
    test_repo._init_db()
    with sqlite3.connect(str(test_repo.db_path)) as conn:
        row = conn.execute("SELECT status, email FROM users WHERE id = ?", (legacy_id,)).fetchone()
    assert row is not None
    assert row[0] == "rejected"
    assert row[1] == "legacy@pdfpack.test"

    # Filtering by legacy ?status=disabled still works and returns the rejected row
    by_legacy = client.get("/api/v1/admin/users?status=disabled", cookies={"pdfpack_session": admin_cookie})
    assert by_legacy.status_code == 200
    assert any(u["id"] == legacy_id and u["status"] == "rejected" for u in by_legacy.json()["data"])

    # Admin can approve a migrated rejected user cleanly via /approve or legacy /enable
    enabled = client.post(f"/api/v1/admin/users/{legacy_id}/enable", cookies={"pdfpack_session": admin_cookie})
    assert enabled.status_code == 200
    assert enabled.json()["user"]["status"] == "approved"
    assert enabled.json()["user"]["workspaceId"] is not None


def test_delete_request_confirmation_audit_and_authz(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    _, admin_cookie = _setup_admin(client)
    req_user = _register_user(client, "Waiting Req", "waiting@pdfpack.test")

    # Approve another user to test non-admin authorization
    regular = _register_user(client, "Regular User", "regular@pdfpack.test")
    assert client.post(
        f"/api/v1/admin/users/{regular['id']}/approve",
        cookies={"pdfpack_session": admin_cookie},
    ).status_code == 200
    user_login = client.post("/api/v1/auth/login", json={"email": "regular@pdfpack.test", "pin": "246810"})
    assert user_login.status_code == 200
    user_cookie = user_login.cookies.get("pdfpack_session")

    # Non-admin cannot delete request or user
    assert client.delete(
        f"/api/v1/admin/requests/{req_user['id']}?confirm=true",
        cookies={"pdfpack_session": user_cookie},
    ).status_code == 403
    assert client.delete(
        f"/api/v1/admin/users/{regular['id']}?confirm=true&workspaceAction=keep",
        cookies={"pdfpack_session": user_cookie},
    ).status_code == 403

    # Confirmation required
    no_confirm = client.delete(
        f"/api/v1/admin/requests/{req_user['id']}",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert no_confirm.status_code == 400
    assert no_confirm.json()["error"]["code"] == "CONFIRMATION_REQUIRED"

    # Cannot delete approved user via /requests/{id}
    wrong_kind = client.delete(
        f"/api/v1/admin/requests/{regular['id']}?confirm=true",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert wrong_kind.status_code == 409
    assert wrong_kind.json()["error"]["code"] == "NOT_A_REQUEST"

    # Delete waiting request succeeds
    deleted = client.delete(
        f"/api/v1/admin/requests/{req_user['id']}?confirm=true",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True
    assert deleted.json()["kind"] == "request"
    assert test_repo.get_user_by_id(req_user["id"]) is None

    # Audit log contains admin.request.deleted with NO email/name/PII
    logs, _ = test_repo.list_audit_logs(action="admin.request.deleted")
    assert len(logs) == 1
    meta = logs[0]["metadata"]
    assert meta["previousStatus"] == "pending"
    assert "email" not in meta
    assert "name" not in meta


def test_delete_user_workspace_keep_vs_delete_and_session_revocation(isolated_admin_env):
    client, test_repo, tmp_path = isolated_admin_env
    _, admin_cookie = _setup_admin(client)

    # User A: delete with workspaceAction=keep
    user_a = _register_user(client, "Keep Files", "keep@pdfpack.test")
    app_a = client.post(
        f"/api/v1/admin/users/{user_a['id']}/approve",
        cookies={"pdfpack_session": admin_cookie},
    )
    ws_a = app_a.json()["user"]["workspaceId"]
    login_a = client.post("/api/v1/auth/login", json={"email": "keep@pdfpack.test", "pin": "246810"})
    cookie_a = login_a.cookies.get("pdfpack_session")

    pdf_a = tmp_path / "doc_a.pdf"
    pdf_a.write_bytes(b"%PDF-1.4\n%test\n")
    doc_a_id = uuid4()
    test_repo.create_document(
        doc_id=doc_a_id,
        filename="doc_a.pdf",
        storage_path=str(pdf_a),
        sha256="a" * 64,
        file_size=pdf_a.stat().st_size,
        organization_id="pdfpack_engineering_vault",
        uploaded_by=user_a["id"],
        workstation_id=ws_a,
    )

    # Confirmation required
    assert client.delete(
        f"/api/v1/admin/users/{user_a['id']}?workspaceAction=keep",
        cookies={"pdfpack_session": admin_cookie},
    ).status_code == 400

    res_keep = client.delete(
        f"/api/v1/admin/users/{user_a['id']}?confirm=true&workspaceAction=keep",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_keep.status_code == 200
    assert res_keep.json()["workspaceAction"] == "kept"
    assert res_keep.json()["deletedDocuments"] == 0
    assert res_keep.json()["documentCount"] == 1
    assert test_repo.get_user_by_id(user_a["id"]) is None
    assert test_repo.get_document(doc_a_id) is not None
    assert pdf_a.exists()
    # Session revoked immediately
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": cookie_a}).status_code == 401

    # User B: delete with workspaceAction=delete
    user_b = _register_user(client, "Delete Files", "del@pdfpack.test")
    app_b = client.post(
        f"/api/v1/admin/users/{user_b['id']}/approve",
        cookies={"pdfpack_session": admin_cookie},
    )
    ws_b = app_b.json()["user"]["workspaceId"]
    pdf_b = tmp_path / "doc_b.pdf"
    pdf_b.write_bytes(b"%PDF-1.4\n%test-b\n")
    doc_b_id = uuid4()
    test_repo.create_document(
        doc_id=doc_b_id,
        filename="doc_b.pdf",
        storage_path=str(pdf_b),
        sha256="b" * 64,
        file_size=pdf_b.stat().st_size,
        organization_id="pdfpack_engineering_vault",
        uploaded_by=user_b["id"],
        workstation_id=ws_b,
    )

    res_del = client.delete(
        f"/api/v1/admin/users/{user_b['id']}?confirm=true&workspaceAction=delete",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_del.status_code == 200
    assert res_del.json()["workspaceAction"] == "deleted"
    assert res_del.json()["deletedDocuments"] == 1
    assert test_repo.get_user_by_id(user_b["id"]) is None
    assert test_repo.get_document(doc_b_id) is None

    # Audit entries contain no email/name/PII
    logs, _ = test_repo.list_audit_logs(action="admin.user.deleted")
    assert len(logs) == 2
    for entry in logs:
        assert "email" not in entry["metadata"]
        assert "name" not in entry["metadata"]
        assert entry["metadata"]["workspaceAction"] in ("kept", "deleted")


def test_last_admin_and_self_lockout_guards(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    admin1, admin1_cookie = _setup_admin(client)

    # Cannot delete self
    self_del = client.delete(
        f"/api/v1/admin/users/{admin1['id']}?confirm=true&workspaceAction=keep",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert self_del.status_code == 409
    assert self_del.json()["error"]["code"] == "CANNOT_DELETE_SELF"

    # Cannot reject self
    self_rej = client.post(
        f"/api/v1/admin/users/{admin1['id']}/reject",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert self_rej.status_code == 409
    assert self_rej.json()["error"]["code"] == "CANNOT_REJECT_SELF"

    # Promote a second admin; now admin1 can delete admin2, then admin1 is blocked again as last admin
    admin2 = _register_user(client, "Second Admin", "admin2@pdfpack.test")
    assert client.post(
        f"/api/v1/admin/users/{admin2['id']}/approve",
        cookies={"pdfpack_session": admin1_cookie},
    ).status_code == 200
    assert client.patch(
        f"/api/v1/admin/users/{admin2['id']}/role",
        json={"role": "admin"},
        cookies={"pdfpack_session": admin1_cookie},
    ).status_code == 200

    # Delete second admin succeeds (2 admins exist)
    del2 = client.delete(
        f"/api/v1/admin/users/{admin2['id']}?confirm=true&workspaceAction=keep",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert del2.status_code == 200

    # Now only 1 admin remains; even a different actor ID cannot delete the last active admin
    from pdfpack_common.repositories.sqlite_auth import AuthDomainError

    with pytest.raises(AuthDomainError) as last_err:
        test_repo.delete_user_record(
            user_id=admin1["id"],
            actor_id="usr_external_admin",
            actor_role="admin",
            workspace_action="keep",
        )
    assert last_err.value.code == "LAST_ADMIN"

    with pytest.raises(AuthDomainError) as last_rej:
        test_repo.reject_user(
            user_id=admin1["id"],
            actor_id="usr_external_admin",
            actor_role="admin",
        )
    assert last_rej.value.code == "LAST_ADMIN"


def test_notify_endpoint_removed_and_register_idempotent(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    _setup_admin(client)

    idem_key = f"req_{uuid4().hex}"
    r1 = client.post(
        "/api/v1/auth/register",
        headers={"Idempotency-Key": idem_key},
        json={"name": "No Notify User", "email": "nonotify@pdfpack.test", "pin": "135790"},
    )
    assert r1.status_code == 201
    b1 = r1.json()
    assert b1["status"] == "pending"
    assert "notifyAvailable" not in b1
    assert "notifyUrl" not in b1
    assert "notifiedAt" not in b1["user"]

    # Duplicate submit with same Idempotency-Key replays cleanly without creating a second row
    r2 = client.post(
        "/api/v1/auth/register",
        headers={"Idempotency-Key": idem_key},
        json={"name": "No Notify User", "email": "nonotify@pdfpack.test", "pin": "135790"},
    )
    assert r2.status_code == 201
    assert r2.json()["user"]["id"] == b1["user"]["id"]
    assert test_repo.get_user_by_email("nonotify@pdfpack.test") is not None

    # Removed notify endpoint returns 404
    removed = client.post("/api/v1/auth/notify-admin", json={"ticket": "invalid_ticket_value"})
    assert removed.status_code == 404

    refreshed = test_repo.get_user_by_id(b1["user"]["id"])
    assert refreshed is not None
    assert "notifiedAt" not in refreshed


def test_delete_workspace_confirmation_guards_and_audit(isolated_admin_env):
    client, test_repo, tmp_path = isolated_admin_env
    admin, admin_cookie = _setup_admin(client)

    # Regular approved user with a workspace and one PDF
    member = _register_user(client, "Workspace Owner", "wsowner@pdfpack.test")
    app_res = client.post(
        f"/api/v1/admin/users/{member['id']}/approve",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert app_res.status_code == 200
    ws_id = app_res.json()["user"]["workspaceId"]
    member_login = client.post("/api/v1/auth/login", json={"email": "wsowner@pdfpack.test", "pin": "246810"})
    member_cookie = member_login.cookies.get("pdfpack_session")

    pdf_path = tmp_path / "ws_doc.pdf"
    pdf_path.write_bytes(b"%PDF-1.4\n%ws-test\n")
    doc_id = uuid4()
    test_repo.create_document(
        doc_id=doc_id,
        filename="ws_doc.pdf",
        storage_path=str(pdf_path),
        sha256="c" * 64,
        file_size=pdf_path.stat().st_size,
        organization_id="pdfpack_engineering_vault",
        uploaded_by=member["id"],
        workstation_id=ws_id,
    )

    # Non-admin cannot delete workspace
    assert client.delete(
        f"/api/v1/admin/workspaces/{ws_id}?confirm=true",
        cookies={"pdfpack_session": member_cookie},
    ).status_code == 403

    # Confirmation required
    no_confirm = client.delete(
        f"/api/v1/admin/workspaces/{ws_id}",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert no_confirm.status_code == 400
    assert no_confirm.json()["error"]["code"] == "CONFIRMATION_REQUIRED"

    # Cannot delete own / active admin workspace
    own_ws = client.delete(
        f"/api/v1/admin/workspaces/{admin['workspaceId']}?confirm=true",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert own_ws.status_code == 409
    assert own_ws.json()["error"]["code"] == "CANNOT_DELETE_OWN_WORKSPACE"

    # Unknown workspace returns 404
    missing = client.delete(
        "/api/v1/admin/workspaces/ws_does_not_exist?confirm=true",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert missing.status_code == 404

    # Delete regular user's workspace succeeds, deletes doc, detaches user.workspace_id, audits without PII
    deleted = client.delete(
        f"/api/v1/admin/workspaces/{ws_id}?confirm=true",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert deleted.status_code == 200
    body = deleted.json()
    assert body["deleted"] is True
    assert body["kind"] == "workspace"
    assert body["workspaceId"] == ws_id
    assert body["deletedDocuments"] == 1
    assert test_repo.get_document(doc_id) is None
    refreshed_member = test_repo.get_user_by_id(member["id"])
    assert refreshed_member is not None
    assert refreshed_member["workspaceId"] is None
    assert all(w["id"] != ws_id for w in test_repo.list_workspaces_summary())

    logs, _ = test_repo.list_audit_logs(action="admin.workspace.deleted")
    assert len(logs) == 1
    meta = logs[0]["metadata"]
    assert meta["documentCount"] == 1
    assert "email" not in meta
    assert "name" not in meta


def test_audit_logs_resolve_names_and_search_by_name(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    admin, admin_cookie = _setup_admin(client, email="boss@pdfpack.test")
    member = _register_user(client, "Priya Nair", "priya@pdfpack.test")
    approved = client.post(
        f"/api/v1/admin/users/{member['id']}/approve",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert approved.status_code == 200
    expected_ws_name = "Priya Nair's workspace"

    res = client.get(
        "/api/v1/admin/audit-logs?action=admin.user.approved&search=Priya",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res.status_code == 200
    rows = res.json()["data"]
    assert len(rows) == 1
    row = rows[0]
    assert row["actorName"] == "Main Admin"
    assert row["actorEmail"] == "boss@pdfpack.test"
    assert row["targetName"] == "Priya Nair"
    assert row["workspaceName"] == expected_ws_name

    # Searching by workspace name matches the same audit entry
    by_ws = client.get(
        f"/api/v1/admin/audit-logs?search={expected_ws_name}",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert by_ws.status_code == 200
    assert any(r["id"] == row["id"] for r in by_ws.json()["data"])


def test_audit_logs_workspaces_multi_action_filter_includes_admin_workspace_and_vault(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    admin, admin_cookie = _setup_admin(client, email="wsfilter@pdfpack.test")

    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="org_test",
        workstation_id="ws_1",
        action="vault.bulk_delete",
        resource_type="document",
        resource_id=None,
        metadata={"deleted_count": 2},
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="org_test",
        workstation_id="ws_2",
        action="admin.workspace.deleted",
        resource_type="workspace",
        resource_id="ws_2",
        metadata={"documentCount": 1},
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="org_test",
        workstation_id="ws_1",
        action="auth.login.pin.succeeded",
        resource_type="user",
        resource_id=admin["id"],
        metadata={},
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="org_test",
        workstation_id="ws_1",
        action="admin.user.approved",
        resource_type="user",
        resource_id="usr_other",
        metadata={},
    )

    ws_res = client.get(
        "/api/v1/admin/audit-logs?action=vault.,admin.workspace.",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert ws_res.status_code == 200
    ws_actions = {r["action"] for r in ws_res.json()["data"]}
    assert "vault.bulk_delete" in ws_actions
    assert "admin.workspace.deleted" in ws_actions
    assert "auth.login.pin.succeeded" not in ws_actions
    assert "admin.user.approved" not in ws_actions

    # Other chips stay accurately scoped
    users_res = client.get(
        "/api/v1/admin/audit-logs?action=admin.user",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert users_res.status_code == 200
    users_actions = {r["action"] for r in users_res.json()["data"]}
    assert "admin.user.approved" in users_actions
    assert "vault.bulk_delete" not in users_actions
    assert "admin.workspace.deleted" not in users_actions

    admin_res = client.get(
        "/api/v1/admin/audit-logs?action=admin.",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert admin_res.status_code == 200
    admin_actions = {r["action"] for r in admin_res.json()["data"]}
    assert "admin.workspace.deleted" in admin_actions
    assert "admin.user.approved" in admin_actions
    assert "vault.bulk_delete" not in admin_actions
    assert "auth.login.pin.succeeded" not in admin_actions

    # Comma-only or trailing-comma input stays safe
    trailing_res = client.get(
        "/api/v1/admin/audit-logs?action=%20vault.,%20",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert trailing_res.status_code == 200
    assert {r["action"] for r in trailing_res.json()["data"]} == {"vault.bulk_delete"}


def test_audit_logs_tokenized_search_facets_day_counts_and_document_target(isolated_admin_env):
    client, test_repo, tmp_path = isolated_admin_env
    admin, admin_cookie = _setup_admin(client, email="janak@pdfpack.test")
    # Also register a subject user so subject name/email search is verified
    subject = _register_user(client, "Priya Nair", "priya.nair@pdfpack.test")

    # Create a real document so document filename lookup works
    pdf_path = tmp_path / "HVAC_Plan_2027.pdf"
    pdf_path.write_bytes(b"%PDF-1.4\n%test\n")
    doc_id = uuid4()
    test_repo.create_document(
        doc_id=doc_id,
        filename="HVAC_Plan_2027.pdf",
        storage_path=str(pdf_path),
        sha256="c" * 64,
        file_size=pdf_path.stat().st_size,
        organization_id="pdfpack_engineering_vault",
        uploaded_by=admin["id"],
        workstation_id=admin["workspaceId"],
    )

    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=admin["workspaceId"],
        action="document.deleted",
        resource_type="document",
        resource_id=str(doc_id),
        metadata={"purged_file": True},
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=admin["workspaceId"],
        action="admin.user.approved",
        resource_type="user",
        resource_id=subject["id"],
        metadata={"previousStatus": "pending"},
    )
    test_repo.record_audit_log(
        actor_id="anonymous",
        role="anonymous",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="auth.login.pin.failed",
        resource_type="user",
        resource_id=None,
        metadata={"reason": "invalid_pin"},
    )
    test_repo.record_audit_log(
        actor_id=subject["id"],
        role="user",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="auth.register.pending",
        resource_type="user",
        resource_id=subject["id"],
        metadata={"email": "priya.nair@pdfpack.test"},
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=admin["workspaceId"],
        action="admin.settings.approval_toggle",
        resource_type="app_settings",
        resource_id="global",
        metadata={"requireApproval": True},
    )

    # 1. Tokenized multi-word search across plain-text action label & actor
    res_deleted_doc = client.get(
        "/api/v1/admin/audit-logs?search=deleted%20a%20document",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_deleted_doc.status_code == 200
    assert any(r["action"] == "document.deleted" for r in res_deleted_doc.json()["data"])

    res_actor_action = client.get(
        "/api/v1/admin/audit-logs?search=janak%20deleted",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_actor_action.status_code == 200
    assert any(r["action"] == "document.deleted" for r in res_actor_action.json()["data"])

    # Subject name and email search
    res_subject_name = client.get(
        "/api/v1/admin/audit-logs?search=Priya%20approved",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_subject_name.status_code == 200
    assert any(r["action"] == "admin.user.approved" for r in res_subject_name.json()["data"])

    res_subject_email = client.get(
        "/api/v1/admin/audit-logs?search=priya.nair@pdfpack.test",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_subject_email.status_code == 200
    assert any(r["action"] == "admin.user.approved" for r in res_subject_email.json()["data"])

    # Document filename resolved as targetName and searchable
    res_doc_name = client.get(
        "/api/v1/admin/audit-logs?search=HVAC_Plan_2027",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_doc_name.status_code == 200
    doc_rows = [r for r in res_doc_name.json()["data"] if r["action"] == "document.deleted"]
    assert len(doc_rows) == 1
    assert doc_rows[0]["targetName"] == "HVAC_Plan_2027.pdf"

    # 2. Backend facets reconcile EXACTLY with All, include Documents and failed/requested Sign-ins
    res_all = client.get(
        "/api/v1/admin/audit-logs?page=1&pageSize=2",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_all.status_code == 200
    payload = res_all.json()
    facets = payload["facets"]
    assert facets["all"] == (
        facets["auth"] + facets["users"] + facets["documents"] + facets["workspaces"] + facets["admin"]
    )
    assert facets["documents"] == 1
    assert facets["auth"] >= 2  # failed + requested sign-in (plus setup/register)
    assert facets["users"] >= 1
    assert facets["admin"] >= 1

    # Filtering by area=auth includes both failed and requested sign-ins
    res_auth = client.get(
        "/api/v1/admin/audit-logs?area=auth&pageSize=100",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert res_auth.status_code == 200
    auth_actions = {r["action"] for r in res_auth.json()["data"]}
    assert "auth.login.pin.failed" in auth_actions
    assert "auth.register.pending" in auth_actions
    # Facets stay full even when filtered by area
    assert res_auth.json()["facets"]["all"] == facets["all"]

    # 3. Day counts sum across all pages to totalItems
    day_counts = payload["dayCounts"]
    assert sum(day_counts.values()) == payload["pagination"]["totalItems"]


def test_audit_search_precision_excludes_hidden_metadata_and_ranks_phrases(isolated_admin_env):
    """Mirrors live QA rows: search must match ONLY visible fields with token-AND and phrase boosting."""
    client, test_repo, tmp_path = isolated_admin_env
    res = client.post(
        "/api/v1/auth/setup",
        json={"name": "Janak Rathod", "email": "janak.rathod2@icloud.com", "pin": "123456", "rememberMe": True},
    )
    assert res.status_code == 201, res.text
    admin = res.json()["user"]
    admin_cookie = res.cookies.get("pdfpack_session")

    # Insert the exact 6 live Users rows mirrored from production QA
    # 1 & 2: deleted waiting requests
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="admin.request.deleted",
        resource_type="request",
        resource_id="usr_2655033d7c324d8284d076021991c109",
        metadata={"previousStatus": "pending", "workspaceAction": "none", "documentCount": 0},
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="admin.request.deleted",
        resource_type="request",
        resource_id="usr_5b6029abc81944d2bbf52c62862e47dd",
        metadata={"previousStatus": "pending", "workspaceAction": "none", "documentCount": 0},
    )
    # 3: deleted rejected request
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="admin.request.deleted",
        resource_type="request",
        resource_id="usr_86422cce4dc345958293fd1f43a588a8",
        metadata={"previousStatus": "rejected", "workspaceAction": "none", "documentCount": 0},
    )
    # 4: legacy disabled -> displayed as rejected
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="admin.user.disabled",
        resource_type="user",
        resource_id="usr_86422cce4dc345958293fd1f43a588a8",
        metadata={"email": "rjanak.work@gmail.com", "previousStatus": "approved"},
    )
    # 5: legacy enabled -> displayed as approved (MUST NOT match "rejected" despite previousStatus!)
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id="ws_2d9638133ecc46618881656f24b94fe8",
        action="admin.user.enabled",
        resource_type="user",
        resource_id="usr_86422cce4dc345958293fd1f43a588a8",
        metadata={
            "email": "rjanak.work@gmail.com",
            "workspaceId": "ws_2d9638133ecc46618881656f24b94fe8",
            "previousStatus": "rejected",
            "clientIp": "198.51.100.77",
        },
    )
    # 6: rejected user
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=None,
        action="admin.user.rejected",
        resource_type="user",
        resource_id="usr_86422cce4dc345958293fd1f43a588a8",
        metadata={"email": "rjanak.work@gmail.com", "previousStatus": "pending"},
    )

    # Extra document rows for cases 4, 5, 6
    pdf_path = tmp_path / "pdfpack_spec.pdf"
    pdf_path.write_bytes(b"%PDF-1.4\n%test\n")
    doc_id = uuid4()
    test_repo.create_document(
        doc_id=doc_id,
        filename="pdfpack_spec.pdf",
        storage_path=str(pdf_path),
        sha256="d" * 64,
        file_size=pdf_path.stat().st_size,
        organization_id="pdfpack_engineering_vault",
        uploaded_by=admin["id"],
        workstation_id=admin["workspaceId"],
    )
    test_repo.record_audit_log(
        actor_id=admin["id"],
        role="admin",
        organization_id="pdfpack_engineering_vault",
        workstation_id=admin["workspaceId"],
        action="document.deleted",
        resource_type="document",
        resource_id=str(uuid4()),
        metadata={"purged_file": True},
    )
    test_repo.record_audit_log(
        actor_id="system",
        role="system",
        organization_id="pdfpack_engineering_vault",
        workstation_id=admin["workspaceId"],
        action="document.indexed",
        resource_type="document",
        resource_id=str(doc_id),
        metadata={"source_document_id": "src_hidden_token_999"},
    )

    def _search(q: str, area: str = ""):
        qs = f"search={q.replace(' ', '%20')}&pageSize=50"
        if area:
            qs += f"&area={area}"
        r = client.get(f"/api/v1/admin/audit-logs?{qs}", cookies={"pdfpack_session": admin_cookie})
        assert r.status_code == 200, r.text
        return r.json()

    # Case 1: "Rathod rejected" excludes pending-deleted rows and approved row; exact rejections rank first.
    c1 = _search("Rathod rejected", area="users")
    c1_actions = [r["action"] for r in c1["data"]]
    assert "admin.user.enabled" not in c1_actions
    assert c1_actions[:2] in (
        ["admin.user.rejected", "admin.user.disabled"],
        ["admin.user.disabled", "admin.user.rejected"],
    )
    assert c1["pagination"]["totalItems"] == 3  # 2 exact rejections first + 1 deleted rejected request

    # Case 2: "rejected Rjanak" returns EXACTLY 2 (excludes approved & all deleted requests)
    c2 = _search("rejected Rjanak")
    assert c2["pagination"]["totalItems"] == 2
    assert {r["action"] for r in c2["data"]} == {"admin.user.disabled", "admin.user.rejected"}

    # Case 3: "Rathod waiting" returns EXACTLY 2 (the 2 pending deleted requests)
    c3 = _search("Rathod waiting")
    assert c3["pagination"]["totalItems"] == 2
    assert all(r["action"] == "admin.request.deleted" for r in c3["data"])
    assert all(r["metadata"]["previousStatus"] == "pending" for r in c3["data"])

    # Case 4: "deleted a document" matches document.deleted
    c4 = _search("deleted a document")
    assert c4["pagination"]["totalItems"] >= 1
    assert any(r["action"] == "document.deleted" for r in c4["data"])

    # Case 5: "Janak deleted" matches Janak's deleted document & deleted requests
    c5 = _search("Janak deleted")
    c5_actions = {r["action"] for r in c5["data"]}
    assert "document.deleted" in c5_actions
    assert "admin.request.deleted" in c5_actions
    assert "admin.user.enabled" not in c5_actions

    # Case 6: "System indexed pdfpack", "indexed pdfpack", and document-subject "pdfpack"
    c6a = _search("System indexed pdfpack")
    assert c6a["pagination"]["totalItems"] == 1
    assert c6a["data"][0]["action"] == "document.indexed"
    assert c6a["data"][0]["targetName"] == "pdfpack_spec.pdf"

    c6b = _search("indexed pdfpack")
    assert c6b["pagination"]["totalItems"] == 1
    assert c6b["data"][0]["action"] == "document.indexed"

    c6c = _search("pdfpack")
    assert any(r["action"] == "document.indexed" and r["targetName"] == "pdfpack_spec.pdf" for r in c6c["data"])

    # Hidden metadata / previousStatus / internal keys alone MUST NEVER match
    assert _search("previousStatus")["pagination"]["totalItems"] == 0
    assert _search("previous_status")["pagination"]["totalItems"] == 0
    assert _search("workspaceAction")["pagination"]["totalItems"] == 0
    assert _search("src_hidden_token_999")["pagination"]["totalItems"] == 0
    assert _search("198.51.100.77")["pagination"]["totalItems"] == 0
    assert _search("pending")["pagination"]["totalItems"] == 0
    assert _search("usr_86422cce4dc345958293fd1f43a588a8")["pagination"]["totalItems"] == 0
    assert _search("ws_2d9638133ecc46618881656f24b94fe8")["pagination"]["totalItems"] == 0
    # Approved row whose previousStatus was "rejected" must NOT appear for "approved rejected"
    assert _search("approved rejected")["pagination"]["totalItems"] == 0


def test_admin_lock_and_unlock_user_flow_and_guards(isolated_admin_env):
    client, test_repo, _ = isolated_admin_env
    admin1, admin1_cookie = _setup_admin(client)

    # Waiting user cannot be locked (only approved users can)
    waiting = _register_user(client, "Waiting User", "waiting-lock@pdfpack.test")
    lock_waiting = client.post(
        f"/api/v1/admin/users/{waiting['id']}/lock",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert lock_waiting.status_code == 409
    assert lock_waiting.json()["error"]["code"] == "INVALID_TRANSITION"

    # Approve a regular user and sign them in
    member = _register_user(client, "Lock Target", "lock-target@pdfpack.test", pin="246810")
    assert client.post(
        f"/api/v1/admin/users/{member['id']}/approve",
        cookies={"pdfpack_session": admin1_cookie},
    ).status_code == 200
    member_login = client.post("/api/v1/auth/login", json={"email": "lock-target@pdfpack.test", "pin": "246810"})
    assert member_login.status_code == 200
    member_cookie = member_login.cookies.get("pdfpack_session")

    # Non-admin cannot lock
    assert client.post(
        f"/api/v1/admin/users/{admin1['id']}/lock",
        cookies={"pdfpack_session": member_cookie},
    ).status_code == 403

    # Admin cannot lock self
    self_lock = client.post(
        f"/api/v1/admin/users/{admin1['id']}/lock",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert self_lock.status_code == 409
    assert self_lock.json()["error"]["code"] == "CANNOT_LOCK_SELF"

    # Last active admin guard
    from pdfpack_common.repositories.sqlite_auth import AuthDomainError

    with pytest.raises(AuthDomainError) as last_lock_err:
        test_repo.lock_user_account(
            user_id=admin1["id"],
            actor_id="usr_external_admin",
            actor_role="admin",
        )
    assert last_lock_err.value.code == "LAST_ADMIN"

    # Lock regular user succeeds and keeps status 'approved' with adminLocked=True
    locked = client.post(
        f"/api/v1/admin/users/{member['id']}/lock",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert locked.status_code == 200
    assert locked.json()["idempotent"] is False
    assert locked.json()["user"]["status"] == "approved"
    assert locked.json()["user"]["adminLocked"] is True

    # Locking again is idempotent
    locked_again = client.post(
        f"/api/v1/admin/users/{member['id']}/lock",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert locked_again.status_code == 200
    assert locked_again.json()["idempotent"] is True
    assert locked_again.json()["user"]["adminLocked"] is True

    # Existing session is immediately invalidated
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": member_cookie}).status_code == 401

    # Login returns 403 ACCOUNT_LOCKED with a clear message after PIN check
    blocked_login = client.post("/api/v1/auth/login", json={"email": "lock-target@pdfpack.test", "pin": "246810"})
    assert blocked_login.status_code == 403
    assert blocked_login.json()["error"]["code"] == "ACCOUNT_LOCKED"
    assert "locked" in blocked_login.json()["error"]["message"].lower()

    # Wrong PIN still returns 401 (does not leak lock state before PIN check)
    wrong_pin_login = client.post("/api/v1/auth/login", json={"email": "lock-target@pdfpack.test", "pin": "999999"})
    assert wrong_pin_login.status_code == 401

    # Unlock clears adminLocked and allows login again
    unlocked = client.post(
        f"/api/v1/admin/users/{member['id']}/unlock",
        cookies={"pdfpack_session": admin1_cookie},
    )
    assert unlocked.status_code == 200
    assert unlocked.json()["unlocked"] is True
    assert unlocked.json()["user"]["adminLocked"] is False

    ok_login = client.post("/api/v1/auth/login", json={"email": "lock-target@pdfpack.test", "pin": "246810"})
    assert ok_login.status_code == 200

    # Audit log includes both locked and unlocked events
    lock_logs, _ = test_repo.list_audit_logs(action="admin.user.locked")
    unlock_logs, _ = test_repo.list_audit_logs(action="admin.user.unlocked")
    assert len(lock_logs) == 1
    assert len(unlock_logs) == 1






