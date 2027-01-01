"""
Comprehensive production auth & admin tests:
- First-run setup atomicity, concurrency, and permanent closure
- Strictly 2 roles ('admin', 'user') and server-side RBAC enforcement
- Registration validation, normalization, uniqueness, extra-field rejection
- Approval toggle ON/OFF modes + audit logging
- Atomic & idempotent approve/reject/disable/enable + concurrent approve race test
- Pending/rejected/disabled sign-in denial & immediate session revocation
- Argon2id PIN hashing & exponential backoff lockout
- WebAuthn passkey register/login/list/delete + single-use challenge replay check
- Hidden WhatsApp Notify Admin server-side redirect (number never exposed)
- Workspace isolation / IDOR / header-spoofing prevention
- Audit logs pagination/filtering/secret-scrubbing
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from pdfpack_api.auth import ROLE_PERMISSIONS, create_session_token
from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo as global_repo
from pdfpack_api.routes import auth as auth_routes
from pdfpack_api.routes import admin as admin_routes
from pdfpack_api.services import auth_service
from pdfpack_common.repository import DurableRepository


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    """Creates a clean isolated SQLite DB per test and patches global repo references."""
    test_db = tmp_path / "test_auth_store.db"
    test_repo = DurableRepository(db_path=test_db)

    import pdfpack_api.repository as repo_mod

    monkeypatch.setattr(repo_mod, "repo", test_repo)
    monkeypatch.setattr(auth_routes, "repo", test_repo)
    monkeypatch.setattr(admin_routes, "repo", test_repo)
    monkeypatch.setattr(settings, "REQUIRE_AUTH", True)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")
    monkeypatch.setattr(settings, "REDIS_URL", "")
    monkeypatch.setattr(settings, "ADMIN_WHATSAPP_NUMBER", "+15550199999")
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://pdfpack.test")

    auth_routes._login_attempts_fallback.clear()
    auth_routes._register_attempts_fallback.clear()
    auth_service._challenge_fallback.clear()
    auth_service._user_revoked_after_fallback.clear()

    client = TestClient(app)
    yield client, test_repo


def _setup_admin(client: TestClient, email: str = "admin@pdfpack.test", pin: str = "123456"):
    res = client.post(
        "/api/v1/auth/setup",
        json={"name": "First Admin", "email": email, "pin": pin, "rememberMe": True},
    )
    assert res.status_code == 201, res.text
    return res


def test_two_role_model_only():
    assert set(ROLE_PERMISSIONS.keys()) == {"admin", "user"}
    assert "admin" in ROLE_PERMISSIONS["admin"]
    assert "admin" not in ROLE_PERMISSIONS["user"]
    assert "cross_org" not in ROLE_PERMISSIONS["user"]


def test_first_setup_atomic_and_permanently_closed(isolated_env):
    client, test_repo = isolated_env

    boot = client.get("/api/v1/auth/bootstrap")
    assert boot.status_code == 200
    assert boot.json()["needsSetup"] is True

    # Race 5 simultaneous setup attempts: strictly 1 must win
    def _attempt(idx: int):
        c = TestClient(app)
        return c.post(
            "/api/v1/auth/setup",
            json={"name": f"Admin {idx}", "email": f"admin{idx}@pdfpack.test", "pin": "654321"},
        )

    with ThreadPoolExecutor(max_workers=5) as pool:
        responses = list(pool.map(_attempt, range(5)))

    statuses = [r.status_code for r in responses]
    assert statuses.count(201) == 1, f"Expected strictly 1 winner, got {statuses}"
    assert statuses.count(409) == 4, f"Expected 4 SETUP_CLOSED conflicts, got {statuses}"

    boot_after = client.get("/api/v1/auth/bootstrap")
    assert boot_after.json()["needsSetup"] is False

    # Setup stays permanently closed
    closed = client.post(
        "/api/v1/auth/setup",
        json={"name": "Late Admin", "email": "late@pdfpack.test", "pin": "999999"},
    )
    assert closed.status_code == 409
    assert closed.json()["error"]["code"] == "SETUP_CLOSED"

    # Exactly 1 admin row in DB
    rows, total = test_repo.list_users()
    assert total == 1
    assert rows[0]["role"] == "admin"
    assert rows[0]["workspaceId"] is not None


def test_registration_validation_and_role_escalation_blocked(isolated_env):
    client, _ = isolated_env
    _setup_admin(client)

    # Reject client-supplied role (extra='forbid')
    bad_role = client.post(
        "/api/v1/auth/register",
        json={"name": "Eve", "email": "eve@pdfpack.test", "pin": "123456", "role": "admin"},
    )
    assert bad_role.status_code == 422

    # Invalid email
    bad_email = client.post(
        "/api/v1/auth/register",
        json={"name": "Bad Email", "email": "not-an-email", "pin": "123456"},
    )
    assert bad_email.status_code == 422

    # Short PIN
    bad_pin = client.post(
        "/api/v1/auth/register",
        json={"name": "Short Pin", "email": "short@pdfpack.test", "pin": "123"},
    )
    assert bad_pin.status_code == 422

    # Normalization + duplicate detection
    ok = client.post(
        "/api/v1/auth/register",
        json={"name": "  Alice   Smith ", "email": "  ALICE@PDFPACK.TEST ", "pin": "246810"},
    )
    assert ok.status_code == 201
    body = ok.json()
    assert body["user"]["name"] == "Alice Smith"
    assert body["user"]["email"] == "alice@pdfpack.test"
    assert body["user"]["role"] == "user"
    assert body["status"] == "pending"
    assert "pin_hash" not in body["user"]

    dup = client.post(
        "/api/v1/auth/register",
        json={"name": "Alice Two", "email": "alice@pdfpack.test", "pin": "135790"},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "EMAIL_EXISTS"


def test_notify_admin_hidden_number_redirect(isolated_env):
    client, test_repo = isolated_env
    _setup_admin(client)

    reg = client.post(
        "/api/v1/auth/register",
        json={"name": "Bob Applicant", "email": "bob@pdfpack.test", "pin": "123456"},
    )
    assert reg.status_code == 201
    body = reg.json()
    assert body["notifyAvailable"] is True
    notify_url = body["notifyUrl"]
    assert notify_url and notify_url.startswith("/api/v1/auth/notify-admin?ticket=")
    # Phone number must never appear in registration JSON response
    assert "5550199999" not in reg.text

    # Follow disabled so we inspect the 302 Location header directly
    redir = client.get(notify_url, follow_redirects=False)
    assert redir.status_code == 302
    assert redir.headers.get("referrer-policy") == "no-referrer"
    location = redir.headers.get("location", "")
    assert location.startswith("https://wa.me/15550199999?text=")
    assert "bob%40pdfpack.test" in location
    assert "Bob" in location

    # Tampered ticket rejected
    bad = client.get("/api/v1/auth/notify-admin?ticket=tampered.signature", follow_redirects=False)
    assert bad.status_code == 400

    # Audit log recorded without phone number or ticket
    logs, _ = test_repo.list_audit_logs(action="auth.notify_admin")
    assert len(logs) == 1
    assert "5550199999" not in str(logs[0])


def test_approval_toggle_both_modes_and_rbac(isolated_env):
    client, test_repo = isolated_env
    admin_res = _setup_admin(client)
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    # Default is ON (requireApproval=True)
    s_get = client.get("/api/v1/admin/settings", cookies={"pdfpack_session": admin_cookie})
    assert s_get.status_code == 200
    assert s_get.json()["requireApproval"] is True

    # Toggle OFF
    s_off = client.patch(
        "/api/v1/admin/settings",
        json={"requireApproval": False},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert s_off.status_code == 200
    assert s_off.json()["requireApproval"] is False

    # Register user while OFF -> auto-approved with workspace
    user_client = TestClient(app)
    reg_auto = user_client.post(
        "/api/v1/auth/register",
        json={"name": "Auto User", "email": "auto@pdfpack.test", "pin": "112233"},
    )
    assert reg_auto.status_code == 201
    assert reg_auto.json()["autoApproved"] is True
    assert reg_auto.json()["status"] == "approved"
    assert reg_auto.json()["user"]["workspaceId"] is not None

    # Regular user cannot access any admin endpoints (403)
    user_cookie = reg_auto.cookies.get("pdfpack_session")
    assert user_client.get("/api/v1/admin/users", cookies={"pdfpack_session": user_cookie}).status_code == 403
    assert user_client.patch(
        "/api/v1/admin/settings",
        json={"requireApproval": True},
        cookies={"pdfpack_session": user_cookie},
    ).status_code == 403
    assert user_client.get("/api/v1/admin/audit-logs", cookies={"pdfpack_session": user_cookie}).status_code == 403

    # Audit log captures toggle change
    toggle_logs, _ = test_repo.list_audit_logs(action="admin.settings.approval_toggle")
    assert len(toggle_logs) == 1
    assert toggle_logs[0]["metadata"]["requireApproval"] is False


def test_atomic_idempotent_approve_and_state_transitions(isolated_env):
    client, test_repo = isolated_env
    admin_res = _setup_admin(client)
    admin_id = admin_res.json()["user"]["id"]
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    reg = client.post(
        "/api/v1/auth/register",
        json={"name": "Pending User", "email": "pending@pdfpack.test", "pin": "445566"},
    )
    uid = reg.json()["user"]["id"]

    # Pending user cannot sign in
    denied = client.post("/api/v1/auth/login", json={"email": "pending@pdfpack.test", "pin": "445566"})
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "ACCOUNT_PENDING"

    # Concurrent double/triple approve must yield strictly 1 workspace
    def _approve(_):
        c = TestClient(app)
        return c.post(
            f"/api/v1/admin/users/{uid}/approve",
            cookies={"pdfpack_session": admin_cookie},
        )

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(_approve, range(5)))

    assert all(r.status_code == 200 for r in results)
    ws_ids = {r.json()["user"]["workspaceId"] for r in results}
    assert len(ws_ids) == 1 and None not in ws_ids
    assert [r.json()["idempotent"] for r in results].count(False) == 1

    # Self-reject & last-admin reject blocked (legacy /disable alias maps to /reject)
    self_dis = client.post(f"/api/v1/admin/users/{admin_id}/disable", cookies={"pdfpack_session": admin_cookie})
    assert self_dis.status_code == 409

    # Rejecting an approved user revokes existing session immediately (3-status model: Waiting/Approved/Rejected)
    login_ok = client.post("/api/v1/auth/login", json={"email": "pending@pdfpack.test", "pin": "445566"})
    assert login_ok.status_code == 200
    user_cookie = login_ok.cookies.get("pdfpack_session")

    rej = client.post(f"/api/v1/admin/users/{uid}/reject", cookies={"pdfpack_session": admin_cookie})
    assert rej.status_code == 200
    assert rej.json()["user"]["status"] == "rejected"

    # Legacy /disable alias also yields 'rejected' idempotently
    dis = client.post(f"/api/v1/admin/users/{uid}/disable", cookies={"pdfpack_session": admin_cookie})
    assert dis.status_code == 200
    assert dis.json()["user"]["status"] == "rejected"
    assert dis.json()["idempotent"] is True

    # Rejected user's existing cookie is rejected on protected endpoint & login
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": user_cookie}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": "pending@pdfpack.test", "pin": "445566"}).status_code == 403


def test_pin_argon2_hash_and_lockout(isolated_env):
    client, test_repo = isolated_env
    _setup_admin(client, email="lock@pdfpack.test", pin="987654")

    stored = test_repo.get_user_by_email("lock@pdfpack.test", include_pin_hash=True)
    assert stored is not None
    assert stored["pin_hash"].startswith("$argon2id$")

    # 5 failed PIN attempts trigger lockout (429 with Retry-After)
    last_res = None
    for _ in range(5):
        last_res = client.post("/api/v1/auth/login", json={"email": "lock@pdfpack.test", "pin": "000000"})
    assert last_res is not None
    assert last_res.status_code == 429
    assert int(last_res.headers.get("Retry-After", "0")) >= 60

    # Even the correct PIN is denied while locked
    locked_ok = client.post("/api/v1/auth/login", json={"email": "lock@pdfpack.test", "pin": "987654"})
    assert locked_ok.status_code == 429


def test_passkey_register_login_and_replay_protection(isolated_env):
    client, test_repo = isolated_env
    admin_res = _setup_admin(client)
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    opt = client.post("/api/v1/auth/passkey/register/options", cookies={"pdfpack_session": admin_cookie})
    assert opt.status_code == 200
    ch_id = opt.json()["challengeId"]

    with patch("pdfpack_api.routes.auth.verify_registration_payload") as mock_reg:
        mock_reg.return_value = {
            "credential_id": "cred_abc123",
            "public_key_b64": "cHViX2tleQ",
            "sign_count": 1,
            "transports": ["internal"],
        }
        ver = client.post(
            "/api/v1/auth/passkey/register/verify",
            json={"challengeId": ch_id, "label": "MacBook Touch ID", "credential": {"id": "cred_abc123"}},
            cookies={"pdfpack_session": admin_cookie},
        )
        assert ver.status_code == 201
        assert ver.json()["passkey"]["label"] == "MacBook Touch ID"

        # Replaying the same challengeId fails
        replay = client.post(
            "/api/v1/auth/passkey/register/verify",
            json={"challengeId": ch_id, "label": "Replay", "credential": {"id": "cred_abc123"}},
            cookies={"pdfpack_session": admin_cookie},
        )
        assert replay.status_code == 400

    # Login with passkey
    lopt = client.post("/api/v1/auth/passkey/login/options", json={"email": "admin@pdfpack.test"})
    assert lopt.status_code == 200
    lch_id = lopt.json()["challengeId"]

    with patch("pdfpack_api.routes.auth.verify_authentication_payload", return_value=2):
        lver = client.post(
            "/api/v1/auth/passkey/login/verify",
            json={"challengeId": lch_id, "credential": {"id": "cred_abc123"}},
        )
        assert lver.status_code == 200
        assert lver.json()["success"] is True

    # Delete passkey
    del_res = client.delete("/api/v1/auth/passkey/cred_abc123", cookies={"pdfpack_session": admin_cookie})
    assert del_res.status_code == 200
    assert test_repo.get_webauthn_credential("cred_abc123") is None


def test_workspace_isolation_and_header_spoof_blocked(isolated_env, monkeypatch):
    client, test_repo = isolated_env
    admin_res = _setup_admin(client)
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    # Turn off approval so both users get isolated workspaces immediately
    client.patch("/api/v1/admin/settings", json={"requireApproval": False}, cookies={"pdfpack_session": admin_cookie})

    ra = client.post("/api/v1/auth/register", json={"name": "User A", "email": "a@pdfpack.test", "pin": "111111"})
    rb = client.post("/api/v1/auth/register", json={"name": "User B", "email": "b@pdfpack.test", "pin": "222222"})
    ws_a = ra.json()["user"]["workspaceId"]
    ws_b = rb.json()["user"]["workspaceId"]
    assert ws_a != ws_b

    tok_a = create_session_token(sub=ra.json()["user"]["id"], role="user", email="a@pdfpack.test", workstation_id=ws_a)
    tok_b = create_session_token(sub=rb.json()["user"]["id"], role="user", email="b@pdfpack.test", workstation_id=ws_b)

    # Even if User A sends X-Workstation-Session: <ws_b>, JWT ws_id wins and blocks IDOR
    from pdfpack_api.routes import documents as doc_routes

    doc_b_id = uuid4()
    test_repo.create_document(
        doc_id=doc_b_id,
        filename="secret_b.pdf",
        storage_path="/tmp/secret_b.pdf",
        sha256="a" * 64,
        file_size=100,
        organization_id="pdfpack_engineering_vault",
        uploaded_by=rb.json()["user"]["id"],
        workstation_id=ws_b,
    )
    monkeypatch.setattr(doc_routes, "repo", test_repo)

    spoof_res = client.get(
        f"/api/v1/documents/{doc_b_id}",
        cookies={"pdfpack_session": tok_a},
        headers={"X-Workstation-Session": ws_b},
    )
    assert spoof_res.status_code == 404

    # Owner B can read their own document
    owner_res = client.get(f"/api/v1/documents/{doc_b_id}", cookies={"pdfpack_session": tok_b})
    assert owner_res.status_code == 200


def test_orphan_legacy_jwt_fails_closed_when_no_users_exist(isolated_env):
    """Regression: a valid pre-migration JWT for a nonexistent user must never unlock workspace/APIs."""
    client, _ = isolated_env
    orphan_token = create_session_token(
        sub="pdfpack_operator",
        role="user",
        email="operator@pdfpack.internal",
        org="pdfpack_engineering_vault",
        workstation_id="ws_legacy_vault40",
    )
    headers = {"Authorization": f"Bearer {orphan_token}"}

    # 1. /auth/status must fail closed and report needsSetup=True
    st = client.get("/api/v1/auth/status", headers=headers)
    assert st.status_code == 200
    body = st.json()
    assert body["authenticated"] is False
    assert body["needsSetup"] is True

    # 2. Workspace/data APIs must deny access with 401 (no Vault leak)
    docs = client.get("/api/v1/documents", headers=headers)
    assert docs.status_code == 401

    # 3. Account endpoint must deny with 401 (never coexist with an accessible workspace)
    acc = client.get("/api/v1/auth/account", headers=headers)
    assert acc.status_code == 401

    # 4. Admin API must deny with 401
    adm = client.get("/api/v1/admin/users", headers=headers)
    assert adm.status_code == 401


def test_legacy_shared_password_login_blocked_during_setup(isolated_env):
    """Regression: legacy password login must not mint orphan pdfpack_operator sessions before setup."""
    client, _ = isolated_env
    res = client.post(
        "/api/v1/auth/login",
        json={"password": settings.APP_ACCESS_PASSWORD},
    )
    assert res.status_code == 409
    assert "pdfpack_session" not in res.cookies


def test_setup_login_workspace_logout_revocation_flow(isolated_env):
    """End-to-end: unauthenticated denied -> setup -> workspace ok -> logout revokes -> login works."""
    client, _ = isolated_env

    # Unauthenticated API denied
    assert client.get("/api/v1/documents").status_code == 401
    assert client.get("/api/v1/admin/users").status_code == 401

    # Setup first admin
    setup = _setup_admin(client, email="owner@pdfpack.test", pin="246810")
    admin_cookie = setup.cookies.get("pdfpack_session")
    assert admin_cookie

    # Authenticated status, workspace, and admin access succeed
    st = client.get("/api/v1/auth/status")
    assert st.status_code == 200
    assert st.json()["authenticated"] is True
    assert st.json()["role"] == "admin"
    assert st.json()["needsSetup"] is False
    assert client.get("/api/v1/admin/users").status_code == 200

    # Logout revokes access even if old token is replayed
    lo = client.post("/api/v1/auth/logout")
    assert lo.status_code == 200
    replay_headers = {"Authorization": f"Bearer {admin_cookie}"}
    assert client.get("/api/v1/auth/status", headers=replay_headers).json()["authenticated"] is False
    assert client.get("/api/v1/documents", headers=replay_headers).status_code == 401
    assert client.get("/api/v1/admin/users", headers=replay_headers).status_code == 401

    # Re-login with PIN restores access
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "owner@pdfpack.test", "pin": "246810", "rememberMe": True},
    )
    assert login.status_code == 200
    assert client.get("/api/v1/auth/status").json()["authenticated"] is True
    assert client.get("/api/v1/admin/users").status_code == 200


def test_whatsapp_notify_db_settings_env_fallback_masking_and_test_notify(isolated_env):
    client, test_repo = isolated_env
    admin_res = _setup_admin(client)
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    # 1. Initially DB key is absent -> env fallback active, masked only
    s0 = client.get("/api/v1/admin/settings", cookies={"pdfpack_session": admin_cookie})
    assert s0.status_code == 200
    body0 = s0.json()
    assert body0["whatsappNotifyConfigured"] is True
    assert body0["whatsappNotifySource"] == "env"
    assert body0["whatsappNotifyMasked"] and body0["whatsappNotifyMasked"].endswith("9999")
    assert "5550199999" not in s0.text

    # Public bootstrap only returns boolean, never masked or full number
    boot = client.get("/api/v1/auth/bootstrap")
    assert boot.status_code == 200
    assert boot.json()["notifyAvailable"] is True
    assert "9999" not in boot.text
    assert "whatsappNotifyMasked" not in boot.text

    # 2. Invalid format rejected with 422
    bad = client.patch(
        "/api/v1/admin/settings",
        json={"adminWhatsappNumber": "555-123"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert bad.status_code == 422

    # 3. Save DB override number -> source becomes 'db', full number never echoed
    saved = client.patch(
        "/api/v1/admin/settings",
        json={"adminWhatsappNumber": "+44 7700 900123"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert saved.status_code == 200
    b_saved = saved.json()
    assert b_saved["whatsappNotifyConfigured"] is True
    assert b_saved["whatsappNotifySource"] == "db"
    assert b_saved["whatsappNotifyMasked"] and b_saved["whatsappNotifyMasked"].endswith("0123")
    assert "7700900123" not in saved.text

    # Non-admin denied on settings and test-notify
    client.patch("/api/v1/admin/settings", json={"requireApproval": False}, cookies={"pdfpack_session": admin_cookie})
    user_reg = TestClient(app).post(
        "/api/v1/auth/register",
        json={"name": "Regular User", "email": "reg@pdfpack.test", "pin": "112233"},
    )
    user_cookie = user_reg.cookies.get("pdfpack_session")
    assert client.get("/api/v1/admin/settings", cookies={"pdfpack_session": user_cookie}).status_code == 403
    assert client.post("/api/v1/admin/settings/test-notify", cookies={"pdfpack_session": user_cookie}).status_code == 403

    # 4. Test notify returns short-lived redirect URL -> 302 to DB override number
    tn = client.post("/api/v1/admin/settings/test-notify", cookies={"pdfpack_session": admin_cookie})
    assert tn.status_code == 200
    redir_url = tn.json()["redirectUrl"]
    assert "7700900123" not in tn.text
    redir = client.get(redir_url, cookies={"pdfpack_session": admin_cookie}, follow_redirects=False)
    assert redir.status_code == 302
    assert redir.headers.get("referrer-policy") == "no-referrer"
    assert redir.headers.get("location", "").startswith("https://wa.me/447700900123?text=")

    # Tampered test ticket rejected
    bad_tn = client.get(
        "/api/v1/admin/settings/test-notify/redirect?ticket=tampered.signature",
        cookies={"pdfpack_session": admin_cookie},
        follow_redirects=False,
    )
    assert bad_tn.status_code == 400

    # 5. Clear / disable explicitly -> source 'disabled', does NOT fall back to env
    clr = client.patch(
        "/api/v1/admin/settings",
        json={"clearWhatsappNotifyNumber": True},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert clr.status_code == 200
    b_clr = clr.json()
    assert b_clr["whatsappNotifyConfigured"] is False
    assert b_clr["whatsappNotifySource"] == "disabled"
    assert b_clr["whatsappNotifyMasked"] is None

    assert client.get("/api/v1/auth/bootstrap").json()["notifyAvailable"] is False
    assert client.post("/api/v1/admin/settings/test-notify", cookies={"pdfpack_session": admin_cookie}).status_code == 503

    # 6. Audit logs record updates/test/clear without phone digits
    logs_upd, _ = test_repo.list_audit_logs(action="admin.settings.whatsapp_updated")
    logs_clr, _ = test_repo.list_audit_logs(action="admin.settings.whatsapp_cleared")
    logs_tst, _ = test_repo.list_audit_logs(action="admin.settings.whatsapp_test_notify")
    assert len(logs_upd) == 1
    assert len(logs_clr) == 1
    assert len(logs_tst) == 1
    assert "7700900123" not in str(logs_upd[0])
    assert "5550199999" not in str(logs_clr[0])


def test_admin_role_management_and_last_admin_guard(isolated_env):
    client, test_repo = isolated_env
    admin_res = _setup_admin(client)
    admin_id = admin_res.json()["user"]["id"]
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    # Register pending user -> cannot promote until approved
    pending_reg = client.post(
        "/api/v1/auth/register",
        json={"name": "Pending Person", "email": "pend@pdfpack.test", "pin": "112233"},
    )
    pending_id = pending_reg.json()["user"]["id"]
    bad_promo = client.patch(
        f"/api/v1/admin/users/{pending_id}/role",
        json={"role": "admin"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert bad_promo.status_code == 409

    # Self-demotion blocked
    self_demote = client.patch(
        f"/api/v1/admin/users/{admin_id}/role",
        json={"role": "user"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert self_demote.status_code == 409
    assert self_demote.json()["error"]["code"] == "CANNOT_DEMOTE_SELF"

    # Approve and promote to admin
    client.post(f"/api/v1/admin/users/{pending_id}/approve", cookies={"pdfpack_session": admin_cookie})
    promo = client.patch(
        f"/api/v1/admin/users/{pending_id}/role",
        json={"role": "admin"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert promo.status_code == 200
    assert promo.json()["user"]["role"] == "admin"
    assert promo.json()["idempotent"] is False

    # Idempotent replay
    promo_again = client.patch(
        f"/api/v1/admin/users/{pending_id}/role",
        json={"role": "admin"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert promo_again.status_code == 200
    assert promo_again.json()["idempotent"] is True

    # New admin signs in, then gets demoted -> old session revoked immediately
    second_login = TestClient(app).post(
        "/api/v1/auth/login",
        json={"email": "pend@pdfpack.test", "pin": "112233"},
    )
    second_cookie = second_login.cookies.get("pdfpack_session")
    assert client.get("/api/v1/admin/users", cookies={"pdfpack_session": second_cookie}).status_code == 200

    demote = client.patch(
        f"/api/v1/admin/users/{pending_id}/role",
        json={"role": "user"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert demote.status_code == 200
    assert demote.json()["user"]["role"] == "user"
    assert client.get("/api/v1/admin/users", cookies={"pdfpack_session": second_cookie}).status_code == 401

    role_logs, _ = test_repo.list_audit_logs(action="admin.user.role_changed")
    assert len(role_logs) == 2


def test_account_logout_all_revokes_all_sessions(isolated_env):
    client, test_repo = isolated_env
    _setup_admin(client, email="multi@pdfpack.test", pin="246810")

    c1 = TestClient(app)
    c2 = TestClient(app)
    tok1 = c1.post("/api/v1/auth/login", json={"email": "multi@pdfpack.test", "pin": "246810"}).cookies.get("pdfpack_session")
    tok2 = c2.post("/api/v1/auth/login", json={"email": "multi@pdfpack.test", "pin": "246810"}).cookies.get("pdfpack_session")
    assert tok1 and tok2

    res = c1.post("/api/v1/auth/account/logout-all", cookies={"pdfpack_session": tok1})
    assert res.status_code == 200
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": tok1}).status_code == 401
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": tok2}).status_code == 401

    logs, _ = test_repo.list_audit_logs(action="auth.sessions.revoked_all")
    assert len(logs) == 1
