"""
Tests for Send Request idempotency and hidden WhatsApp Notify Admin redirect.
"""

from __future__ import annotations

from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient
import pytest

from pdfpack_api.config import settings
from pdfpack_api.main import app
import pdfpack_api.repository as repo_mod
from pdfpack_api.routes import admin as admin_routes
from pdfpack_api.routes import auth as auth_routes
from pdfpack_api.services import auth_service
from pdfpack_common.repository import DurableRepository


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    test_db = tmp_path / "test_send_request.db"
    test_repo = DurableRepository(db_path=test_db)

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
    auth_routes.set_redis_client_override(None)
    auth_service._challenge_fallback.clear()
    auth_service._user_revoked_after_fallback.clear()

    client = TestClient(app)
    setup_res = client.post(
        "/api/v1/auth/setup",
        json={
            "name": "Admin Tester",
            "email": "admin@pdfpack.test",
            "pin": "987654",
            "rememberMe": True,
        },
    )
    assert setup_res.status_code == 201, setup_res.text

    yield client, test_repo


def test_register_idempotency_replay_and_mismatch(isolated_env):
    client, test_repo = isolated_env
    payload = {
        "name": "Retry User",
        "email": "retry@pdfpack.test",
        "pin": "246810",
        "rememberMe": True,
    }
    headers = {"Idempotency-Key": "reg_test_intent_0001"}

    first = client.post("/api/v1/auth/register", json=payload, headers=headers)
    assert first.status_code == 201, first.text
    first_body = first.json()
    assert first_body["status"] == "pending"
    assert first_body["autoApproved"] is False
    assert first_body["notifyUrl"].startswith("/api/v1/auth/notify-admin?ticket=")
    assert "15550199999" not in first.text

    # Replaying the exact same intent returns the cached 201 with X-Idempotent-Replay
    replay = client.post("/api/v1/auth/register", json=payload, headers=headers)
    assert replay.status_code == 201, replay.text
    assert replay.headers.get("X-Idempotent-Replay") == "true"
    assert replay.json()["user"]["id"] == first_body["user"]["id"]
    assert replay.json()["notifyUrl"] == first_body["notifyUrl"]

    # Reusing the same key with different body fails loudly with 422
    mismatch = client.post(
        "/api/v1/auth/register",
        json={**payload, "email": "other@pdfpack.test"},
        headers=headers,
    )
    assert mismatch.status_code == 422
    assert mismatch.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSED"

    # Malformed key fails loudly with 422
    bad_key = client.post(
        "/api/v1/auth/register",
        json={**payload, "email": "badkey@pdfpack.test"},
        headers={"Idempotency-Key": "bad key!"},
    )
    assert bad_key.status_code == 422
    assert bad_key.json()["error"]["code"] == "INVALID_IDEMPOTENCY_KEY"

    # Only one user row exists for retry@pdfpack.test
    users, _ = test_repo.list_users(status_filter="pending", page=1, page_size=50)
    matching = [u for u in users if u["email"] == "retry@pdfpack.test"]
    assert len(matching) == 1


def test_notify_admin_one_tap_redirect_headers_and_message(isolated_env):
    client, _ = isolated_env
    res = client.post(
        "/api/v1/auth/register",
        json={
            "name": "Notify Tester",
            "email": "notify@pdfpack.test",
            "pin": "135790",
            "rememberMe": False,
        },
        headers={"Idempotency-Key": "reg_test_intent_0002"},
    )
    assert res.status_code == 201, res.text
    notify_url = res.json()["notifyUrl"]
    assert notify_url.startswith("/api/v1/auth/notify-admin?ticket=")

    redir = client.get(notify_url, follow_redirects=False)
    assert redir.status_code == 302
    assert redir.headers.get("referrer-policy") == "no-referrer"
    assert "no-store" in (redir.headers.get("cache-control") or "")

    location = redir.headers.get("location", "")
    parsed = urlparse(location)
    assert parsed.scheme == "https"
    assert parsed.netloc == "wa.me"
    qs = parse_qs(parsed.query)
    msg = qs.get("text", [""])[0]
    assert "Notify Tester" in msg
    assert "notify@pdfpack.test" in msg
    assert "https://pdfpack.test/admin?tab=users&status=pending" in msg

    bad = client.get("/api/v1/auth/notify-admin?ticket=tampered.signature", follow_redirects=False)
    assert bad.status_code == 400
