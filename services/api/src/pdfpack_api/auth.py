"""
PDFpack Identity, Authentication, and Role-Based Access Control (RBAC).
Supports JWT Session Cookies, Bearer tokens, API Keys, key rotation (`kid` / previous secret),
explicit role permissions, centralized resource authorization, and Redis-pooled revocation.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import time
from typing import Optional, List, Dict, Any, Set
from uuid import uuid4
from fastapi import Request, HTTPException, status, Depends
from pydantic import BaseModel
import structlog

from pdfpack_api.config import settings
from pdfpack_common.redis_pool import get_sync_redis, get_async_redis

logger = structlog.get_logger("pdfpack_api.auth")

# Explicit 2-role permission map (single source of truth): strictly 'admin' and 'user'.
# Each isolated workspace belongs to one user who owns and may delete their own files;
# admin views, safety overrides, and cross-workspace access remain restricted to 'admin'.
ROLE_PERMISSIONS: Dict[str, Set[str]] = {
    "admin": {"read", "write", "delete", "override_safety", "cross_org", "admin"},
    "user": {"read", "write", "delete"},
}

_REVOKED_FALLBACK_MAX_KEYS = 10_000


class UserIdentity(BaseModel):
    user_id: str
    organization_id: str
    role: str  # 'admin' | 'user'
    email: Optional[str] = None
    name: Optional[str] = None
    is_authenticated: bool = True
    workstation_id: Optional[str] = None


def has_permission(role: str, permission: str) -> bool:
    return permission in ROLE_PERMISSIONS.get((role or "").lower(), set())


def assert_resource_access(
    resource: dict,
    identity: UserIdentity,
    *,
    require_workstation_in_prod: bool = True,
    not_found_detail: str = "Document not found.",
) -> None:
    """
    Centralized multi-tenant and workstation boundary enforcement.
    Always raises 404 on mismatch to prevent resource existence probing (IDOR).
    """
    res_org = resource.get("organization_id", "org_default")
    if not has_permission(identity.role, "cross_org") and res_org != identity.organization_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=not_found_detail)

    is_prod = settings.is_production_like
    if is_prod and require_workstation_in_prod and not identity.workstation_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=not_found_detail)

    if identity.workstation_id:
        res_ws = resource.get("workstation_id")
        if res_ws != identity.workstation_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=not_found_detail)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64url_decode(str_val: str) -> bytes:
    padding = "=" * (4 - len(str_val) % 4) if len(str_val) % 4 != 0 else ""
    return base64.urlsafe_b64decode(str_val + padding)


def _key_id(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()[:8]


# Bounded in-memory fallback revocation set (used when Redis is unreachable in dev/test)
_revoked_jtis_fallback: Dict[str, int] = {}


def _prune_revoked_fallback(now: Optional[int] = None) -> None:
    ts = now if now is not None else int(time.time())
    expired = [jti for jti, exp in _revoked_jtis_fallback.items() if exp <= ts]
    for jti in expired:
        _revoked_jtis_fallback.pop(jti, None)
    if len(_revoked_jtis_fallback) > _REVOKED_FALLBACK_MAX_KEYS:
        excess = len(_revoked_jtis_fallback) - _REVOKED_FALLBACK_MAX_KEYS
        for jti, _ in sorted(_revoked_jtis_fallback.items(), key=lambda kv: kv[1])[:excess]:
            _revoked_jtis_fallback.pop(jti, None)


def revoke_session_token(token: str) -> bool:
    """Adds a token's jti to the server-side revocation denylist until its expiry (pooled sync)."""
    payload = verify_session_token(token, check_revoked=False)
    if not payload:
        return False
    jti = payload.get("jti")
    if not jti:
        return False

    now = int(time.time())
    exp = int(payload.get("exp") or (now + 86400))
    ttl = max(1, exp - now)

    _prune_revoked_fallback(now)
    _revoked_jtis_fallback[str(jti)] = exp

    redis_url = getattr(settings, "REDIS_URL", None)
    client = get_sync_redis(redis_url, socket_timeout=1.0)
    if client:
        try:
            client.set(f"pdfpack:jwt:revoked:{jti}", "1", ex=ttl)
        except Exception as e:
            logger.debug("redis_jwt_revoke_error", error=str(e))
    return True


async def revoke_session_token_async(token: str) -> bool:
    """Adds a token's jti to the server-side revocation denylist (pooled async)."""
    payload = verify_session_token(token, check_revoked=False)
    if not payload:
        return False
    jti = payload.get("jti")
    if not jti:
        return False

    now = int(time.time())
    exp = int(payload.get("exp") or (now + 86400))
    ttl = max(1, exp - now)

    _prune_revoked_fallback(now)
    _revoked_jtis_fallback[str(jti)] = exp

    redis_url = getattr(settings, "REDIS_URL", None)
    client = get_async_redis(redis_url, socket_timeout=1.0)
    if client:
        try:
            await client.set(f"pdfpack:jwt:revoked:{jti}", "1", ex=ttl)
        except Exception as e:
            logger.debug("redis_jwt_revoke_async_error", error=str(e))
    return True


