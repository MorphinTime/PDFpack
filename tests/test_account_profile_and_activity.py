"""Integration tests for redesigned Account modal backend endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from pdfpack_api import main as api_main
from pdfpack_api import repository as api_repo
from pdfpack_api.config import settings
from pdfpack_api.routes import auth as auth_router
from pdfpack_api.services import auth_service
from pdfpack_common.repository import DurableRepository


def _setup_client(tmp_path, monkeypatch) -> TestClient:
    db_path = tmp_path / "vault.db"
    test_repo = DurableRepository(db_path=db_path)
    monkeypatch.setattr(api_repo, "repo", test_repo)
    monkeypatch.setattr(auth_router, "repo", test_repo)
    monkeypatch.setattr(settings, "REQUIRE_AUTH", True)
    auth_router.set_redis_client_override(None)
    auth_router._login_attempts_fallback.clear()
    auth_router._register_attempts_fallback.clear()
    auth_service._user_revoked_after_fallback.clear()
    return TestClient(api_main.app)


def test_account_profile_update_validation_and_activity_scoping(tmp_path, monkeypatch):
    client = _setup_client(tmp_path, monkeypatch)

    # Unauthenticated calls fail closed with 401
    assert client.patch("/api/v1/auth/account/profile", json={"name": "Nope"}).status_code == 401
    assert client.get("/api/v1/auth/account/activity").status_code == 401

    # Setup initial admin
    setup = client.post(
        "/api/v1/auth/setup",
        json={"name": "Alice Admin", "email": "alice@example.com", "pin": "123456"},
    )
    assert setup.status_code == 201
    admin_cookie = setup.cookies.get("pdfpack_session")
    assert admin_cookie

    # GET /account includes workspace info & session metadata
    acc = client.get("/api/v1/auth/account", cookies={"pdfpack_session": admin_cookie})
    assert acc.status_code == 200
    body = acc.json()
    assert body["user"]["name"] == "Alice Admin"
    assert isinstance(body["workspace"], dict)
    assert body["workspace"]["documentCount"] == 0
    assert isinstance(body["session"], dict)
    assert body["session"]["signedInAt"]
    assert body["session"]["expiresAt"]

    # Validation: empty payload and raw ws_ workspace names rejected with 422
    assert (
        client.patch(
            "/api/v1/auth/account/profile",
            json={},
            cookies={"pdfpack_session": admin_cookie},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/api/v1/auth/account/profile",
            json={"workspaceName": "ws_abc123456"},
            cookies={"pdfpack_session": admin_cookie},
        ).status_code
        == 422
    )

    # Partial update: display name + workspace name
    upd = client.patch(
        "/api/v1/auth/account/profile",
        json={"name": "Alice Updated", "workspaceName": "Design Vault"},
        cookies={"pdfpack_session": admin_cookie},
    )
    assert upd.status_code == 200
    upd_body = upd.json()
    assert upd_body["user"]["name"] == "Alice Updated"
    assert upd_body["user"]["workspaceName"] == "Design Vault"
    assert upd_body["workspace"]["name"] == "Design Vault"

    # Activity feed returns paginated own events only
    act = client.get(
        "/api/v1/auth/account/activity?page=1&pageSize=10",
        cookies={"pdfpack_session": admin_cookie},
    )
    assert act.status_code == 200
    act_body = act.json()
    assert act_body["pagination"]["page"] == 1
    assert act_body["pagination"]["pageSize"] == 10
    labels = [item["label"] for item in act_body["data"]]
    assert "Profile updated" in labels

    # Register & login a second user (auto-approved toggle off)
    api_repo.repo.set_require_approval(False, actor_id=body["user"]["id"], actor_role="admin")
    reg = client.post(
        "/api/v1/auth/register",
        json={"name": "Bob User", "email": "bob@example.com", "pin": "654321"},
    )
    assert reg.status_code == 201
    bob_cookie = reg.cookies.get("pdfpack_session")
    assert bob_cookie

    bob_act = client.get(
        "/api/v1/auth/account/activity?page=1&pageSize=10",
        cookies={"pdfpack_session": bob_cookie},
    )
    assert bob_act.status_code == 200
    bob_labels = [item["label"] for item in bob_act.json()["data"]]
    assert "Profile updated" not in bob_labels


def test_change_pin_rejects_same_pin_and_can_sign_out_other_devices(tmp_path, monkeypatch):
    client = _setup_client(tmp_path, monkeypatch)

    setup = client.post(
        "/api/v1/auth/setup",
        json={"name": "Carol Admin", "email": "carol@example.com", "pin": "111222"},
    )
    assert setup.status_code == 201
    tok_old = setup.cookies.get("pdfpack_session")
    assert tok_old

    # Same PIN rejected with 422
    same_res = client.patch(
        "/api/v1/auth/account/pin",
        json={"currentPin": "111222", "newPin": "111222"},
        cookies={"pdfpack_session": tok_old},
    )
    assert same_res.status_code == 422

    # Second session simulating another browser
    login2 = client.post(
        "/api/v1/auth/login",
        json={"email": "carol@example.com", "pin": "111222"},
    )
    assert login2.status_code == 200
    tok_other = login2.cookies.get("pdfpack_session")
    assert tok_other

    # Change PIN with signOutOtherDevices=True: keeps new cookie active, revokes old sessions
    change_res = client.patch(
        "/api/v1/auth/account/pin",
        json={
            "currentPin": "111222",
            "newPin": "333444",
            "signOutOtherDevices": True,
        },
        cookies={"pdfpack_session": tok_old},
    )
    assert change_res.status_code == 200
    assert change_res.json()["signedOutOtherDevices"] is True
    tok_new = change_res.cookies.get("pdfpack_session")
    assert tok_new

    # Old device token is revoked; new cookie remains authenticated
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": tok_other}).status_code == 401
    assert client.get("/api/v1/auth/account", cookies={"pdfpack_session": tok_new}).status_code == 200
