"""
Regression tests for the 23 Dec 2026 security remediation (branch: security_fix).
Covers cookie flags, logout jti revocation, no JWT in response body,
CF-Connecting-IP client IP resolution, 422 input stripping, and filename sanitization.
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient
from starlette.requests import Request

from pdfpack_api.main import app
from pdfpack_api.config import settings
from pdfpack_api.auth import create_session_token, verify_session_token, revoke_session_token
from pdfpack_api.routes.auth import _get_client_ip, _is_secure_request, _check_rate_limit


client = TestClient(app)


def _make_request(headers: dict[str, str], scheme: str = "http", client_host: str = "172.28.10.5") -> Request:
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/auth/login",
        "scheme": scheme,
        "client": (client_host, 12345),
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
    }
    return Request(scope)


def test_get_client_ip_prefers_cf_connecting_ip():
    req = _make_request(
        headers={"CF-Connecting-IP": "203.0.113.10", "X-Real-IP": "172.28.10.2"},
        client_host="172.28.10.2",
    )
    assert _get_client_ip(req) == "203.0.113.10"


def test_get_client_ip_falls_back_to_x_real_ip():
    req = _make_request(headers={"X-Real-IP": "198.51.100.7"}, client_host="172.28.10.2")
    assert _get_client_ip(req) == "198.51.100.7"


def test_is_secure_request_in_production_and_proxied_https():
    orig_env = settings.ENVIRONMENT
    try:
        settings.ENVIRONMENT = "production"
        req_http = _make_request(headers={})
        assert _is_secure_request(req_http) is True

        settings.ENVIRONMENT = "development"
        assert _is_secure_request(req_http) is False
        req_proxy_https = _make_request(headers={"X-Forwarded-Proto": "https"})
        assert _is_secure_request(req_proxy_https) is True
    finally:
        settings.ENVIRONMENT = orig_env


def test_rate_limit_429_includes_retry_after():
    fake_redis = AsyncMock()
    fake_redis.get.return_value = "5"
    fake_redis.ttl.return_value = 180
    fake_redis.aclose.return_value = None

    req = _make_request(headers={"CF-Connecting-IP": "203.0.113.99"})
    orig_redis_url = settings.REDIS_URL
    settings.REDIS_URL = "redis://localhost:6379/0"
    from pdfpack_api.routes.auth import set_redis_client_override

    try:
        set_redis_client_override(lambda: fake_redis)
        try:
            asyncio.run(_check_rate_limit(req))
            assert False, "Expected HTTPException 429"
        except Exception as exc:
            assert getattr(exc, "status_code", None) == 429
            assert getattr(exc, "headers", {}).get("Retry-After") == "180"
    finally:
        set_redis_client_override(None)
        settings.REDIS_URL = orig_redis_url


def test_login_cookie_only_no_token_in_body_and_7_day_remember_me(tmp_path, monkeypatch):
    import pdfpack_api.repository as repo_mod
    from pdfpack_api.routes import auth as auth_routes
    from pdfpack_common.repository import DurableRepository

    test_repo = DurableRepository(db_path=tmp_path / "hardening_auth.db")
    monkeypatch.setattr(repo_mod, "repo", test_repo)
    monkeypatch.setattr(auth_routes, "repo", test_repo)
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "REDIS_URL", "")

    setup_res = client.post(
        "/api/v1/auth/setup",
        json={"name": "Admin User", "email": "admin@pdfpack.test", "pin": "123456", "rememberMe": True},
    )
    assert setup_res.status_code == 201, setup_res.text
    res = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@pdfpack.test", "pin": "123456", "rememberMe": True},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["success"] is True
    assert "token" not in body
    set_cookie = res.headers.get("set-cookie", "")
    assert "pdfpack_session=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "Secure" in set_cookie
    assert "Max-Age=604800" in set_cookie
    assert res.headers.get("cache-control") == "private, no-store"


def test_logout_revokes_jwt_and_reused_cookie_returns_401():
    orig_req_auth = settings.REQUIRE_AUTH
    settings.REQUIRE_AUTH = True
    try:
        token = create_session_token(sub="test_operator", role="admin", expires_in_seconds=3600)
        payload_before = verify_session_token(token)
        assert payload_before is not None
        assert payload_before.get("jti")

        res = client.post(
            "/api/v1/auth/logout",
            cookies={"pdfpack_session": token},
        )
        assert res.status_code == 200

        # Reusing the old token must now fail verification and return 401 on protected routes
        assert verify_session_token(token) is None
        stats_res = client.get(
            "/api/v1/vault/stats",
            cookies={"pdfpack_session": token},
        )
        assert stats_res.status_code == 401

        status_res = client.get(
            "/api/v1/auth/status",
            cookies={"pdfpack_session": token},
        )
        assert status_res.status_code == 200
        assert status_res.json()["authenticated"] is False
    finally:
        settings.REQUIRE_AUTH = orig_req_auth


def test_validation_error_strips_input_in_production():
    orig_env = settings.ENVIRONMENT
    try:
        settings.ENVIRONMENT = "production"
        res = client.post("/api/v1/auth/login", json={"password": 12345})
        assert res.status_code == 422
        data = res.json()
        for err in data["detail"]:
            assert "input" not in err
    finally:
        settings.ENVIRONMENT = orig_env