def is_token_revoked(jti: Optional[str]) -> bool:
    """Checks whether a JWT ID has been revoked (pooled sync). Fails closed in production if Redis errors."""
    if not jti:
        return False
    jti_str = str(jti)
    _prune_revoked_fallback()
    if jti_str in _revoked_jtis_fallback:
        return True

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_sync_redis(redis_url, socket_timeout=1.0)
        if client is None:
            if settings.is_production_like:
                logger.warning("redis_jwt_revoked_sync_unavailable_fail_closed")
                return True
            return False
        try:
            return bool(client.exists(f"pdfpack:jwt:revoked:{jti_str}"))
        except Exception as e:
            logger.warning("redis_jwt_revoked_check_error", error=str(e))
            if settings.is_production_like:
                return True
    return False


async def is_token_revoked_async(jti: Optional[str]) -> bool:
    """Checks whether a JWT ID has been revoked (pooled async). Fails closed in production if Redis is unavailable."""
    if not jti:
        return False
    jti_str = str(jti)
    _prune_revoked_fallback()
    if jti_str in _revoked_jtis_fallback:
        return True

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_async_redis(redis_url, socket_timeout=1.0)
        if client is None:
            if settings.is_production_like:
                logger.warning("redis_jwt_revoked_async_unavailable_fail_closed")
                return True
            return False
        try:
            return bool(await client.exists(f"pdfpack:jwt:revoked:{jti_str}"))
        except Exception as e:
            logger.warning("redis_jwt_revoked_async_check_error", error=str(e))
            if settings.is_production_like:
                return True
    return False


JWT_ISSUER = "pdfpack-api"
JWT_AUDIENCE = "pdfpack-api"
JWT_CLOCK_SKEW_SECONDS = 60


def create_session_token(
    sub: str = "pdfpack_operator",
    role: str = "user",
    email: Optional[str] = "operator@pdfpack.internal",
    org: str = "pdfpack_engineering_vault",
    expires_in_seconds: int = 86400 * 7,
    workstation_id: Optional[str] = None,
    iat_override: Optional[int] = None,
) -> str:
    """Generates a standard HS256 cryptographically signed session token (JWT) with `kid`."""
    now = int(iat_override) if iat_override is not None else int(time.time())
    header = {"alg": "HS256", "typ": "JWT", "kid": _key_id(settings.JWT_SECRET)}
    payload: Dict[str, Any] = {
        "jti": uuid4().hex,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "sub": sub,
        "role": role,
        "email": email,
        "org": org,
        "iat": now,
        "exp": now + expires_in_seconds,
    }
    if workstation_id:
        payload["ws_id"] = workstation_id

    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    data_to_sign = f"{header_b64}.{payload_b64}".encode("utf-8")

    sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), data_to_sign, hashlib.sha256).digest()
    sig_b64 = _b64url_encode(sig)
    return f"{header_b64}.{payload_b64}.{sig_b64}"


def _verify_jwt_signature_and_claims(token: str) -> Optional[Dict[str, Any]]:
    try:
        parts = token.strip().split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        data_to_sign = f"{header_b64}.{payload_b64}".encode("utf-8")

        candidate_secrets = [settings.JWT_SECRET]
        prev = getattr(settings, "JWT_PREVIOUS_SECRET", None)
        if prev and len(prev) >= 32:
            candidate_secrets.append(prev)

        sig_ok = False
        for secret in candidate_secrets:
            expected_sig = hmac.new(secret.encode("utf-8"), data_to_sign, hashlib.sha256).digest()
            if hmac.compare_digest(sig_b64, _b64url_encode(expected_sig)):
                sig_ok = True
                break
        if not sig_ok:
            return None

        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        if header.get("alg") != "HS256":
            return None

        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        now = time.time()
        exp = payload.get("exp")
        iat = payload.get("iat")
        if not isinstance(exp, (int, float)) or not isinstance(iat, (int, float)):
            return None
        if now > exp:
            return None
        if iat > now + JWT_CLOCK_SKEW_SECONDS:
            return None
        if payload.get("iss") != JWT_ISSUER or payload.get("aud") != JWT_AUDIENCE:
            return None

        return payload
    except Exception as e:
        logger.debug("jwt_verification_failed", error=str(e))
        return None


def verify_session_token(token: str, check_revoked: bool = True) -> Optional[Dict[str, Any]]:
    """Verifies signature, expiry, issuer, audience, and revocation status (sync)."""
    payload = _verify_jwt_signature_and_claims(token)
    if not payload:
        return None
    if check_revoked and is_token_revoked(payload.get("jti")):
        return None
    return payload


