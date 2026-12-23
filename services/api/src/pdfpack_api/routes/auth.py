"""
PDFpack Gatekeeper Authentication Router.
Handles workstation unlock, brute-force rate-limiting, and secure session management.
"""

from __future__ import annotations

import hmac
import time
from typing import Optional
from fastapi import APIRouter, HTTPException, status, Request, Response
from pydantic import BaseModel, Field
import structlog

from pdfpack_api.config import settings
from pdfpack_api.auth import create_session_token, verify_session_token, revoke_session_token

logger = structlog.get_logger("pdfpack_api.auth_router")

router = APIRouter(prefix="/auth", tags=["Authentication"])


class LoginRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=256)
    remember_me: bool = True


class LoginResponse(BaseModel):
    success: bool
    role: str
    message: str


class AuthStatusResponse(BaseModel):
    authenticated: bool
    role: Optional[str] = None
    user_id: Optional[str] = None


def _get_client_ip(request: Request) -> str:
    """
    Resolves the real client IP safely behind Cloudflare Tunnel + Nginx.
    Prefers CF-Connecting-IP (set by Cloudflare edge), then X-Real-IP, then socket peer.
    """
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip and cf_ip.strip():
        return cf_ip.strip()
    real_ip = request.headers.get("x-real-ip")
    if real_ip and real_ip.strip():
        return real_ip.strip()
    return request.client.host if request.client else "127.0.0.1"


def _is_secure_request(request: Request) -> bool:
    """Determines whether the session cookie should carry the Secure attribute."""
    if getattr(settings, "ENVIRONMENT", "development") == "production":
        return True
    if request.url.scheme == "https":
        return True
    if request.headers.get("x-forwarded-proto") == "https":
        return True
    return False


_RATE_LIMIT_MAX_ATTEMPTS = 5
_RATE_LIMIT_WINDOW_SECONDS = 300
_RATE_LIMIT_FALLBACK_MAX_KEYS = 4096
# Per-process fallback counter: {client_ip: (attempts, expires_at_monotonic)}
_login_attempts_fallback: dict[str, tuple[int, float]] = {}


def _prune_fallback_attempts(now: Optional[float] = None) -> None:
    ts = now if now is not None else time.monotonic()
    expired = [ip for ip, (_, exp) in _login_attempts_fallback.items() if exp <= ts]
    for ip in expired:
        _login_attempts_fallback.pop(ip, None)
    if len(_login_attempts_fallback) > _RATE_LIMIT_FALLBACK_MAX_KEYS:
        # Drop earliest-expiring entries to keep memory bounded
        excess = len(_login_attempts_fallback) - _RATE_LIMIT_FALLBACK_MAX_KEYS
        for ip, _ in sorted(_login_attempts_fallback.items(), key=lambda kv: kv[1][1])[:excess]:
            _login_attempts_fallback.pop(ip, None)


