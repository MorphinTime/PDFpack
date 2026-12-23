"""
PDFpack Identity, Authentication, and Role-Based Access Control (RBAC).
Supports JWT Session Cookies, Bearer tokens, API Keys, and Air-Gap audit logging.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Optional, List, Dict, Any
from uuid import UUID, uuid4
from fastapi import Request, HTTPException, status, Depends
from pydantic import BaseModel
import structlog

from pdfpack_api.config import settings

logger = structlog.get_logger("pdfpack_api.auth")


class UserIdentity(BaseModel):
    user_id: str
    organization_id: str
    role: str  # 'engineer' | 'lead_engineer' | 'safety_officer' | 'admin'
    email: Optional[str] = None
    is_authenticated: bool = True
    workstation_id: Optional[str] = None


def _b64url_encode(data: bytes) -> str:
    """Encodes bytes to URL-safe base64 without padding."""
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64url_decode(str_val: str) -> bytes:
    """Decodes URL-safe base64 string, adding padding if missing."""
    padding = "=" * (4 - len(str_val) % 4) if len(str_val) % 4 != 0 else ""
    return base64.urlsafe_b64decode(str_val + padding)


# In-memory fallback revocation set (used when Redis is unreachable, e.g. unit tests)
_revoked_jtis_fallback: Dict[str, int] = {}


def _prune_revoked_fallback(now: Optional[int] = None) -> None:
    ts = now if now is not None else int(time.time())
    expired = [jti for jti, exp in _revoked_jtis_fallback.items() if exp <= ts]
    for jti in expired:
        _revoked_jtis_fallback.pop(jti, None)


def revoke_session_token(token: str) -> bool:
    """Adds a token's jti to the server-side revocation denylist until its expiry."""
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
    if redis_url:
        try:
            import redis as sync_redis
            r = sync_redis.from_url(redis_url, decode_responses=True, socket_connect_timeout=1, socket_timeout=1)
            r.set(f"pdfpack:jwt:revoked:{jti}", "1", ex=ttl)
            r.close()
        except Exception as e:
            logger.debug("redis_jwt_revoke_error", error=str(e))
    return True


def is_token_revoked(jti: Optional[str]) -> bool:
    """Checks whether a JWT ID has been revoked via logout."""
    if not jti:
        return False

    jti_str = str(jti)
    _prune_revoked_fallback()
    if jti_str in _revoked_jtis_fallback:
        return True

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        try:
            import redis as sync_redis
            r = sync_redis.from_url(redis_url, decode_responses=True, socket_connect_timeout=1, socket_timeout=1)
            revoked = bool(r.exists(f"pdfpack:jwt:revoked:{jti_str}"))
            r.close()
            return revoked
        except Exception as e:
            logger.debug("redis_jwt_revoked_check_error", error=str(e))
    return False


JWT_ISSUER = "pdfpack-api"
JWT_AUDIENCE = "pdfpack-api"
JWT_CLOCK_SKEW_SECONDS = 60


def create_session_token(
    sub: str = "pdfpack_operator",
    role: str = "admin",
    email: Optional[str] = "operator@pdfpack.internal",
    org: str = "pdfpack_engineering_vault",
    expires_in_seconds: int = 86400 * 7,
) -> str:
    """Generates a standard HS256 cryptographically signed session token (JWT)."""
    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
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

    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    data_to_sign = f"{header_b64}.{payload_b64}".encode("utf-8")

    sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), data_to_sign, hashlib.sha256).digest()
    sig_b64 = _b64url_encode(sig)

    return f"{header_b64}.{payload_b64}.{sig_b64}"


