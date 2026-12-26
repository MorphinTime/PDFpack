"""
Atomic Idempotency-Key support for state-changing PDFpack API endpoints.
- Claims key atomically under PRIMARY KEY uniqueness (zero TOCTOU race).
- Stores SHA-256 hash of canonical request payload; rejects key reuse with a different body (422).
- Rejects concurrent in-flight duplicates with 409 CONFLICT.
- Retention defaults to 14 days (exceeding max retry/DLQ window).
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Optional, Tuple
from fastapi import Request
from fastapi.responses import JSONResponse

from pdfpack_api.auth import UserIdentity
from pdfpack_api.errors import ConflictError, ValidationAppError
from pdfpack_api.repository import repo

_IDEM_KEY_RE = re.compile(r"^[A-Za-z0-9\-_.:]{8,128}$")


def hash_request_payload(payload: Any) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def check_or_claim_idempotency(
    request: Request,
    identity: UserIdentity,
    payload: Any,
) -> Tuple[Optional[str], Optional[JSONResponse]]:
    """
    If caller supplied `Idempotency-Key`:
      - Validates key syntax (422 if malformed)
      - Atomically claims `(org_id, ws_id, method, path, key)` with payload hash
      - Returns `(None, cached_JSONResponse)` on replay
      - Raises `422 IDEMPOTENCY_KEY_REUSED` on payload hash mismatch
      - Raises `409 IDEMPOTENCY_CONFLICT` on in-flight duplicate
      - Returns `(scope_key, None)` when caller owns the claim and must complete/release it
    If header is omitted, returns `(None, None)`.
    """
    raw_key = request.headers.get("Idempotency-Key")
    if not raw_key:
        return (None, None)

    key = raw_key.strip()
    if not _IDEM_KEY_RE.match(key):
        raise ValidationAppError(
            message="Invalid Idempotency-Key header (must be 8-128 URL-safe characters).",
            code="INVALID_IDEMPOTENCY_KEY",
        )

    scope_key = f"{identity.organization_id}:{identity.workstation_id or 'global'}:{request.method}:{request.url.path}:{key}"
    req_hash = hash_request_payload(payload)
    state, cached = repo.claim_idempotency_key(scope_key, req_hash)

    if state == "MISMATCH":
        raise ValidationAppError(
            message="Idempotency-Key was already used with a different request payload.",
            code="IDEMPOTENCY_KEY_REUSED",
        )
    if state == "IN_PROGRESS":
        raise ConflictError(
            message="A request with this Idempotency-Key is currently in progress.",
            code="IDEMPOTENCY_CONFLICT",
        )
    if state == "COMPLETED" and cached is not None:
        return (
            None,
            JSONResponse(
                status_code=cached["status"],
                content=cached["body"],
                headers={"X-Idempotent-Replay": "true"},
            ),
        )
    return (scope_key, None)


def complete_idempotency(scope_key: Optional[str], status_code: int, body: Any) -> None:
    if scope_key:
        repo.complete_idempotency_key(scope_key, status_code, body)


def release_idempotency(scope_key: Optional[str]) -> None:
    if scope_key:
        repo.release_idempotency_key(scope_key)