async def verify_session_token_async(token: str, check_revoked: bool = True) -> Optional[Dict[str, Any]]:
    """Verifies signature, expiry, issuer, audience, and revocation status (async pooled)."""
    payload = _verify_jwt_signature_and_claims(token)
    if not payload:
        return None
    if check_revoked and await is_token_revoked_async(payload.get("jti")):
        return None
    return payload


def _extract_workstation_header(request: Request) -> Optional[str]:
    raw_ws = (
        request.headers.get("X-Workstation-Session")
        or request.headers.get("X-Workstation-Id")
        or request.cookies.get("pdfpack_workstation_session")
        or None
    )
    if raw_ws:
        cleaned_ws = "".join(c for c in raw_ws.strip() if c.isalnum() or c in ("-", "_"))
        if cleaned_ws:
            return cleaned_ws[:64]
    return None


async def get_current_identity(request: Request) -> UserIdentity:
    """
    Extracts and validates identity from:
    1. HTTP Cookie `pdfpack_session`
    2. Header `Authorization: Bearer <token>`
    3. Header `X-API-Key`
    Uses JWT-bound `ws_id` claim when present (prevents header spoofing).
    """
    token: Optional[str] = None
    header_ws = _extract_workstation_header(request)

    cookie_token = request.cookies.get("pdfpack_session")
    if cookie_token:
        token = cookie_token

    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1].strip()

    if token:
        payload = await verify_session_token_async(token)
        if payload:
            user_id = str(payload.get("sub") or "").strip()
            if not user_id:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Session expired or invalid. Please sign in again.",
                )
            iat = float(payload.get("iat") or 0)
            from pdfpack_api.services.auth_service import is_user_session_revoked_async
            if await is_user_session_revoked_async(user_id, iat):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Session revoked. Please sign in again.",
                )
            # Fail closed: every session must map to an existing, approved user account.
            import pdfpack_api.repository as _repo_mod
            user = await asyncio.to_thread(_repo_mod.repo.get_user_by_id, user_id)
            if not user:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Account not found. Please sign in again.",
                )
            if user.get("status") != "approved":
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Account is not active. Please sign in again.",
                )
            if user.get("adminLocked"):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Your account is locked. Contact an admin to unlock it.",
                )
            bound_ws = payload.get("ws_id") or user.get("workspaceId") or header_ws
            raw_name = user.get("name")
            return UserIdentity(
                user_id=user_id,
                organization_id=str(payload.get("org") or "org_default"),
                role=str(user.get("role") or "user").lower(),
                email=user.get("email") or payload.get("email"),
                name=str(raw_name).strip() if raw_name and str(raw_name).strip() else None,
                is_authenticated=True,
                workstation_id=str(bound_ws) if bound_ws else None,
            )
        elif getattr(settings, "REQUIRE_AUTH", True):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session expired or invalid. Please sign in again.",
            )

    api_key_header = request.headers.get("X-API-Key")
    configured_key = getattr(settings, "SERVICE_API_KEY", None)
    if api_key_header and configured_key and len(configured_key) >= 32:
        if hmac.compare_digest(api_key_header, configured_key):
            return UserIdentity(
                user_id="svc_internal_worker",
                organization_id="org_system",
                role="admin",
                is_authenticated=True,
                workstation_id=header_ws,
            )

    if getattr(settings, "REQUIRE_AUTH", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in again.",
        )

    user_id = request.headers.get("X-User-Id") or f"usr_{uuid4().hex[:8]}"
    org_id = request.headers.get("X-Org-Id") or "org_default"
    role = request.headers.get("X-User-Role") or getattr(settings, "DEFAULT_USER_ROLE", "user")
    email = request.headers.get("X-User-Email") or f"{user_id}@pdfpack.internal"

    return UserIdentity(
        user_id=user_id,
        organization_id=org_id,
        role=role.lower(),
        email=email,
        is_authenticated=True,
        workstation_id=header_ws,
    )


def require_role(allowed_roles: List[str]):
    """FastAPI Dependency enforcing specific RBAC roles."""
    async def role_checker(identity: UserIdentity = Depends(get_current_identity)) -> UserIdentity:
        normalized_allowed = [r.lower() for r in allowed_roles]
        if identity.role not in normalized_allowed and not has_permission(identity.role, "admin"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Role '{identity.role}' does not satisfy required roles: {allowed_roles}",
            )
        return identity
    return role_checker


def require_permission(permission: str):
    """FastAPI Dependency enforcing an explicit permission from ROLE_PERMISSIONS."""
    async def permission_checker(identity: UserIdentity = Depends(get_current_identity)) -> UserIdentity:
        if not has_permission(identity.role, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Role '{identity.role}' lacks permission '{permission}'.",
            )
        return identity
    return permission_checker
