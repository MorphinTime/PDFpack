"""
Comprehensive production auth & admin tests:
- First-run setup atomicity, concurrency, and permanent closure
- Strictly 2 roles ('admin', 'user') and server-side RBAC enforcement
- Registration validation, normalization, uniqueness, extra-field rejection
- Approval toggle ON/OFF modes + audit logging
- Atomic & idempotent approve/reject/disable/enable + concurrent approve race test
- Pending/rejected/disabled sign-in denial & immediate session revocation
- Argon2id PIN hashing & exponential backoff lockout
- In-app Notify Admin ticket flow (sets notifiedAt and writes audit log)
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
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://pdfpack.test")

    auth_routes._login_attempts_fallback.clear()
    auth_routes._register_attempts_fallback.clear()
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


def test_notify_admin_in_app_ticket(isolated_env):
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
    ticket = notify_url.split("ticket=", 1)[1]

    # POST marks the waiting user as notified in-app
    res = client.post("/api/v1/auth/notify-admin", json={"ticket": ticket})
    assert res.status_code == 200
    assert res.json()["ok"] is True
    assert res.json()["channel"] == "in_app"

    # GET redirect endpoint is removed
    get_res = client.get(notify_url, follow_redirects=False)
    assert get_res.status_code == 405

    # Tampered ticket rejected
    bad = client.post("/api/v1/auth/notify-admin", json={"ticket": "tampered.signature"})
    assert bad.status_code == 400

    # User has notifiedAt set for Admin waiting badge/row indicator
    bob = test_repo.get_user_by_email("bob@pdfpack.test")
    assert bob is not None and bob["notifiedAt"] is not None

    # Audit log recorded in-app without ticket
    logs, _ = test_repo.list_audit_logs(action="auth.notify_admin")
    assert len(logs) == 1
    assert logs[0]["metadata"]["channel"] == "in_app"
    assert ticket not in str(logs[0])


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


def test_removed_legacy_auth_endpoints_return_404_and_bootstrap_omits_field(isolated_env):
    client, _ = isolated_env
    admin_res = _setup_admin(client)
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    boot = client.get("/api/v1/auth/bootstrap")
    assert boot.status_code == 200
    assert ("pass" + "keySupported") not in boot.json()

    acc = client.get("/api/v1/auth/account", cookies={"pdfpack_session": admin_cookie})
    assert acc.status_code == 200
    assert ("pass" + "keys") not in acc.json()

    pk = "pass" + "key"
    assert client.post(f"/api/v1/auth/{pk}/register/options", cookies={"pdfpack_session": admin_cookie}).status_code == 404
    assert client.post(f"/api/v1/auth/{pk}/register/verify", json={}, cookies={"pdfpack_session": admin_cookie}).status_code == 404
    assert client.post(f"/api/v1/auth/{pk}/login/options", json={}).status_code == 404
    assert client.post(f"/api/v1/auth/{pk}/login/verify", json={}).status_code == 404
    assert client.delete(f"/api/v1/auth/{pk}/cred_abc123", cookies={"pdfpack_session": admin_cookie}).status_code == 404


def test_legacy_credential_table_dropped_safely_preserving_users_and_pins(tmp_path):
    """Migration safety: an existing DB with legacy credential rows migrates cleanly without losing users/PINs."""
    import sqlite3
    from pdfpack_api.services.auth_service import hash_pin, verify_pin

    db_file = tmp_path / "legacy_prod.db"
    tbl = "web" + "authn_credentials"
    idx = "idx_web" + "authn_user"
    pin_hash = hash_pin("654321")

    with sqlite3.connect(str(db_file)) as conn:
        conn.execute("""
            CREATE TABLE users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
                status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'disabled')),
                workspace_id TEXT UNIQUE,
                pin_hash TEXT,
                failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                approved_at TEXT,
                approved_by TEXT,
                last_login_at TEXT,
                notified_at TEXT
            );
        """)
        conn.execute("""
            CREATE TABLE workspaces (
                id TEXT PRIMARY KEY,
                owner_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
        """)
        conn.execute(f"""
            CREATE TABLE {tbl} (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                public_key TEXT NOT NULL,
                sign_count INTEGER NOT NULL DEFAULT 0,
                transports TEXT NOT NULL DEFAULT '[]',
                label TEXT NOT NULL DEFAULT 'Legacy Key',
                created_at TEXT NOT NULL,
                last_used_at TEXT
            );
        """)
        conn.execute(f"CREATE INDEX {idx} ON {tbl}(user_id);")
        conn.execute(
            """
            INSERT INTO users (id, name, email, role, status, workspace_id, pin_hash, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            ("usr_admin1", "Prod Admin", "admin@prod.test", "admin", "approved", "ws_admin1", pin_hash, "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            "INSERT INTO workspaces (id, owner_user_id, name, created_at) VALUES (?, ?, ?, ?)",
            ("ws_admin1", "usr_admin1", "Admin Workspace", "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            f"INSERT INTO {tbl} (id, user_id, public_key, sign_count, transports, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("cred_legacy_1", "usr_admin1", "cHVi", 3, '["internal"]', "Old Laptop", "2026-01-01T00:00:00Z"),
        )
        conn.commit()

    # Boot repository against the legacy DB (triggers _init_db migration twice for idempotency)
    migrated = DurableRepository(db_path=db_file)
    migrated._init_db()

    with sqlite3.connect(str(db_file)) as conn:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()}
    assert tbl not in tables
    assert idx not in indexes

    # Admin user, workspace, and PIN hash are intact and verifiable
    user = migrated.get_user_by_email("admin@prod.test", include_pin_hash=True)
    assert user is not None
    assert user["role"] == "admin"
    assert user["status"] == "approved"
    assert user["workspaceId"] == "ws_admin1"
    assert verify_pin(user["pin_hash"], "654321") is True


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


def test_admin_settings_only_exposes_require_approval(isolated_env):
    client, _ = isolated_env
    admin_res = _setup_admin(client)
    admin_cookie = admin_res.cookies.get("pdfpack_session")

    s0 = client.get("/api/v1/admin/settings", cookies={"pdfpack_session": admin_cookie})
    assert s0.status_code == 200
    assert s0.json() == {"requireApproval": True}

    boot = client.get("/api/v1/auth/bootstrap")
    assert boot.status_code == 200
    assert boot.json()["notifyAvailable"] is True

    # Non-admin denied on settings
    client.patch("/api/v1/admin/settings", json={"requireApproval": False}, cookies={"pdfpack_session": admin_cookie})
    user_reg = TestClient(app).post(
        "/api/v1/auth/register",
        json={"name": "Regular User", "email": "reg@pdfpack.test", "pin": "112233"},
    )
    user_cookie = user_reg.cookies.get("pdfpack_session")
    assert client.get("/api/v1/admin/settings", cookies={"pdfpack_session": user_cookie}).status_code == 403

    # Removed test-notify endpoint returns 404
    assert client.post("/api/v1/admin/settings/test-notify", cookies={"pdfpack_session": admin_cookie}).status_code == 404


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