def verify_session_token(token: str, check_revoked: bool = True) -> Optional[Dict[str, Any]]:
    """
    Cryptographically verifies the HMAC-SHA256 signature, expiration, and revocation
    status of a JWT session token using constant-time comparison.
    """
    try:
        parts = token.strip().split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        data_to_sign = f"{header_b64}.{payload_b64}".encode("utf-8")

        expected_sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), data_to_sign, hashlib.sha256).digest()
        expected_sig_b64 = _b64url_encode(expected_sig)

        if not hmac.compare_digest(sig_b64, expected_sig_b64):
            return None

        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        if header.get("alg") != "HS256":
            return None

        payload_bytes = _b64url_decode(payload_b64)
        payload = json.loads(payload_bytes.decode("utf-8"))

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

        if check_revoked and is_token_revoked(payload.get("jti")):
            return None

        return payload
    except Exception as e:
        logger.debug("jwt_verification_failed", error=str(e))
        return None


async def get_current_identity(request: Request) -> UserIdentity:
    """
    Extracts and validates identity from:
    1. HTTP Cookie `pdfpack_session`
    2. Header `Authorization: Bearer <token>`
    3. Header `X-API-Key`
    Enforces strict 401 gate when REQUIRE_AUTH is enabled.
    """
    token: Optional[str] = None

    # Extract Workstation Session ID (SEC-04 Multi-User Workstation Isolation)
    raw_ws = (
        request.headers.get("X-Workstation-Session")
        or request.headers.get("X-Workstation-Id")
        or request.cookies.get("pdfpack_workstation_session")
        or None
    )
    workstation_id: Optional[str] = None
    if raw_ws:
        cleaned_ws = "".join(c for c in raw_ws.strip() if c.isalnum() or c in ("-", "_"))
        if cleaned_ws:
            workstation_id = cleaned_ws[:64]

    # 1. Check HTTP Session Cookie (Set by Login Gatekeeper)
    cookie_token = request.cookies.get("pdfpack_session")
    if cookie_token:
        token = cookie_token

    # 2. Check Bearer Token header (Overriding cookie if present)
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1].strip()

    # If token present, verify cryptographic signature and expiration
    if token:
        payload = verify_session_token(token)
        if payload:
            return UserIdentity(
                user_id=str(payload.get("sub") or "pdfpack_engineer"),
                organization_id=str(payload.get("org") or "org_default"),
                role=str(payload.get("role") or "engineer").lower(),
                email=payload.get("email"),
                is_authenticated=True,
                workstation_id=workstation_id,
            )
        elif getattr(settings, "REQUIRE_AUTH", True):
            # Token was provided but invalid/expired
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session expired or invalid. Please unlock the workstation.",
            )

    # 3. Check Service API Key (For internal tasks or worker fleet)
    api_key_header = request.headers.get("X-API-Key")
    configured_key = getattr(settings, "SERVICE_API_KEY", None)

    if api_key_header and configured_key and len(configured_key) >= 32:
        if hmac.compare_digest(api_key_header, configured_key):
            return UserIdentity(
                user_id="svc_internal_worker",
                organization_id="org_system",
                role="admin",
                is_authenticated=True,
                workstation_id=workstation_id,
            )

    # 4. Strict Enforcement Check
    if getattr(settings, "REQUIRE_AUTH", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please unlock the workstation.",
        )

    # 5. Transparent Air-Gap / Internal Identity Headers (Dev mode when REQUIRE_AUTH=False)
    user_id = request.headers.get("X-User-Id") or f"usr_{uuid4().hex[:8]}"
    org_id = request.headers.get("X-Org-Id") or "org_default"
    role = request.headers.get("X-User-Role") or getattr(settings, "DEFAULT_USER_ROLE", "admin")
    email = request.headers.get("X-User-Email") or f"{user_id}@pdfpack.internal"

    return UserIdentity(
        user_id=user_id,
        organization_id=org_id,
        role=role.lower(),
        email=email,
        is_authenticated=True,
        workstation_id=workstation_id,
    )


def require_role(allowed_roles: List[str]):
    """FastAPI Dependency enforcing specific RBAC roles."""
    async def role_checker(identity: UserIdentity = Depends(get_current_identity)) -> UserIdentity:
        normalized_allowed = [r.lower() for r in allowed_roles]
        if identity.role not in normalized_allowed and identity.role != "admin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Role '{identity.role}' does not satisfy required roles: {allowed_roles}",
            )
        return identity
    return role_checker