def _check_fallback_rate_limit(client_ip: str) -> None:
    now = time.monotonic()
    _prune_fallback_attempts(now)
    entry = _login_attempts_fallback.get(client_ip)
    if entry:
        attempts, expires_at = entry
        if attempts >= _RATE_LIMIT_MAX_ATTEMPTS and expires_at > now:
            ttl = max(1, int(expires_at - now))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many failed login attempts. Workstation locked for {max(1, ttl // 60)} more minute(s).",
                headers={"Retry-After": str(ttl)},
            )


def _record_fallback_failed_attempt(client_ip: str) -> None:
    now = time.monotonic()
    _prune_fallback_attempts(now)
    entry = _login_attempts_fallback.get(client_ip)
    if entry and entry[1] > now:
        _login_attempts_fallback[client_ip] = (entry[0] + 1, entry[1])
    else:
        _login_attempts_fallback[client_ip] = (1, now + _RATE_LIMIT_WINDOW_SECONDS)


async def _check_rate_limit(request: Request) -> None:
    """
    Checks failed login attempts per client IP in Redis, falling back to a bounded
    in-memory per-process counter if Redis is unavailable (never fails open).
    Locks out IP for 5 minutes after 5 consecutive failed attempts.
    """
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        try:
            import redis.asyncio as aioredis
            r = aioredis.from_url(redis_url, decode_responses=True, socket_connect_timeout=1, socket_timeout=1)
            attempts = await r.get(rate_key)
            if attempts and int(attempts) >= _RATE_LIMIT_MAX_ATTEMPTS:
                ttl = max(1, await r.ttl(rate_key))
                await r.aclose()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Too many failed login attempts. Workstation locked for {max(1, ttl // 60)} more minute(s).",
                    headers={"Retry-After": str(ttl)},
                )
            await r.aclose()
            return
        except HTTPException:
            raise
        except Exception as e:
            logger.warning("redis_rate_limit_check_fallback", error=str(e))

    _check_fallback_rate_limit(client_ip)


async def _record_failed_attempt(request: Request) -> None:
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        try:
            import redis.asyncio as aioredis
            r = aioredis.from_url(redis_url, decode_responses=True, socket_connect_timeout=1, socket_timeout=1)
            val = await r.incr(rate_key)
            if val == 1:
                await r.expire(rate_key, _RATE_LIMIT_WINDOW_SECONDS)
            await r.aclose()
            return
        except Exception as e:
            logger.warning("redis_rate_limit_record_fallback", error=str(e))

    _record_fallback_failed_attempt(client_ip)


async def _reset_rate_limit(request: Request) -> None:
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"
    _login_attempts_fallback.pop(client_ip, None)

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        try:
            import redis.asyncio as aioredis
            r = aioredis.from_url(redis_url, decode_responses=True, socket_connect_timeout=1, socket_timeout=1)
            await r.delete(rate_key)
            await r.aclose()
        except Exception:
            pass


@router.post("/login", response_model=LoginResponse)
async def login(req: LoginRequest, request: Request, response: Response):
    """
    Validates system access passkey and issues a cookie-only HttpOnly session.
    Enforces per-IP brute-force defense with Redis rate-limiting.
    """
    await _check_rate_limit(request)
    client_ip = _get_client_ip(request)

    expected_password = getattr(settings, "APP_ACCESS_PASSWORD", "pdfpack2026")
    is_valid = hmac.compare_digest(req.password.strip().encode("utf-8"), expected_password.encode("utf-8"))

    if not is_valid:
        await _record_failed_attempt(request)
        logger.warning("invalid_login_attempt", client_ip=client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid security passkey. Access denied.",
        )

    # Success: Reset failed attempts
    await _reset_rate_limit(request)

    # Issue 7-day token if remember_me, else 24 hours
    expires_in_seconds = 86400 * 7 if req.remember_me else 86400
    user_role = getattr(settings, "DEFAULT_USER_ROLE", "admin")
    token = create_session_token(
        sub="pdfpack_operator",
        role=user_role,
        email="operator@pdfpack.internal",
        expires_in_seconds=expires_in_seconds,
    )

    is_secure = _is_secure_request(request)
    response.set_cookie(
        key="pdfpack_session",
        value=token,
        max_age=expires_in_seconds,
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_secure,
    )

    logger.info("workstation_unlocked_successfully", client_ip=client_ip, role=user_role)
    return LoginResponse(
        success=True,
        role=user_role,
        message="Workstation unlocked successfully.",
    )


@router.post("/logout")
async def logout(request: Request, response: Response):
    """Revokes the active session token server-side and clears the cookie."""
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
    if token:
        revoke_session_token(token)

    is_secure = _is_secure_request(request)
    response.delete_cookie(
        key="pdfpack_session",
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_secure,
    )
    return {"success": True, "message": "Workstation locked successfully."}


@router.get("/status", response_model=AuthStatusResponse)
async def auth_status(request: Request):
    """Checks whether the client has an active, valid session."""
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()

    if token:
        payload = verify_session_token(token)
        if payload:
            default_role = getattr(settings, "DEFAULT_USER_ROLE", "admin")
            return AuthStatusResponse(
                authenticated=True,
                role=payload.get("role", default_role),
                user_id=payload.get("sub", "pdfpack_operator"),
            )

    return AuthStatusResponse(authenticated=False)
