"""
Integration tests for air-gap PIN reset requests, admin-issued one-time reset codes,
single-use redemption, session revocation, account unlock, and audit hygiene.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.routes import admin as admin_routes
from pdfpack_api.routes import auth as auth_routes
from pdfpack_api.services import auth_service
from pdfpack_common.repository import DurableRepository


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    test_db = tmp_path / "test_pin_reset.db"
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
    auth_routes._reset_attempts_fallback.clear()
    auth_service._user_revoked_after_fallback.clear()

    admin_client = TestClient(app)
    anon_client = TestClient(app)
    yield admin_client, anon_client, test_repo


def _setup_and_approve_user(admin_client: TestClient, anon_client: TestClient):
    res = admin_client.post(
        "/api/v1/auth/setup",
        json={"name": "First Admin", "email": "admin@pdfpack.test", "pin": "111111", "rememberMe": True},
    )
    assert res.status_code == 201, res.text
    admin_id = res.json()["user"]["id"]

    reg = anon_client.post(
        "/api/v1/auth/register",
        json={"name": "Alice Engineer", "email": "alice@pdfpack.test", "pin": "222222", "rememberMe": True},
    )
    assert reg.status_code == 201, reg.text
    alice_id = reg.json()["user"]["id"]

    approve = admin_client.post(f"/api/v1/admin/users/{alice_id}/approve")
    assert approve.status_code == 200, approve.text
    return admin_id, alice_id


def test_pin_reset_request_no_enumeration_and_idempotent(isolated_env):
    admin_client, anon_client, test_repo = isolated_env
    _setup_and_approve_user(admin_client, anon_client)

    # Pending user
    anon_client.post(
        "/api/v1/auth/register",
        json={"name": "Bob Pending", "email": "bob@pdfpack.test", "pin": "333333", "rememberMe": True},
    )

    known = anon_client.post(
        "/api/v1/auth/pin-reset-requests",
        json={"email": "alice@pdfpack.test"},
        headers={"Idempotency-Key": "prr_testkey001"},
    )
    replay = anon_client.post(
        "/api/v1/auth/pin-reset-requests",
        json={"email": "alice@pdfpack.test"},
        headers={"Idempotency-Key": "prr_testkey001"},
    )
    unknown = anon_client.post(
        "/api/v1/auth/pin-reset-requests",
        json={"email": "nobody@pdfpack.test"},
    )
    pending = anon_client.post(
        "/api/v1/auth/pin-reset-requests",
        json={"email": "bob@pdfpack.test"},
    )

    assert known.status_code == 202
    assert replay.status_code == 202
    assert replay.headers.get("X-Idempotent-Replay") == "true"
    assert unknown.status_code == 202
    assert pending.status_code == 202
    assert known.json() == unknown.json() == pending.json()

    users_res = admin_client.get("/api/v1/admin/users")
    assert users_res.status_code == 200
    body = users_res.json()
    alice = next(u for u in body["data"] if u["email"] == "alice@pdfpack.test")
    bob = next(u for u in body["data"] if u["email"] == "bob@pdfpack.test")
    assert alice["hasPendingPinReset"] is True
    assert bob["hasPendingPinReset"] is False
    assert body["counts"]["resetRequests"] == 1


def test_full_admin_issue_and_redeem_revokes_sessions(isolated_env):
    admin_client, anon_client, test_repo = isolated_env
    admin_id, alice_id = _setup_and_approve_user(admin_client, anon_client)

    # Alice signs in first to obtain a live session cookie
    user_client = TestClient(app)
    login = user_client.post(
        "/api/v1/auth/login",
        json={"email": "alice@pdfpack.test", "pin": "222222", "rememberMe": True},
    )
    assert login.status_code == 200
    assert user_client.get("/api/v1/auth/status").json()["authenticated"] is True

    # Non-admin cannot issue reset codes
    forbidden = user_client.post(f"/api/v1/admin/users/{alice_id}/reset-pin")
    assert forbidden.status_code == 403

    # Admin cannot use reset-pin on self
    self_reset = admin_client.post(f"/api/v1/admin/users/{admin_id}/reset-pin")
    assert self_reset.status_code == 409

    # User requests reset -> admin issues code
    req = anon_client.post("/api/v1/auth/pin-reset-requests", json={"email": "alice@pdfpack.test"})
    assert req.status_code == 202

    issue = admin_client.post(f"/api/v1/admin/users/{alice_id}/reset-pin")
    assert issue.status_code == 201, issue.text
    reset_code = issue.json()["resetCode"]
    assert len(reset_code) == 4 and reset_code.isdigit()

    # Complete reset
    complete = anon_client.post(
        "/api/v1/auth/pin-reset/complete",
        json={"email": "alice@pdfpack.test", "resetCode": reset_code, "newPin": "999888"},
    )
    assert complete.status_code == 200, complete.text

    # Reusing the same code fails
    reuse = anon_client.post(
        "/api/v1/auth/pin-reset/complete",
        json={"email": "alice@pdfpack.test", "resetCode": reset_code, "newPin": "777666"},
    )
    assert reuse.status_code == 400

    # Previous session cookie is immediately revoked
    assert user_client.get("/api/v1/auth/status").json()["authenticated"] is False

    # Old PIN fails, new PIN succeeds
    assert anon_client.post(
        "/api/v1/auth/login",
        json={"email": "alice@pdfpack.test", "pin": "222222"},
    ).status_code == 401
    assert anon_client.post(
        "/api/v1/auth/login",
        json={"email": "alice@pdfpack.test", "pin": "999888"},
    ).status_code == 200

    # Verify audit log metadata never stores plaintext reset codes or PINs
    logs = admin_client.get("/api/v1/admin/audit-logs?pageSize=100").json()["data"]
    for entry in logs:
        meta = entry.get("metadata") or {}
        for k in meta.keys():
            kl = k.lower()
            assert "pin" not in kl and "token" not in kl and "code" not in kl
    assert "999888" not in str(logs)


def test_wrong_reset_code_auto_revokes_and_admin_can_unlock(isolated_env):
    admin_client, anon_client, _ = isolated_env
    _, alice_id = _setup_and_approve_user(admin_client, anon_client)

    issue = admin_client.post(f"/api/v1/admin/users/{alice_id}/reset-pin")
    assert issue.status_code == 201
    real_code = issue.json()["resetCode"]

    # 5 wrong guesses revoke the token (bypass IP limiter to exercise token-level cap)
    wrong_code = "0000" if real_code != "0000" else "9999"
    for i in range(5):
        auth_routes._reset_attempts_fallback.clear()
        res = anon_client.post(
            "/api/v1/auth/pin-reset/complete",
            json={"email": "alice@pdfpack.test", "resetCode": wrong_code, "newPin": "555666"},
        )
        assert res.status_code == 400
        if i == 4:
            assert "cancelled" in res.text.lower()

    # Even the real code now fails because it was revoked
    auth_routes._reset_attempts_fallback.clear()
    after_revoke = anon_client.post(
        "/api/v1/auth/pin-reset/complete",
        json={"email": "alice@pdfpack.test", "resetCode": real_code, "newPin": "555666"},
    )
    assert after_revoke.status_code == 400

    # Cancel endpoint works cleanly
    cancel = admin_client.delete(f"/api/v1/admin/users/{alice_id}/reset-pin")
    assert cancel.status_code == 200

    # Trigger account lockout via 5 bad PIN logins, then unlock as admin
    for _ in range(5):
        auth_routes._login_attempts_fallback.clear()
        anon_client.post("/api/v1/auth/login", json={"email": "alice@pdfpack.test", "pin": "000000"})

    locked = anon_client.post("/api/v1/auth/login", json={"email": "alice@pdfpack.test", "pin": "222222"})
    assert locked.status_code == 429

    unlock = admin_client.post(f"/api/v1/admin/users/{alice_id}/unlock")
    assert unlock.status_code == 200
    assert unlock.json()["unlocked"] is True

    auth_routes._login_attempts_fallback.clear()
    ok = anon_client.post("/api/v1/auth/login", json={"email": "alice@pdfpack.test", "pin": "222222"})
    assert ok.status_code == 200
