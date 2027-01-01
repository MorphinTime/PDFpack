"""
SQLite Auth, Users, Workspaces, App Settings, and Audit Logs repository mixin.
Uses explicit BEGIN IMMEDIATE transactions with UNIQUE constraints so setup, registration,
approval/reject/disable state transitions, and workspace creation are atomic and race-safe.
"""

from __future__ import annotations

import hmac
import json
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from uuid import uuid4

from pdfpack_common.repositories.sqlite_common import _escape_like_sql, logger

AUTH_USER_COLUMNS = (
    "id, name, email, role, status, workspace_id, failed_pin_attempts, "
    "locked_until, admin_locked, created_at, updated_at, approved_at, approved_by, last_login_at"
)

AUTH_USER_COLUMNS_JOINED = (
    "u.id, u.name, u.email, u.role, u.status, u.workspace_id, u.failed_pin_attempts, "
    "u.locked_until, u.admin_locked, u.created_at, u.updated_at, u.approved_at, u.approved_by, u.last_login_at, "
    "w.name AS workspace_name"
)

_PIN_LOCKOUT_THRESHOLD = 5
_PIN_BACKOFF_SECONDS = (60, 120, 300, 900)


class AuthDomainError(Exception):
    """Typed domain error raised by atomic repository transitions."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def _normalize_user_status(raw: Optional[str]) -> str:
    """
    Maps legacy status strings into the 3 canonical states:
    pending (Waiting), approved (Approved), rejected (Rejected).
    Legacy 'disabled' rows read safely as 'rejected'.
    """
    val = (raw or "").strip().lower()
    if val == "disabled":
        return "rejected"
    if val == "waiting":
        return "pending"
    return val or "pending"


def _row_to_user(row: sqlite3.Row, *, include_pin_hash: bool = False) -> Dict[str, Any]:
    data: Dict[str, Any] = {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "status": _normalize_user_status(row["status"]),
        "workspaceId": row["workspace_id"],
        "workspaceName": row["workspace_name"] if "workspace_name" in row.keys() else None,
        "failedPinAttempts": int(row["failed_pin_attempts"] or 0),
        "lockedUntil": row["locked_until"],
        "adminLocked": bool(row["admin_locked"]) if "admin_locked" in row.keys() else False,
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "approvedAt": row["approved_at"],
        "approvedBy": row["approved_by"],
        "lastLoginAt": row["last_login_at"],
    }
    if include_pin_hash:
        data["pin_hash"] = row["pin_hash"]
    return data


def _sanitize_audit_metadata(meta: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Drops any sensitive keys before writing audit metadata."""
    if not meta:
        return {}
    blocked = ("pin", "password", "token", "secret", "ticket", "phone", "credential", "public_key", "hash", "code")
    clean: Dict[str, Any] = {}
    for k, v in meta.items():
        kl = str(k).lower()
        if any(b in kl for b in blocked):
            continue
        clean[str(k)] = v
    return clean


# Canonical mutually-exclusive audit areas shared with frontend chips & badges.
AUDIT_AREA_ORDER = ("auth", "users", "documents", "workspaces", "admin")

_RAW_ID_RE = re.compile(r"^(usr|ws|org|doc|cred|exp|sess)_[a-zA-Z0-9_-]{6,}$", re.IGNORECASE)
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_LONG_HEX_RE = re.compile(r"^[0-9a-f]{16,}$", re.IGNORECASE)
_OPAQUE_TOKEN_RE = re.compile(r"^[a-zA-Z0-9_-]{20,}$")

_AUDIT_ACTION_LABELS: Dict[str, str] = {
    "auth.login.pin.succeeded": "Signed in",
    "auth.login.pin.failed": "Failed sign-in",
    "auth.logout": "Signed out",
    "auth.sessions.revoked_all": "Signed out everywhere",
    "auth.pin.changed": "PIN updated",
    "auth.pin.reset.requested": "Reset requested",
    "auth.pin.reset.completed": "PIN reset",
    "auth.pin.reset.failed": "Failed PIN reset",
    "auth.profile.updated": "Profile updated",
    "auth.register.approved": "New account",
    "auth.register.pending": "New account",
    "auth.notify_admin": "Review requested",
    "auth.setup.completed": "Setup finished",
    "admin.user.approved": "Approved",
    "admin.user.enabled": "Approved",
    "admin.user.rejected": "Rejected",
    "admin.user.disabled": "Rejected",
    "admin.user.pin_reset_issued": "Reset code issued",
    "admin.user.pin_reset_cancelled": "Reset cancelled",
    "admin.user.locked": "Locked",
    "admin.user.unlocked": "Account unlocked",
    "admin.request.deleted": "Request deleted",
    "admin.user.deleted": "User deleted",
    "admin.workspace.deleted": "Workspace deleted",
    "admin.user.role_changed": "Role changed",
    "admin.settings.approval_toggle": "Approval setting",
    "document.copied_from_hash": "Document copied",
    "document.cloned_from_hash": "Document cloned",
    "document.deleted": "Document deleted",
    "search.hit_verified": "Match reviewed",
    "export.safety_override": "Export override",
    "vault.bulk_delete": "Bulk delete",
    "vault.empty": "Workspace emptied",
}


def _is_raw_technical_id(value: Optional[str]) -> bool:
    if not value:
        return False
    v = value.strip()
    if not v:
        return False
    return bool(
        _RAW_ID_RE.match(v)
        or _UUID_RE.match(v)
        or _LONG_HEX_RE.match(v)
        or (_OPAQUE_TOKEN_RE.match(v) and " " not in v)
    )


def _normalize_search_text(text: str) -> str:
    if not text:
        return ""
    cleaned = text.replace("\u2019", "'").replace("\u2018", "'").lower()
    return " ".join(cleaned.split())


def _title_from_email(email: str) -> str:
    local = (email or "").split("@")[0]
    cleaned = re.sub(r"[._-]+", " ", local).strip()
    if not cleaned:
        return "User"
    return " ".join(part.capitalize() for part in cleaned.split())


def _role_fallback_label(role: str) -> str:
    r = (role or "").lower()
    if r == "admin":
        return "An admin"
    if r == "anonymous":
        return "Someone (not signed in)"
    if r == "system":
        return "System"
    return "A user"


def _humanize_code_phrase(code: str) -> str:
    cleaned = re.sub(r"[._-]+", " ", code or "")
    cleaned = re.sub(r"\b[0-9a-f]{12,}\b", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\busr\s+[a-z0-9_-]+\b", "account", cleaned, flags=re.IGNORECASE)
    cleaned = " ".join(cleaned.split()).strip().lower()
    return cleaned or "activity"


def _format_audit_action_label(action: str) -> str:
    a = (action or "").strip().lower()
    if a in _AUDIT_ACTION_LABELS:
        return _AUDIT_ACTION_LABELS[a]
    phrase = _humanize_code_phrase(action)
    return phrase[:1].upper() + phrase[1:] if phrase else "Activity"


def _friendly_resource_noun(resource_type: Optional[str]) -> str:
    key = (resource_type or "").lower().strip()
    mapping = {
        "user": "Account",
        "users": "Account",
        "session": "Session",
        "sessions": "Session",
        "app_settings": "Settings",
        "settings": "Settings",
        "document": "Document",
        "documents": "Document",
        "export": "Export",
        "exports": "Export",
        "vault": "Workspace",
        "workspace": "Workspace",
        "workstation": "Workspace",
    }
    if key in mapping:
        return mapping[key]
    if not key or _is_raw_technical_id(key):
        return "System"
    cleaned = re.sub(r"[_.-]+", " ", key).strip()
    return cleaned[:1].upper() + cleaned[1:]


def _resolve_audit_actor_display(
    *,
    actor_id: str,
    actor_name: Optional[str],
    actor_email: Optional[str],
    role: str,
    meta: Dict[str, Any],
) -> str:
    aid = (actor_id or "").strip()
    if aid.lower() == "anonymous":
        return "Someone (not signed in)"
    if aid.lower() == "system":
        return "System"
    if actor_name and actor_name.strip() and not _is_raw_technical_id(actor_name):
        return actor_name.strip()
    meta_email = meta.get("email") if isinstance(meta.get("email"), str) else ""
    chosen_email = (actor_email or "").strip() or meta_email.strip()
    if chosen_email and "@" in chosen_email:
        return _title_from_email(chosen_email)
    if aid and not _is_raw_technical_id(aid):
        return _title_from_email(aid) if "@" in aid else aid
    return _role_fallback_label(role)


def _resolve_audit_subject_name(
    *,
    target_name: Optional[str],
    meta: Dict[str, Any],
) -> Optional[str]:
    if target_name and target_name.strip() and not _is_raw_technical_id(target_name):
        return target_name.strip()
    meta_name = meta.get("name")
    if isinstance(meta_name, str) and meta_name.strip() and not _is_raw_technical_id(meta_name):
        return meta_name.strip()
    meta_email = meta.get("email")
    if isinstance(meta_email, str) and "@" in meta_email.strip():
        return _title_from_email(meta_email.strip())
    return None


def _format_audit_sentence(
    *,
    action: str,
    actor: str,
    target: Optional[str],
    workspace_name: Optional[str],
    resource_type: Optional[str],
    meta: Dict[str, Any],
) -> str:
    a = (action or "").strip().lower()
    target_possessive = f"{target}'s account" if target else "a user"
    target_person = target or "a user"
    raw_fn = meta.get("filename")
    doc_filename = raw_fn.strip() if isinstance(raw_fn, str) and raw_fn.strip() and not _is_raw_technical_id(raw_fn) else None

    if a == "auth.login.pin.succeeded":
        return f"{actor} signed in with a PIN"
    if a == "auth.login.pin.failed":
        return "Failed PIN sign-in attempt" if actor == "Someone (not signed in)" else f"{actor} had a failed PIN sign-in attempt"
    if a == "auth.logout":
        return f"{actor} signed out"
    if a == "auth.sessions.revoked_all":
        return f"{actor} signed out from all devices"
    if a == "auth.pin.changed":
        return f"{actor} changed their PIN"
    if a == "auth.pin.reset.requested":
        return f"{actor} requested a PIN reset"
    if a == "auth.pin.reset.completed":
        return f"{actor} reset their PIN"
    if a == "auth.pin.reset.failed":
        return "Failed PIN reset attempt" if actor == "Someone (not signed in)" else f"{actor} had a failed PIN reset attempt"
    if a == "admin.user.pin_reset_issued":
        return f"{actor} issued a PIN reset code for {target_possessive}"
    if a == "admin.user.pin_reset_cancelled":
        return f"{actor} cancelled a PIN reset for {target_possessive}"
    if a == "admin.user.locked":
        return f"{actor} locked {target_possessive}"
    if a == "admin.user.unlocked":
        return f"{actor} unlocked {target_possessive}"
    if a == "auth.register.approved":
        return f"{actor} created an account and got access"
    if a == "auth.register.pending":
        return f"{actor} requested a new account"
    if a == "auth.notify_admin":
        return f"{actor} asked admins to review their account request"
    if a == "auth.setup.completed":
        return f"{actor} finished setting up the admin account"
    if a in ("admin.user.approved", "admin.user.enabled"):
        return f"{actor} approved {target_possessive}"
    if a in ("admin.user.rejected", "admin.user.disabled"):
        return f"{actor} rejected {target_possessive}"
    if a == "admin.request.deleted":
        prev = str(meta.get("previousStatus") or "").strip().lower()
        status_word = "rejected" if prev in ("rejected", "disabled") else "waiting"
        return f"{actor} deleted {target}'s {status_word} request" if target else f"{actor} deleted a {status_word} request"
    if a == "admin.user.deleted":
        return f"{actor} deleted user {target}" if target else f"{actor} deleted a user account"
    if a == "admin.workspace.deleted":
        return f"{actor} deleted workspace {workspace_name}" if workspace_name else f"{actor} deleted a workspace"
    if a == "admin.user.role_changed":
        new_role = str(meta.get("newRole") or meta.get("role") or "").strip().lower()
        if new_role == "admin":
            return f"{actor} made {target_person} an admin"
        if new_role == "user":
            return f"{actor} removed admin access from {target_person}"
        return f"{actor} changed {target_person}'s role"
    if a == "admin.settings.approval_toggle":
        enabled = meta.get("requireApproval") if isinstance(meta.get("requireApproval"), bool) else meta.get("enabled")
        if enabled is True:
            return f"{actor} turned on admin approval for new users"
        if enabled is False:
            return f"{actor} turned off admin approval for new users"
        return f"{actor} changed the new user approval setting"
    if a == "document.copied_from_hash":
        return f"{actor} copied {doc_filename}" if doc_filename else f"{actor} copied a document"
    if a == "document.cloned_from_hash":
        return f"{actor} duplicated {doc_filename}" if doc_filename else f"{actor} duplicated a document"
    if a == "document.deleted":
        return f"{actor} deleted {doc_filename}" if doc_filename else f"{actor} deleted a document"
    if a == "search.hit_verified":
        page = meta.get("page_number")
        if isinstance(page, int):
            return f"{actor} reviewed a search match on page {page}"
        return f"{actor} reviewed a search match"
    if a == "export.safety_override":
        return f"{actor} approved an export override"
    if a == "vault.bulk_delete":
        deleted = meta.get("deleted_count")
        if isinstance(deleted, int):
            noun = "document" if deleted == 1 else "documents"
            return f"{actor} deleted {deleted} {noun}"
        return f"{actor} deleted multiple documents"
    if a == "vault.empty":
        ws_phrase = f"workspace {workspace_name}" if workspace_name else "a workspace"
        purged = meta.get("purged_count")
        if isinstance(purged, int):
            noun = "item" if purged == 1 else "items"
            return f"{actor} emptied {ws_phrase} ({purged} {noun} removed)"
        return f"{actor} emptied {ws_phrase}"

    resource = _friendly_resource_noun(resource_type).lower()
    if target:
        return f"{actor} updated {target}'s {'account' if resource == 'account' else resource}"
    if workspace_name and resource in ("workspace", "document"):
        return f"{actor} updated {resource} in {workspace_name}"
    if resource == "system":
        return f"{actor} updated the system"
    article = "an" if resource[:1] in "aeiou" else "a"
    return f"{actor} updated {article} {resource}"


def _build_audit_searchable_fields(
    *,
    entry: Dict[str, Any],
    doc_filename: Optional[str],
    target_email: Optional[str] = None,
) -> Tuple[str, str]:
    """
    Returns (sentence_norm, combined_norm) using ONLY visible meaningful fields:
    actor, subject, action / plain activity sentence, document, workspace, and email.
    Never includes previousStatus, raw metadata JSON, raw IDs, clientIp, or userAgent.
    """
    meta = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
    action = str(entry.get("action") or "")
    resource_type = str(entry.get("resourceType") or "")
    actor_id = str(entry.get("actorId") or "")
    role = str(entry.get("role") or "")
    actor_name = entry.get("actorName") if isinstance(entry.get("actorName"), str) else None
    actor_email = entry.get("actorEmail") if isinstance(entry.get("actorEmail"), str) else None
    target_name = entry.get("targetName") if isinstance(entry.get("targetName"), str) else None
    workspace_name = entry.get("workspaceName") if isinstance(entry.get("workspaceName"), str) else None

    actor_display = _resolve_audit_actor_display(
        actor_id=actor_id,
        actor_name=actor_name,
        actor_email=actor_email,
        role=role,
        meta=meta,
    )
    subject_display = _resolve_audit_subject_name(target_name=target_name, meta=meta)
    action_label = _format_audit_action_label(action)
    action_phrase = _humanize_code_phrase(action)
    sentence = _format_audit_sentence(
        action=action,
        actor=actor_display,
        target=subject_display,
        workspace_name=workspace_name,
        resource_type=resource_type,
        meta=meta,
    )

    emails: List[str] = []
    if actor_email and "@" in actor_email and not _is_raw_technical_id(actor_email):
        emails.append(actor_email.strip())
    if target_email and "@" in target_email and not _is_raw_technical_id(target_email):
        emails.append(target_email.strip())
    meta_email = meta.get("email")
    if isinstance(meta_email, str) and "@" in meta_email and not _is_raw_technical_id(meta_email):
        emails.append(meta_email.strip())

    # Visible document name comes from resolved lookup or non-raw metadata.filename only.
    doc_name = ""
    if doc_filename and doc_filename.strip() and not _is_raw_technical_id(doc_filename):
        doc_name = doc_filename.strip()
    else:
        meta_fn = meta.get("filename")
        if isinstance(meta_fn, str) and meta_fn.strip() and not _is_raw_technical_id(meta_fn):
            doc_name = meta_fn.strip()

    ws_name = workspace_name.strip() if workspace_name and not _is_raw_technical_id(workspace_name) else ""

    parts: List[str] = [sentence, action_label, action_phrase, actor_display]
    if subject_display:
        parts.append(subject_display)
    if doc_name:
        parts.append(doc_name)
    if ws_name:
        parts.append(ws_name)
    parts.extend(emails)

    sentence_norm = _normalize_search_text(sentence)
    combined_norm = _normalize_search_text(" ".join(p for p in parts if p))
    return sentence_norm, combined_norm


def _match_audit_search(
    sentence_norm: str,
    combined_norm: str,
    norm_query: str,
    tokens: List[str],
) -> Optional[int]:
    """
    Requires every token to match within visible meaningful fields (token AND).
    Returns sort rank so exact phrase matches appear first:
      0: exact phrase in visible activity sentence
      1: exact phrase in combined visible fields
      2: all tokens in visible activity sentence
      3: all tokens across visible fields
    """
    if not tokens:
        return 0
    if not all(tok in combined_norm for tok in tokens):
        return None
    if norm_query and norm_query in sentence_norm:
        return 0
    if norm_query and norm_query in combined_norm:
        return 1
    if all(tok in sentence_norm for tok in tokens):
        return 2
    return 3


def audit_area_for_action(action: str) -> str:
    """Maps an action code to exactly one canonical area: auth, users, documents, workspaces, or admin."""
    a = (action or "").strip().lower()
    if a.startswith("auth."):
        return "auth"
    if a.startswith("admin.user") or a.startswith("admin.request"):
        return "users"
    if a.startswith("document.") or a.startswith("search.") or a.startswith("export."):
        return "documents"
    if a.startswith("vault.") or a.startswith("admin.workspace"):
        return "workspaces"
    return "admin"


def _audit_area_sql_clause(area: str) -> Tuple[str, List[Any]]:
    key = (area or "").strip().lower()
    if key == "auth":
        return "LOWER(a.action) LIKE 'auth.%'", []
    if key == "users":
        return "(LOWER(a.action) LIKE 'admin.user%' OR LOWER(a.action) LIKE 'admin.request%')", []
    if key == "documents":
        return (
            "(LOWER(a.action) LIKE 'document.%' OR LOWER(a.action) LIKE 'search.%' OR LOWER(a.action) LIKE 'export.%')",
            [],
        )
    if key == "workspaces":
        return "(LOWER(a.action) LIKE 'vault.%' OR LOWER(a.action) LIKE 'admin.workspace%')", []
    if key == "admin":
        return (
            "NOT ("
            "LOWER(a.action) LIKE 'auth.%' "
            "OR LOWER(a.action) LIKE 'admin.user%' "
            "OR LOWER(a.action) LIKE 'admin.request%' "
            "OR LOWER(a.action) LIKE 'document.%' "
            "OR LOWER(a.action) LIKE 'search.%' "
            "OR LOWER(a.action) LIKE 'export.%' "
            "OR LOWER(a.action) LIKE 'vault.%' "
            "OR LOWER(a.action) LIKE 'admin.workspace%'"
            ")",
            [],
        )
    return "", []


def _format_local_day_key(iso_str: str, tz_offset_minutes: Optional[int]) -> str:
    """Formats an ISO timestamp into YYYY-MM-DD shifted by JS getTimezoneOffset()-style minutes."""
    if not iso_str:
        return "unknown"
    try:
        normalized = iso_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        if tz_offset_minutes is not None:
            # JS Date.getTimezoneOffset() returns UTC - local in minutes (e.g. Dubai UTC+4 => -240).
            local_dt = dt.astimezone(timezone.utc) - timedelta(minutes=tz_offset_minutes)
        else:
            local_dt = dt.astimezone(timezone.utc)
        return local_dt.strftime("%Y-%m-%d")
    except Exception:
        return iso_str[:10] if len(iso_str) >= 10 else "unknown"


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        (table_name,),
    ).fetchone()
    return row is not None


class SqliteAuthMixin:
    def _begin_immediate_tx(self) -> sqlite3.Connection:
        conn = self._get_connection()
        conn.isolation_level = None
        conn.execute("BEGIN IMMEDIATE")
        return conn

    def _insert_audit_with_conn(
        self,
        conn: sqlite3.Connection,
        *,
        actor_id: str,
        role: str,
        organization_id: str,
        workstation_id: Optional[str],
        action: str,
        resource_type: str,
        resource_id: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        log_id = uuid4().hex
        safe_meta = _sanitize_audit_metadata(metadata)
        conn.execute(
            """
            INSERT INTO audit_logs (
                id, actor_id, role, organization_id, workstation_id,
                action, resource_type, resource_id, metadata, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                log_id,
                actor_id,
                role,
                organization_id,
                workstation_id,
                action,
                resource_type,
                resource_id,
                json.dumps(safe_meta, separators=(",", ":")),
                _utcnow_iso(),
            ),
        )
        return log_id

    def record_audit_event(
        self,
        *,
        actor_id: str,
        role: str,
        organization_id: str = "pdfpack_engineering_vault",
        workstation_id: Optional[str] = None,
        action: str,
        resource_type: str,
        resource_id: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        def _op(conn: sqlite3.Connection) -> str:
            return self._insert_audit_with_conn(
                conn,
                actor_id=actor_id,
                role=role,
                organization_id=organization_id,
                workstation_id=workstation_id,
                action=action,
                resource_type=resource_type,
                resource_id=resource_id,
                metadata=metadata,
            )

        return self._run_write_tx("record_audit_event", _op)

    def needs_admin_setup(self) -> bool:
        with self._get_connection() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").fetchone()
            return int(row["cnt"] or 0) == 0

    def has_any_users(self) -> bool:
        with self._get_connection() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
            return int(row["cnt"] or 0) > 0

    def get_setting(self, key: str, default: Optional[str] = None) -> Optional[str]:
        with self._get_connection() as conn:
            row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
            return str(row["value"]) if row is not None else default

    def get_require_approval(self) -> bool:
        val = self.get_setting("require_approval", "true")
        return str(val).strip().lower() in ("1", "true", "yes", "on")

    def set_require_approval(self, required: bool, *, actor_id: str, actor_role: str) -> bool:
        val_str = "true" if required else "false"
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                prev_row = conn.execute("SELECT value FROM app_settings WHERE key = 'require_approval'").fetchone()
                prev_val = (str(prev_row["value"]).lower() in ("1", "true", "yes", "on")) if prev_row else True
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value, updated_by, updated_at)
                    VALUES ('require_approval', ?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET
                        value = excluded.value,
                        updated_by = excluded.updated_by,
                        updated_at = excluded.updated_at
                    """,
                    (val_str, actor_id, now),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=None,
                    action="admin.settings.approval_toggle",
                    resource_type="app_settings",
                    resource_id="require_approval",
                    metadata={"previous": prev_val, "requireApproval": required},
                )
                conn.execute("COMMIT")
                return required
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def create_initial_admin(
        self,
        *,
        name: str,
        email: str,
        pin_hash: str,
        client_ip: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Atomically creates the first and only initial Admin user and permanently closes setup.
        Uses BEGIN IMMEDIATE + sentinel PK row ('admin_setup_completed') so concurrent calls
        cannot both succeed.
        """
        now = _utcnow_iso()
        user_id = f"usr_{uuid4().hex}"
        workspace_id = f"ws_{uuid4().hex}"
        normalized_email = email.strip().lower()

        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                existing_admin = conn.execute("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").fetchone()
                if int(existing_admin["cnt"] or 0) > 0:
                    raise AuthDomainError("SETUP_CLOSED", "Initial setup is already completed.")

                # Claim setup sentinel atomically
                try:
                    conn.execute(
                        """
                        INSERT INTO app_settings (key, value, updated_by, updated_at)
                        VALUES ('admin_setup_completed', ?, ?, ?)
                        """,
                        (user_id, user_id, now),
                    )
                except sqlite3.IntegrityError as exc:
                    raise AuthDomainError("SETUP_CLOSED", "Initial setup is already completed.") from exc

                try:
                    conn.execute(
                        """
                        INSERT INTO users (
                            id, name, email, role, status, workspace_id, pin_hash,
                            failed_pin_attempts, locked_until, created_at, updated_at,
                            approved_at, approved_by
                        ) VALUES (?, ?, ?, 'admin', 'approved', ?, ?, 0, NULL, ?, ?, ?, ?)
                        """,
                        (user_id, name, normalized_email, workspace_id, pin_hash, now, now, now, user_id),
                    )
                except sqlite3.IntegrityError as exc:
                    raise AuthDomainError("EMAIL_EXISTS", "An account with this email already exists.") from exc

                conn.execute(
                    """
                    INSERT INTO workspaces (id, owner_user_id, name, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (workspace_id, user_id, f"{name}'s workspace", now),
                )

                self._insert_audit_with_conn(
                    conn,
                    actor_id=user_id,
                    role="admin",
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=workspace_id,
                    action="auth.setup.completed",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": normalized_email, "workspaceId": workspace_id, "clientIp": client_ip},
                )

                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(row)
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def register_user(
        self,
        *,
        name: str,
        email: str,
        pin_hash: str,
        client_ip: Optional[str] = None,
    ) -> Tuple[Dict[str, Any], bool]:
        """
        Atomically registers a new User respecting the current require_approval setting.
        Returns (user_dict, auto_approved).
        """
        now = _utcnow_iso()
        user_id = f"usr_{uuid4().hex}"
        normalized_email = email.strip().lower()

        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                existing = conn.execute("SELECT id FROM users WHERE email = ?", (normalized_email,)).fetchone()
                if existing is not None:
                    raise AuthDomainError("EMAIL_EXISTS", "An account with this email already exists.")

                setting_row = conn.execute("SELECT value FROM app_settings WHERE key = 'require_approval'").fetchone()
                require_approval = True
                if setting_row is not None:
                    require_approval = str(setting_row["value"]).strip().lower() in ("1", "true", "yes", "on")

                auto_approved = not require_approval
                user_status = "approved" if auto_approved else "pending"
                workspace_id = f"ws_{uuid4().hex}" if auto_approved else None
                approved_at = now if auto_approved else None
                approved_by = "auto_approval" if auto_approved else None

                try:
                    conn.execute(
                        """
                        INSERT INTO users (
                            id, name, email, role, status, workspace_id, pin_hash,
                            failed_pin_attempts, locked_until, created_at, updated_at,
                            approved_at, approved_by
                        ) VALUES (?, ?, ?, 'user', ?, ?, ?, 0, NULL, ?, ?, ?, ?)
                        """,
                        (
                            user_id,
                            name,
                            normalized_email,
                            user_status,
                            workspace_id,
                            pin_hash,
                            now,
                            now,
                            approved_at,
                            approved_by,
                        ),
                    )
                except sqlite3.IntegrityError as exc:
                    raise AuthDomainError("EMAIL_EXISTS", "An account with this email already exists.") from exc

                if auto_approved and workspace_id:
                    conn.execute(
                        """
                        INSERT INTO workspaces (id, owner_user_id, name, created_at)
                        VALUES (?, ?, ?, ?)
                        """,
                        (workspace_id, user_id, f"{name}'s workspace", now),
                    )

                self._insert_audit_with_conn(
                    conn,
                    actor_id=user_id,
                    role="user",
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=workspace_id,
                    action="auth.register.approved" if auto_approved else "auth.register.pending",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={
                        "email": normalized_email,
                        "status": user_status,
                        "autoApproved": auto_approved,
                        "clientIp": client_ip,
                    },
                )

                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(row), auto_approved
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def get_user_by_id(self, user_id: str, *, include_pin_hash: bool = False) -> Optional[Dict[str, Any]]:
        cols = f"{AUTH_USER_COLUMNS_JOINED}, u.pin_hash" if include_pin_hash else AUTH_USER_COLUMNS_JOINED
        with self._get_connection() as conn:
            row = conn.execute(
                f"""
                SELECT {cols}
                FROM users u
                LEFT JOIN workspaces w ON w.id = u.workspace_id
                WHERE u.id = ?
                """,
                (user_id,),
            ).fetchone()
            return _row_to_user(row, include_pin_hash=include_pin_hash) if row else None

    def get_user_by_email(self, email: str, *, include_pin_hash: bool = False) -> Optional[Dict[str, Any]]:
        cols = f"{AUTH_USER_COLUMNS_JOINED}, u.pin_hash" if include_pin_hash else AUTH_USER_COLUMNS_JOINED
        norm = email.strip().lower()
        with self._get_connection() as conn:
            row = conn.execute(
                f"""
                SELECT {cols}
                FROM users u
                LEFT JOIN workspaces w ON w.id = u.workspace_id
                WHERE u.email = ?
                """,
                (norm,),
            ).fetchone()
            return _row_to_user(row, include_pin_hash=include_pin_hash) if row else None

    def list_users(
        self,
        *,
        status_filter: Optional[str] = None,
        search: Optional[str] = None,
        page: int = 1,
        page_size: int = 25,
    ) -> Tuple[List[Dict[str, Any]], int]:
        page = max(1, page)
        page_size = max(1, min(100, page_size))
        clauses: List[str] = []
        params: List[Any] = []
        if status_filter:
            norm_filter = _normalize_user_status(status_filter)
            if norm_filter == "rejected":
                # Include any unmigrated legacy 'disabled' rows under Rejected
                clauses.append("u.status IN ('rejected', 'disabled')")
            elif norm_filter in ("pending", "approved"):
                clauses.append("u.status = ?")
                params.append(norm_filter)
        if search and search.strip():
            escaped = _escape_like_sql(search.strip().lower())
            like_val = f"%{escaped}%"
            clauses.append("(LOWER(u.name) LIKE ? ESCAPE '\\' OR LOWER(u.email) LIKE ? ESCAPE '\\')")
            params.extend([like_val, like_val])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        offset = (page - 1) * page_size

        with self._get_connection() as conn:
            total = int(
                conn.execute(f"SELECT COUNT(*) AS cnt FROM users u {where_sql}", tuple(params)).fetchone()["cnt"] or 0
            )
            rows = conn.execute(
                f"""
                SELECT {AUTH_USER_COLUMNS_JOINED}
                FROM users u
                LEFT JOIN workspaces w ON w.id = u.workspace_id
                {where_sql}
                ORDER BY
                    CASE u.status
                        WHEN 'pending' THEN 0
                        WHEN 'approved' THEN 1
                        ELSE 2
                    END,
                    u.created_at DESC
                LIMIT ? OFFSET ?
                """,
                tuple(params) + (page_size, offset),
            ).fetchall()
            users = [_row_to_user(r) for r in rows]
            if users and _table_exists(conn, "pin_reset_tokens"):
                user_ids = [u["id"] for u in users]
                placeholders = ",".join("?" for _ in user_ids)
                now_iso = _utcnow_iso()
                reset_rows = conn.execute(
                    f"""
                    SELECT user_id, status, expires_at
                    FROM pin_reset_tokens
                    WHERE user_id IN ({placeholders})
                      AND status IN ('pending_issue', 'issued')
                    """,
                    tuple(user_ids),
                ).fetchall()
                pending_set = set()
                active_map: Dict[str, str] = {}
                for rr in reset_rows:
                    uid = str(rr["user_id"])
                    st = str(rr["status"])
                    if st == "pending_issue":
                        pending_set.add(uid)
                    elif st == "issued":
                        exp = str(rr["expires_at"] or "")
                        if exp and exp > now_iso:
                            active_map[uid] = exp
                for u in users:
                    uid = u["id"]
                    u["hasPendingPinReset"] = uid in pending_set
                    u["hasActiveResetCode"] = uid in active_map
                    u["pinResetExpiresAt"] = active_map.get(uid)
            return users, total

    def get_user_status_counts(self, *, search: Optional[str] = None) -> Dict[str, int]:
        """Returns global counts for the 3 canonical states (legacy 'disabled' counted under 'rejected')."""
        clauses: List[str] = []
        params: List[Any] = []
        if search and search.strip():
            escaped = _escape_like_sql(search.strip().lower())
            like_val = f"%{escaped}%"
            clauses.append("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\')")
            params.extend([like_val, like_val])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._get_connection() as conn:
            rows = conn.execute(
                f"SELECT status, COUNT(*) AS cnt FROM users {where_sql} GROUP BY status",
                tuple(params),
            ).fetchall()
            waiting = 0
            approved = 0
            rejected = 0
            for r in rows:
                st = _normalize_user_status(r["status"])
                cnt = int(r["cnt"] or 0)
                if st == "pending":
                    waiting += cnt
                elif st == "approved":
                    approved += cnt
                else:
                    rejected += cnt
            reset_requests = 0
            if _table_exists(conn, "pin_reset_tokens"):
                rr = conn.execute(
                    "SELECT COUNT(DISTINCT user_id) AS cnt FROM pin_reset_tokens WHERE status = 'pending_issue'"
                ).fetchone()
                reset_requests = int(rr["cnt"] or 0) if rr else 0
            return {
                "waiting": waiting,
                "approved": approved,
                "rejected": rejected,
                "total": waiting + approved + rejected,
                "resetRequests": reset_requests,
            }

    def _ensure_workspace_with_conn(self, conn: sqlite3.Connection, user_row: sqlite3.Row, now: str) -> str:
        ws_row = conn.execute(
            "SELECT id FROM workspaces WHERE owner_user_id = ?",
            (user_row["id"],),
        ).fetchone()
        if ws_row:
            return str(ws_row["id"])
        existing_ws_id = user_row["workspace_id"]
        ws_id = str(existing_ws_id) if existing_ws_id else f"ws_{uuid4().hex}"
        try:
            conn.execute(
                """
                INSERT INTO workspaces (id, owner_user_id, name, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (ws_id, user_row["id"], f"{user_row['name']}'s workspace", now),
            )
            return ws_id
        except sqlite3.IntegrityError:
            ws_row2 = conn.execute(
                "SELECT id FROM workspaces WHERE owner_user_id = ?",
                (user_row["id"],),
            ).fetchone()
            if ws_row2:
                return str(ws_row2["id"])
            raise

    def approve_user(self, *, user_id: str, actor_id: str, actor_role: str) -> Tuple[Dict[str, Any], bool]:
        """
        Atomically and idempotently approves a waiting, rejected, or legacy-disabled user
        and ensures their isolated workspace exists.
        Returns (user_dict, idempotent_replay).
        """
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                if row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")

                raw_status = str(row["status"])
                cur_status = _normalize_user_status(raw_status)
                if cur_status == "approved":
                    ws_id = self._ensure_workspace_with_conn(conn, row, now)
                    if not row["workspace_id"]:
                        conn.execute(
                            "UPDATE users SET workspace_id = ?, updated_at = ? WHERE id = ?",
                            (ws_id, now, user_id),
                        )
                    updated = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                    conn.execute("COMMIT")
                    return _row_to_user(updated), True

                ws_id = self._ensure_workspace_with_conn(conn, row, now)
                conn.execute(
                    """
                    UPDATE users
                    SET status = 'approved',
                        workspace_id = ?,
                        approved_at = COALESCE(approved_at, ?),
                        approved_by = ?,
                        failed_pin_attempts = 0,
                        locked_until = NULL,
                        admin_locked = 0,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (ws_id, now, actor_id, now, user_id),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=ws_id,
                    action="admin.user.approved",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": row["email"], "workspaceId": ws_id, "previousStatus": cur_status},
                )
                updated = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(updated), False
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def reject_user(self, *, user_id: str, actor_id: str, actor_role: str) -> Tuple[Dict[str, Any], bool]:
        """
        Atomically and idempotently rejects a waiting or approved user.
        Protects against self-rejection lockout and removing the last active admin.
        """
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                if row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")

                raw_status = str(row["status"])
                cur_status = _normalize_user_status(raw_status)
                if cur_status == "rejected":
                    # Normalize unmigrated legacy 'disabled' row in place on touch
                    if raw_status != "rejected":
                        conn.execute(
                            "UPDATE users SET status = 'rejected', updated_at = ? WHERE id = ?",
                            (now, user_id),
                        )
                    updated = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                    conn.execute("COMMIT")
                    return _row_to_user(updated), True

                if user_id == actor_id:
                    raise AuthDomainError("CANNOT_REJECT_SELF", "You cannot reject your own account.")

                if row["role"] == "admin" and cur_status == "approved":
                    active_admins = int(
                        conn.execute(
                            "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
                        ).fetchone()["cnt"]
                        or 0
                    )
                    if active_admins <= 1:
                        raise AuthDomainError("LAST_ADMIN", "You cannot reject the last active admin.")

                conn.execute(
                    "UPDATE users SET status = 'rejected', updated_at = ? WHERE id = ?",
                    (now, user_id),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=row["workspace_id"],
                    action="admin.user.rejected",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": row["email"], "previousStatus": cur_status},
                )
                updated = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(updated), False
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def disable_user(self, *, user_id: str, actor_id: str, actor_role: str) -> Tuple[Dict[str, Any], bool]:
        """Legacy compatibility alias: 'disabled' now maps directly to 'rejected'."""
        return self.reject_user(user_id=user_id, actor_id=actor_id, actor_role=actor_role)

    def enable_user(self, *, user_id: str, actor_id: str, actor_role: str) -> Tuple[Dict[str, Any], bool]:
        """Legacy compatibility alias: re-enabling now maps directly to 'approved'."""
        return self.approve_user(user_id=user_id, actor_id=actor_id, actor_role=actor_role)

    def check_can_delete_user(self, *, user_id: str, actor_id: str) -> Dict[str, Any]:
        """Checks existence, self-delete, and last-admin guards before destructive cleanup."""
        with self._get_connection() as conn:
            row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise AuthDomainError("USER_NOT_FOUND", "User not found.")
            if user_id == actor_id:
                raise AuthDomainError("CANNOT_DELETE_SELF", "You cannot delete your own account.")
            cur_status = _normalize_user_status(row["status"])
            if row["role"] == "admin" and cur_status == "approved":
                active_admins = int(
                    conn.execute(
                        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
                    ).fetchone()["cnt"]
                    or 0
                )
                if active_admins <= 1:
                    raise AuthDomainError("LAST_ADMIN", "You cannot delete the last active admin.")
            return _row_to_user(row)

    def delete_request(self, *, user_id: str, actor_id: str, actor_role: str) -> Dict[str, Any]:
        """
        Atomically deletes a waiting or rejected request record (no active workspace files).
        Avoids retaining personal data (email/name/phone) in the deletion audit log.
        """
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                if row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "Request not found.")
                if user_id == actor_id:
                    raise AuthDomainError("CANNOT_DELETE_SELF", "You cannot delete your own account.")
                cur_status = _normalize_user_status(row["status"])
                if cur_status not in ("pending", "rejected"):
                    raise AuthDomainError(
                        "NOT_A_REQUEST",
                        "Only waiting or rejected requests can be deleted here. Use delete user instead.",
                    )
                ws_id = row["workspace_id"]
                if ws_id:
                    doc_cnt = int(
                        conn.execute(
                            "SELECT COUNT(*) AS cnt FROM documents WHERE workstation_id = ?",
                            (ws_id,),
                        ).fetchone()["cnt"]
                        or 0
                    )
                    if doc_cnt > 0:
                        raise AuthDomainError(
                            "HAS_WORKSPACE_FILES",
                            "This record has workspace files. Use delete user to choose whether to keep or delete those files.",
                        )

                conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=None,
                    action="admin.request.deleted",
                    resource_type="request",
                    resource_id=user_id,
                    metadata={"previousStatus": cur_status, "workspaceAction": "none", "documentCount": 0},
                )
                conn.execute("COMMIT")
                return {
                    "deleted": True,
                    "id": user_id,
                    "kind": "request",
                    "previousStatus": cur_status,
                    "workspaceAction": "none",
                    "workspaceId": None,
                    "documentCount": 0,
                    "deletedDocuments": 0,
                }
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def delete_user_record(
        self,
        *,
        user_id: str,
        actor_id: str,
        actor_role: str,
        workspace_action: str = "keep",
        deleted_documents: int = 0,
    ) -> Dict[str, Any]:
        """
        Atomically deletes a user account with self-delete and last-admin guards.
        Records a minimal audit event with no secrets or personal data retained.
        """
        if workspace_action not in ("keep", "delete"):
            raise AuthDomainError("INVALID_WORKSPACE_ACTION", "Workspace choice must be 'keep' or 'delete'.")

        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                if row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")
                if user_id == actor_id:
                    raise AuthDomainError("CANNOT_DELETE_SELF", "You cannot delete your own account.")

                cur_status = _normalize_user_status(row["status"])
                cur_role = str(row["role"])
                if cur_role == "admin" and cur_status == "approved":
                    active_admins = int(
                        conn.execute(
                            "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
                        ).fetchone()["cnt"]
                        or 0
                    )
                    if active_admins <= 1:
                        raise AuthDomainError("LAST_ADMIN", "You cannot delete the last active admin.")

                ws_id = row["workspace_id"]
                remaining_docs = 0
                if ws_id:
                    remaining_docs = int(
                        conn.execute(
                            "SELECT COUNT(*) AS cnt FROM documents WHERE workstation_id = ?",
                            (ws_id,),
                        ).fetchone()["cnt"]
                        or 0
                    )

                effective_ws_action = "none"
                if ws_id or deleted_documents > 0:
                    effective_ws_action = "deleted" if workspace_action == "delete" else "kept"

                total_doc_count = deleted_documents if workspace_action == "delete" else remaining_docs

                conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=None,
                    action="admin.user.deleted",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={
                        "previousRole": cur_role,
                        "previousStatus": cur_status,
                        "workspaceAction": effective_ws_action,
                        "documentCount": total_doc_count,
                    },
                )
                conn.execute("COMMIT")
                return {
                    "deleted": True,
                    "id": user_id,
                    "kind": "user",
                    "previousStatus": cur_status,
                    "workspaceAction": effective_ws_action,
                    "workspaceId": ws_id,
                    "documentCount": total_doc_count,
                    "deletedDocuments": deleted_documents,
                }
            except Exception:
                conn.execute("ROLLBACK")
                raise

    def check_can_delete_own_account(self, *, user_id: str) -> Dict[str, Any]:
        """Checks existence and last-admin guard before a user deletes their own account."""
        with self._get_connection() as conn:
            row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise AuthDomainError("USER_NOT_FOUND", "Account not found.")
            cur_status = _normalize_user_status(row["status"])
            if row["role"] == "admin" and cur_status == "approved":
                active_admins = int(
                    conn.execute(
                        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
                    ).fetchone()["cnt"]
                    or 0
                )
                if active_admins <= 1:
                    raise AuthDomainError(
                        "LAST_ADMIN",
                        "You are the last active admin. Promote another admin before deleting your account.",
                    )
            return _row_to_user(row)

    def delete_own_account_record(
        self,
        *,
        user_id: str,
        deleted_documents: int = 0,
    ) -> Dict[str, Any]:
        """
        Atomically deletes the caller's own account with last-admin protection.
        Preserves the audit log with a minimal, PII-free `user.self_delete` event.
        """
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                if row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "Account not found.")

                cur_status = _normalize_user_status(row["status"])
                cur_role = str(row["role"])
                if cur_role == "admin" and cur_status == "approved":
                    active_admins = int(
                        conn.execute(
                            "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
                        ).fetchone()["cnt"]
                        or 0
                    )
                    if active_admins <= 1:
                        raise AuthDomainError(
                            "LAST_ADMIN",
                            "You are the last active admin. Promote another admin before deleting your account.",
                        )

                ws_id = row["workspace_id"]
                conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
                self._insert_audit_with_conn(
                    conn,
                    actor_id=user_id,
                    role=cur_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=None,
                    action="user.self_delete",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={
                        "previousRole": cur_role,
                        "previousStatus": cur_status,
                        "workspaceAction": "deleted" if ws_id or deleted_documents > 0 else "none",
                        "deletedDocuments": deleted_documents,
                    },
                )
                conn.execute("COMMIT")
                return {
                    "deleted": True,
                    "id": user_id,
                    "kind": "user",
                    "previousStatus": cur_status,
                    "workspaceAction": "deleted" if ws_id or deleted_documents > 0 else "none",
                    "workspaceId": ws_id,
                    "deletedDocuments": deleted_documents,
                }
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def set_user_role(
        self,
        *,
        user_id: str,
        role: str,
        actor_id: str,
        actor_role: str,
    ) -> Tuple[Dict[str, Any], bool]:
        """
        Atomically updates a user's role ('admin' | 'user') with self-demotion and last-admin guards.
        Returns (user_dict, idempotent_replay).
        """
        target_role = (role or "").strip().lower()
        if target_role not in ("admin", "user"):
            raise AuthDomainError("INVALID_ROLE", "Role must be 'admin' or 'user'.")

        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                if row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")

                cur_role = str(row["role"])
                cur_status = str(row["status"])
                if cur_role == target_role:
                    conn.execute("COMMIT")
                    return _row_to_user(row), True

                if target_role == "admin" and cur_status != "approved":
                    raise AuthDomainError(
                        "INVALID_TRANSITION",
                        "Only approved users can be made admin.",
                    )

                if cur_role == "admin" and target_role == "user":
                    if user_id == actor_id:
                        raise AuthDomainError("CANNOT_DEMOTE_SELF", "You cannot remove your own admin access.")
                    active_admins = int(
                        conn.execute(
                            "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
                        ).fetchone()["cnt"]
                        or 0
                    )
                    if cur_status == "approved" and active_admins <= 1:
                        raise AuthDomainError("LAST_ADMIN", "Cannot remove the last active admin.")

                conn.execute(
                    "UPDATE users SET role = ?, updated_at = ? WHERE id = ?",
                    (target_role, now, user_id),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=row["workspace_id"],
                    action="admin.user.role_changed",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": row["email"], "previousRole": cur_role, "newRole": target_role},
                )
                updated = conn.execute(f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?", (user_id,)).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(updated), False
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def record_pin_failure(self, user_id: str, max_attempts: int = _PIN_LOCKOUT_THRESHOLD) -> Dict[str, Any]:
        """Increments failed PIN attempts and applies exponential backoff lockout after threshold."""
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(
                    "SELECT failed_pin_attempts, locked_until FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                if row is None:
                    conn.execute("COMMIT")
                    return {"attempts": 0, "lockedUntil": None, "retryAfterSeconds": 0}

                attempts = int(row["failed_pin_attempts"] or 0) + 1
                locked_until_str: Optional[str] = row["locked_until"]
                retry_after = 0
                if attempts >= max_attempts:
                    tier_idx = min(attempts - max_attempts, len(_PIN_BACKOFF_SECONDS) - 1)
                    retry_after = _PIN_BACKOFF_SECONDS[tier_idx]
                    locked_until_str = (now_dt + timedelta(seconds=retry_after)).isoformat()

                conn.execute(
                    """
                    UPDATE users
                    SET failed_pin_attempts = ?, locked_until = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (attempts, locked_until_str, now, user_id),
                )
                conn.execute("COMMIT")
                return {
                    "attempts": attempts,
                    "lockedUntil": locked_until_str,
                    "retryAfterSeconds": retry_after,
                }
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def get_user_lock_remaining_seconds(self, user: Dict[str, Any]) -> int:
        locked_dt = _parse_iso(user.get("lockedUntil"))
        if locked_dt is None:
            return 0
        remaining = int((locked_dt - datetime.now(timezone.utc)).total_seconds())
        return max(0, remaining)

    def record_login_success(self, user_id: str) -> None:
        now = _utcnow_iso()

        def _op(conn: sqlite3.Connection) -> None:
            conn.execute(
                """
                UPDATE users
                SET failed_pin_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (now, now, user_id),
            )

        self._run_write_tx("record_login_success", _op)

    def update_user_pin(self, user_id: str, new_pin_hash: str) -> None:
        now = _utcnow_iso()

        def _op(conn: sqlite3.Connection) -> None:
            conn.execute(
                """
                UPDATE users
                SET pin_hash = ?, failed_pin_attempts = 0, locked_until = NULL, updated_at = ?
                WHERE id = ?
                """,
                (new_pin_hash, now, user_id),
            )

        self._run_write_tx("update_user_pin", _op)

    def create_pin_reset_request(
        self,
        *,
        email: str,
        client_ip: Optional[str] = None,
    ) -> Optional[str]:
        """
        Creates a pending PIN reset request for an approved user.
        Returns the user_id if a new request was created, or None silently otherwise
        so callers never leak whether an account exists.
        """
        norm_email = email.strip().lower()
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    "SELECT id, role, status, workspace_id FROM users WHERE email = ?",
                    (norm_email,),
                ).fetchone()
                if user_row is None or _normalize_user_status(user_row["status"]) != "approved":
                    conn.execute("COMMIT")
                    return None
                user_id = str(user_row["id"])
                existing = conn.execute(
                    "SELECT id FROM pin_reset_tokens WHERE user_id = ? AND status = 'pending_issue' LIMIT 1",
                    (user_id,),
                ).fetchone()
                if existing is not None:
                    conn.execute("COMMIT")
                    return user_id
                req_id = f"prt_{uuid4().hex}"
                conn.execute(
                    """
                    INSERT INTO pin_reset_tokens (
                        id, user_id, token_hash, source, status,
                        requested_at, failed_attempts, request_ip
                    ) VALUES (?, ?, ?, 'user_request', 'pending_issue', ?, 0, ?)
                    """,
                    (req_id, user_id, f"pending:{req_id}", now, client_ip),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=user_id,
                    role=str(user_row["role"]),
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=user_row["workspace_id"],
                    action="auth.pin.reset.requested",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"clientIp": client_ip},
                )
                conn.execute("COMMIT")
                return user_id
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def issue_pin_reset_token(
        self,
        *,
        user_id: str,
        token_hash: str,
        expires_at: str,
        actor_id: str,
        actor_role: str,
    ) -> Dict[str, Any]:
        """
        Atomically revokes any prior pending/issued reset tokens for the user
        and stores a new single-use hashed token.
        """
        now = _utcnow_iso()
        tok_id = f"prt_{uuid4().hex}"
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                if user_row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")
                if _normalize_user_status(user_row["status"]) != "approved":
                    raise AuthDomainError(
                        "USER_NOT_APPROVED",
                        "Approve this account before issuing a PIN reset code.",
                    )
                conn.execute(
                    """
                    UPDATE pin_reset_tokens
                    SET status = 'revoked'
                    WHERE user_id = ? AND status IN ('pending_issue', 'issued')
                    """,
                    (user_id,),
                )
                conn.execute(
                    """
                    INSERT INTO pin_reset_tokens (
                        id, user_id, token_hash, source, status,
                        requested_at, issued_by, issued_at, expires_at, failed_attempts
                    ) VALUES (?, ?, ?, 'admin_issue', 'issued', ?, ?, ?, ?, 0)
                    """,
                    (tok_id, user_id, token_hash, now, actor_id, now, expires_at),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=user_row["workspace_id"],
                    action="admin.user.pin_reset_issued",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": user_row["email"], "name": user_row["name"], "expiresAt": expires_at},
                )
                conn.execute("COMMIT")
                return {
                    "userId": user_id,
                    "email": str(user_row["email"]),
                    "name": str(user_row["name"]),
                    "expiresAt": expires_at,
                }
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def cancel_pin_reset_request(
        self,
        *,
        user_id: str,
        actor_id: str,
        actor_role: str,
    ) -> bool:
        """Revokes any pending reset request or active issued reset code for a user."""
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    "SELECT id, name, email, workspace_id FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                if user_row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")
                cur = conn.execute(
                    """
                    UPDATE pin_reset_tokens
                    SET status = 'revoked'
                    WHERE user_id = ? AND status IN ('pending_issue', 'issued')
                    """,
                    (user_id,),
                )
                changed = cur.rowcount > 0
                if changed:
                    self._insert_audit_with_conn(
                        conn,
                        actor_id=actor_id,
                        role=actor_role,
                        organization_id="pdfpack_engineering_vault",
                        workstation_id=user_row["workspace_id"],
                        action="admin.user.pin_reset_cancelled",
                        resource_type="user",
                        resource_id=user_id,
                        metadata={"email": user_row["email"], "name": user_row["name"]},
                    )
                conn.execute("COMMIT")
                return changed
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def lock_user_account(
        self,
        *,
        user_id: str,
        actor_id: str,
        actor_role: str,
    ) -> Tuple[Dict[str, Any], bool]:
        """
        Atomically and idempotently locks an approved user until an admin unlocks them.
        Protects against self-lockout and locking the last active unlocked admin.
        Returns (user_dict, idempotent_replay).
        """
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                if user_row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")

                cur_status = _normalize_user_status(user_row["status"])
                if cur_status != "approved":
                    raise AuthDomainError(
                        "INVALID_TRANSITION",
                        "Only approved users can be locked.",
                    )

                if bool(user_row["admin_locked"]):
                    existing = conn.execute(
                        f"""
                        SELECT {AUTH_USER_COLUMNS_JOINED}
                        FROM users u
                        LEFT JOIN workspaces w ON w.id = u.workspace_id
                        WHERE u.id = ?
                        """,
                        (user_id,),
                    ).fetchone()
                    conn.execute("COMMIT")
                    return _row_to_user(existing), True

                if user_id == actor_id:
                    raise AuthDomainError("CANNOT_LOCK_SELF", "You cannot lock your own account.")

                if user_row["role"] == "admin":
                    active_admins = int(
                        conn.execute(
                            """
                            SELECT COUNT(*) AS cnt FROM users
                            WHERE role = 'admin'
                              AND status = 'approved'
                              AND COALESCE(admin_locked, 0) = 0
                            """
                        ).fetchone()["cnt"]
                        or 0
                    )
                    if active_admins <= 1:
                        raise AuthDomainError("LAST_ADMIN", "You cannot lock the last active admin.")

                conn.execute(
                    """
                    UPDATE users
                    SET admin_locked = 1, updated_at = ?
                    WHERE id = ?
                    """,
                    (now, user_id),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=user_row["workspace_id"],
                    action="admin.user.locked",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": user_row["email"], "name": user_row["name"]},
                )
                updated = conn.execute(
                    f"""
                    SELECT {AUTH_USER_COLUMNS_JOINED}
                    FROM users u
                    LEFT JOIN workspaces w ON w.id = u.workspace_id
                    WHERE u.id = ?
                    """,
                    (user_id,),
                ).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(updated), False
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def unlock_user_account(
        self,
        *,
        user_id: str,
        actor_id: str,
        actor_role: str,
    ) -> Dict[str, Any]:
        """Clears admin lock, failed PIN attempt counter, and lockout timer for a user."""
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    f"SELECT {AUTH_USER_COLUMNS} FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                if user_row is None:
                    raise AuthDomainError("USER_NOT_FOUND", "User not found.")
                conn.execute(
                    """
                    UPDATE users
                    SET admin_locked = 0, failed_pin_attempts = 0, locked_until = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (now, user_id),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=user_row["workspace_id"],
                    action="admin.user.unlocked",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": user_row["email"], "name": user_row["name"]},
                )
                updated = conn.execute(
                    f"""
                    SELECT {AUTH_USER_COLUMNS_JOINED}
                    FROM users u
                    LEFT JOIN workspaces w ON w.id = u.workspace_id
                    WHERE u.id = ?
                    """,
                    (user_id,),
                ).fetchone()
                conn.execute("COMMIT")
                return _row_to_user(updated)
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def complete_pin_reset(
        self,
        *,
        email: str,
        token_hash: str,
        new_pin_hash: str,
        client_ip: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Atomically verifies a single-use reset code, updates the user's PIN hash,
        clears any lockout, and marks the token as used.
        Auto-revokes an active token after 5 failed attempts.
        """
        norm_email = email.strip().lower()
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    "SELECT id, role, status, email, workspace_id FROM users WHERE email = ?",
                    (norm_email,),
                ).fetchone()
                if user_row is None or _normalize_user_status(user_row["status"]) != "approved":
                    raise AuthDomainError("INVALID_RESET_CODE", "That reset code is invalid or expired.")

                user_id = str(user_row["id"])
                tok_row = conn.execute(
                    """
                    SELECT id, token_hash, expires_at, failed_attempts
                    FROM pin_reset_tokens
                    WHERE user_id = ? AND status = 'issued'
                    ORDER BY issued_at DESC
                    LIMIT 1
                    """,
                    (user_id,),
                ).fetchone()
                if tok_row is None:
                    self._insert_audit_with_conn(
                        conn,
                        actor_id=user_id,
                        role=str(user_row["role"]),
                        organization_id="pdfpack_engineering_vault",
                        workstation_id=user_row["workspace_id"],
                        action="auth.pin.reset.failed",
                        resource_type="user",
                        resource_id=user_id,
                        metadata={"reason": "no_active_token", "clientIp": client_ip},
                    )
                    conn.execute("COMMIT")
                    raise AuthDomainError("INVALID_RESET_CODE", "That reset code is invalid or expired.")

                exp_dt = _parse_iso(tok_row["expires_at"])
                if exp_dt is None or exp_dt <= datetime.now(timezone.utc):
                    conn.execute(
                        "UPDATE pin_reset_tokens SET status = 'expired' WHERE id = ?",
                        (tok_row["id"],),
                    )
                    self._insert_audit_with_conn(
                        conn,
                        actor_id=user_id,
                        role=str(user_row["role"]),
                        organization_id="pdfpack_engineering_vault",
                        workstation_id=user_row["workspace_id"],
                        action="auth.pin.reset.failed",
                        resource_type="user",
                        resource_id=user_id,
                        metadata={"reason": "expired", "clientIp": client_ip},
                    )
                    conn.execute("COMMIT")
                    raise AuthDomainError("RESET_CODE_EXPIRED", "That reset code has expired. Ask an admin for a new one.")

                if not hmac.compare_digest(str(tok_row["token_hash"]), token_hash):
                    attempts = int(tok_row["failed_attempts"] or 0) + 1
                    new_status = "revoked" if attempts >= _PIN_LOCKOUT_THRESHOLD else "issued"
                    conn.execute(
                        "UPDATE pin_reset_tokens SET failed_attempts = ?, status = ? WHERE id = ?",
                        (attempts, new_status, tok_row["id"]),
                    )
                    self._insert_audit_with_conn(
                        conn,
                        actor_id=user_id,
                        role=str(user_row["role"]),
                        organization_id="pdfpack_engineering_vault",
                        workstation_id=user_row["workspace_id"],
                        action="auth.pin.reset.failed",
                        resource_type="user",
                        resource_id=user_id,
                        metadata={"reason": "mismatch", "attempts": attempts, "clientIp": client_ip},
                    )
                    conn.execute("COMMIT")
                    if new_status == "revoked":
                        raise AuthDomainError(
                            "RESET_CODE_REVOKED",
                            "Too many wrong attempts. That reset code was cancelled. Ask an admin for a new one.",
                        )
                    raise AuthDomainError("INVALID_RESET_CODE", "That reset code is invalid or expired.")

                conn.execute(
                    """
                    UPDATE users
                    SET pin_hash = ?, failed_pin_attempts = 0, locked_until = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (new_pin_hash, now, user_id),
                )
                conn.execute(
                    "UPDATE pin_reset_tokens SET status = 'used', used_at = ? WHERE id = ?",
                    (now, tok_row["id"]),
                )
                # Revoke any other lingering pending requests for this user.
                conn.execute(
                    """
                    UPDATE pin_reset_tokens
                    SET status = 'revoked'
                    WHERE user_id = ? AND id != ? AND status IN ('pending_issue', 'issued')
                    """,
                    (user_id, tok_row["id"]),
                )
                self._insert_audit_with_conn(
                    conn,
                    actor_id=user_id,
                    role=str(user_row["role"]),
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=user_row["workspace_id"],
                    action="auth.pin.reset.completed",
                    resource_type="user",
                    resource_id=user_id,
                    metadata={"email": norm_email, "clientIp": client_ip},
                )
                conn.execute("COMMIT")
                return {
                    "userId": user_id,
                    "email": norm_email,
                    "role": str(user_row["role"]),
                }
            except AuthDomainError:
                raise
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def get_workspace_info(self, workspace_id: Optional[str]) -> Optional[Dict[str, Any]]:
        if not workspace_id:
            return None
        with self._get_connection() as conn:
            has_docs = _table_exists(conn, "documents")
            if has_docs:
                row = conn.execute(
                    """
                    SELECT w.name, w.created_at, COUNT(d.id) AS document_count
                    FROM workspaces w
                    LEFT JOIN documents d ON d.workstation_id = w.id
                    WHERE w.id = ?
                    GROUP BY w.id
                    """,
                    (workspace_id,),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT w.name, w.created_at, 0 AS document_count FROM workspaces w WHERE w.id = ?",
                    (workspace_id,),
                ).fetchone()
            if row is None:
                return None
            return {
                "name": str(row["name"]),
                "documentCount": int(row["document_count"] or 0),
                "createdAt": row["created_at"],
            }

    def update_account_profile(
        self,
        user_id: str,
        *,
        name: Optional[str] = None,
        workspace_name: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Atomically updates the authenticated user's display name and/or owned workspace name."""
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                user_row = conn.execute(
                    "SELECT id, workspace_id FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                if user_row is None:
                    conn.rollback()
                    raise AuthDomainError("USER_NOT_FOUND", "Account not found.")

                if name is not None:
                    conn.execute(
                        "UPDATE users SET name = ?, updated_at = ? WHERE id = ?",
                        (name, now, user_id),
                    )
                if workspace_name is not None:
                    ws_id = user_row["workspace_id"]
                    if not ws_id:
                        conn.rollback()
                        raise AuthDomainError("WORKSPACE_NOT_FOUND", "No workspace is linked to this account.")
                    cur = conn.execute(
                        "UPDATE workspaces SET name = ? WHERE id = ? AND owner_user_id = ?",
                        (workspace_name, ws_id, user_id),
                    )
                    if cur.rowcount == 0:
                        conn.rollback()
                        raise AuthDomainError("WORKSPACE_NOT_FOUND", "Workspace not found for this account.")
                conn.commit()
            except Exception:
                if conn.in_transaction:
                    conn.rollback()
                raise
            finally:
                conn.close()

        updated = self.get_user_by_id(user_id)
        if not updated:
            raise AuthDomainError("USER_NOT_FOUND", "Account not found.")
        return updated

    # ---- Admin Workspaces & Audit Logs ----

    def list_workspaces_summary(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            rows = conn.execute(
                """
                SELECT
                    w.id AS workspace_id,
                    w.name AS workspace_name,
                    w.owner_user_id,
                    w.created_at,
                    u.name AS owner_name,
                    u.email AS owner_email,
                    u.role AS owner_role,
                    u.status AS owner_status,
                    COUNT(d.id) AS document_count
                FROM workspaces w
                JOIN users u ON u.id = w.owner_user_id
                LEFT JOIN documents d ON d.workstation_id = w.id
                GROUP BY w.id
                ORDER BY w.created_at DESC
                """
            ).fetchall()
            return [
                {
                    "id": r["workspace_id"],
                    "name": r["workspace_name"],
                    "ownerUserId": r["owner_user_id"],
                    "ownerName": r["owner_name"],
                    "ownerEmail": r["owner_email"],
                    "ownerRole": r["owner_role"],
                    "ownerStatus": _normalize_user_status(r["owner_status"]),
                    "documentCount": int(r["document_count"] or 0),
                    "createdAt": r["created_at"],
                }
                for r in rows
            ]

    def check_can_delete_workspace(self, *, workspace_id: str, actor_id: str) -> Dict[str, Any]:
        """Checks existence and blocks deleting an active admin's or current admin's workspace."""
        with self._get_connection() as conn:
            row = conn.execute(
                """
                SELECT w.id, w.name, w.owner_user_id, u.role AS owner_role, u.status AS owner_status
                FROM workspaces w
                LEFT JOIN users u ON u.id = w.owner_user_id
                WHERE w.id = ?
                """,
                (workspace_id,),
            ).fetchone()
            if row is None:
                raise AuthDomainError("WORKSPACE_NOT_FOUND", "Workspace not found.")
            owner_id = row["owner_user_id"]
            owner_role = str(row["owner_role"] or "user")
            owner_status = _normalize_user_status(row["owner_status"])
            if owner_id == actor_id:
                raise AuthDomainError("CANNOT_DELETE_OWN_WORKSPACE", "You cannot delete your own workspace.")
            if owner_role == "admin" and owner_status == "approved":
                raise AuthDomainError(
                    "CANNOT_DELETE_ADMIN_WORKSPACE",
                    "You cannot delete an active admin's workspace.",
                )
            doc_cnt = int(
                conn.execute(
                    "SELECT COUNT(*) AS cnt FROM documents WHERE workstation_id = ?",
                    (workspace_id,),
                ).fetchone()["cnt"]
                or 0
            )
            return {
                "id": str(row["id"]),
                "name": str(row["name"]),
                "ownerUserId": owner_id,
                "ownerRole": owner_role,
                "ownerStatus": owner_status,
                "documentCount": doc_cnt,
            }

    def delete_workspace_record(
        self,
        *,
        workspace_id: str,
        actor_id: str,
        actor_role: str,
        deleted_documents: int = 0,
    ) -> Dict[str, Any]:
        """
        Atomically deletes a workspace record and detaches any owning user's workspace_id.
        Blocks deleting an active admin's or the acting admin's workspace.
        """
        now = _utcnow_iso()
        with self._write_lock:
            conn = self._begin_immediate_tx()
            try:
                row = conn.execute(
                    """
                    SELECT w.id, w.name, w.owner_user_id, u.role AS owner_role, u.status AS owner_status
                    FROM workspaces w
                    LEFT JOIN users u ON u.id = w.owner_user_id
                    WHERE w.id = ?
                    """,
                    (workspace_id,),
                ).fetchone()
                if row is None:
                    raise AuthDomainError("WORKSPACE_NOT_FOUND", "Workspace not found.")
                owner_id = row["owner_user_id"]
                owner_role = str(row["owner_role"] or "user")
                owner_status = _normalize_user_status(row["owner_status"])
                if owner_id == actor_id:
                    raise AuthDomainError("CANNOT_DELETE_OWN_WORKSPACE", "You cannot delete your own workspace.")
                if owner_role == "admin" and owner_status == "approved":
                    raise AuthDomainError(
                        "CANNOT_DELETE_ADMIN_WORKSPACE",
                        "You cannot delete an active admin's workspace.",
                    )

                remaining_docs = int(
                    conn.execute(
                        "SELECT COUNT(*) AS cnt FROM documents WHERE workstation_id = ?",
                        (workspace_id,),
                    ).fetchone()["cnt"]
                    or 0
                )
                total_doc_count = deleted_documents if deleted_documents > remaining_docs else remaining_docs

                conn.execute(
                    "UPDATE users SET workspace_id = NULL, updated_at = ? WHERE workspace_id = ?",
                    (now, workspace_id),
                )
                conn.execute("DELETE FROM workspaces WHERE id = ?", (workspace_id,))
                self._insert_audit_with_conn(
                    conn,
                    actor_id=actor_id,
                    role=actor_role,
                    organization_id="pdfpack_engineering_vault",
                    workstation_id=None,
                    action="admin.workspace.deleted",
                    resource_type="workspace",
                    resource_id=workspace_id,
                    metadata={
                        "ownerRole": owner_role,
                        "ownerStatus": owner_status,
                        "workspaceAction": "deleted",
                        "documentCount": total_doc_count,
                    },
                )
                conn.execute("COMMIT")
                return {
                    "deleted": True,
                    "id": workspace_id,
                    "kind": "workspace",
                    "previousStatus": owner_status,
                    "workspaceAction": "deleted",
                    "workspaceId": workspace_id,
                    "documentCount": total_doc_count,
                    "deletedDocuments": deleted_documents,
                }
            except Exception:
                conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    def _build_audit_where(
        self,
        *,
        action: Optional[str] = None,
        area: Optional[str] = None,
        actor_id: Optional[str] = None,
    ) -> Tuple[str, List[Any], str, List[Any]]:
        """
        Builds (base_where_sql, base_params, full_where_sql, full_params).
        base_where excludes the area/action filter so facet counts reconcile with All.
        Free-text search is applied strictly over resolved visible fields (never raw metadata).
        """
        base_clauses: List[str] = []
        base_params: List[Any] = []

        if actor_id and actor_id.strip():
            base_clauses.append("a.actor_id = ?")
            base_params.append(actor_id.strip())

        full_clauses = list(base_clauses)
        full_params = list(base_params)

        if area and area.strip() and area.strip().lower() != "all":
            area_sql, area_params = _audit_area_sql_clause(area)
            if area_sql:
                full_clauses.append(area_sql)
                full_params.extend(area_params)
        elif action and action.strip():
            tokens = [t.strip().lower() for t in action.split(",") if t.strip()][:10]
            if len(tokens) == 1:
                escaped = _escape_like_sql(tokens[0])
                full_clauses.append("LOWER(a.action) LIKE ? ESCAPE '\\'")
                full_params.append(f"%{escaped}%")
            elif tokens:
                or_parts = []
                for tok in tokens:
                    escaped = _escape_like_sql(tok)
                    or_parts.append("LOWER(a.action) LIKE ? ESCAPE '\\'")
                    full_params.append(f"%{escaped}%")
                full_clauses.append(f"({' OR '.join(or_parts)})")

        base_where_sql = f"WHERE {' AND '.join(base_clauses)}" if base_clauses else ""
        full_where_sql = f"WHERE {' AND '.join(full_clauses)}" if full_clauses else ""
        return base_where_sql, base_params, full_where_sql, full_params

    @staticmethod
    def _matches_area_or_action(action_value: str, *, area: Optional[str], action: Optional[str]) -> bool:
        if area and area.strip() and area.strip().lower() != "all":
            return audit_area_for_action(action_value) == area.strip().lower()
        if action and action.strip():
            a_low = (action_value or "").lower()
            tokens = [t.strip().lower() for t in action.split(",") if t.strip()][:10]
            return any(tok in a_low for tok in tokens) if tokens else True
        return True

    def _enrich_audit_rows(
        self,
        conn: sqlite3.Connection,
        rows: List[sqlite3.Row],
        *,
        has_docs: bool,
    ) -> List[Tuple[Dict[str, Any], Optional[str], Optional[str]]]:
        """Batch-resolves user, workspace, and document display names without N+1 queries."""
        user_ids = {
            str(uid)
            for r in rows
            for uid in (r["actor_id"], r["resource_id"])
            if uid and str(uid) not in ("anonymous", "system")
        }
        ws_ids = {
            str(wid)
            for r in rows
            for wid in (r["workstation_id"], r["resource_id"])
            if wid and str(wid).startswith("ws_")
        }
        doc_ids = {
            str(r["resource_id"])
            for r in rows
            if r["resource_id"] and str(r["resource_type"] or "").lower() == "document"
        }

        user_lookup: Dict[str, Dict[str, str]] = {}
        if user_ids:
            placeholders = ",".join("?" for _ in user_ids)
            for urow in conn.execute(
                f"SELECT id, name, email FROM users WHERE id IN ({placeholders})",
                tuple(user_ids),
            ).fetchall():
                user_lookup[str(urow["id"])] = {
                    "name": str(urow["name"]),
                    "email": str(urow["email"]),
                }

        ws_lookup: Dict[str, str] = {}
        if ws_ids:
            placeholders = ",".join("?" for _ in ws_ids)
            for wrow in conn.execute(
                f"SELECT id, name FROM workspaces WHERE id IN ({placeholders})",
                tuple(ws_ids),
            ).fetchall():
                ws_lookup[str(wrow["id"])] = str(wrow["name"])

        doc_lookup: Dict[str, str] = {}
        if has_docs and doc_ids:
            placeholders = ",".join("?" for _ in doc_ids)
            for drow in conn.execute(
                f"SELECT id, original_filename FROM documents WHERE id IN ({placeholders})",
                tuple(doc_ids),
            ).fetchall():
                if drow["original_filename"]:
                    doc_lookup[str(drow["id"])] = str(drow["original_filename"])

        enriched: List[Tuple[Dict[str, Any], Optional[str], Optional[str]]] = []
        for r in rows:
            try:
                meta = json.loads(r["metadata"]) if r["metadata"] else {}
            except Exception:
                meta = {}
            safe_meta = _sanitize_audit_metadata(meta)

            actor_id_str = str(r["actor_id"] or "")
            res_id_str = str(r["resource_id"]) if r["resource_id"] else None
            ws_id_str = str(r["workstation_id"]) if r["workstation_id"] else None
            res_type_str = str(r["resource_type"] or "").lower()

            actor_info = user_lookup.get(actor_id_str)
            actor_name: Optional[str] = actor_info["name"] if actor_info else None
            actor_email: Optional[str] = actor_info["email"] if actor_info else None

            doc_filename: Optional[str] = None
            if res_type_str == "document":
                meta_fn = safe_meta.get("filename")
                if isinstance(meta_fn, str) and meta_fn.strip():
                    doc_filename = meta_fn.strip()
                elif res_id_str:
                    doc_filename = doc_lookup.get(res_id_str)

            target_name: Optional[str] = None
            target_email: Optional[str] = None
            if res_id_str and res_id_str != actor_id_str:
                if res_type_str in ("workspace", "vault"):
                    target_name = ws_lookup.get(res_id_str)
                elif res_type_str == "document":
                    target_name = doc_filename
                else:
                    target_info = user_lookup.get(res_id_str)
                    if target_info:
                        target_name = target_info["name"]
                        target_email = target_info["email"]
                    else:
                        target_name = ws_lookup.get(res_id_str)

            workspace_name: Optional[str] = None
            if ws_id_str and ws_id_str in ws_lookup:
                workspace_name = ws_lookup[ws_id_str]
            elif res_id_str and res_id_str in ws_lookup:
                workspace_name = ws_lookup[res_id_str]

            enriched.append(
                (
                    {
                        "id": r["id"],
                        "actorId": r["actor_id"],
                        "actorName": actor_name,
                        "actorEmail": actor_email,
                        "role": r["role"],
                        "organizationId": r["organization_id"],
                        "workspaceId": r["workstation_id"],
                        "workspaceName": workspace_name,
                        "action": r["action"],
                        "resourceType": r["resource_type"],
                        "resourceId": r["resource_id"],
                        "targetName": target_name,
                        "metadata": safe_meta,
                        "createdAt": r["created_at"],
                    },
                    doc_filename,
                    target_email,
                )
            )
        return enriched

    def list_audit_logs_page(
        self,
        *,
        action: Optional[str] = None,
        area: Optional[str] = None,
        actor_id: Optional[str] = None,
        search: Optional[str] = None,
        page: int = 1,
        page_size: int = 50,
        tz_offset_minutes: Optional[int] = None,
    ) -> Dict[str, Any]:
        page = max(1, page)
        page_size = max(1, min(100, page_size))
        offset = (page - 1) * page_size
        norm_query = _normalize_search_text(search or "")
        tokens = [t for t in norm_query.split() if t][:10]

        with self._get_connection() as conn:
            has_docs = _table_exists(conn, "documents")
            base_where_sql, base_params, full_where_sql, full_params = self._build_audit_where(
                action=action,
                area=area,
                actor_id=actor_id,
            )

            # Empty search keeps fast SQL pagination and aggregation.
            if not tokens:
                facets: Dict[str, int] = {
                    "all": 0,
                    "auth": 0,
                    "users": 0,
                    "documents": 0,
                    "workspaces": 0,
                    "admin": 0,
                }
                for frow in conn.execute(
                    f"SELECT a.action, COUNT(*) AS cnt FROM audit_logs a {base_where_sql} GROUP BY a.action",
                    tuple(base_params),
                ).fetchall():
                    cnt = int(frow["cnt"] or 0)
                    bucket = audit_area_for_action(str(frow["action"] or ""))
                    facets[bucket] = facets.get(bucket, 0) + cnt
                    facets["all"] += cnt

                total = int(
                    conn.execute(
                        f"SELECT COUNT(*) AS cnt FROM audit_logs a {full_where_sql}",
                        tuple(full_params),
                    ).fetchone()["cnt"]
                    or 0
                )

                day_counts: Dict[str, int] = {}
                for drow in conn.execute(
                    f"SELECT a.created_at FROM audit_logs a {full_where_sql}",
                    tuple(full_params),
                ).fetchall():
                    dkey = _format_local_day_key(str(drow["created_at"] or ""), tz_offset_minutes)
                    day_counts[dkey] = day_counts.get(dkey, 0) + 1

                rows = conn.execute(
                    f"""
                    SELECT a.id, a.actor_id, a.role, a.organization_id, a.workstation_id,
                           a.action, a.resource_type, a.resource_id, a.metadata, a.created_at
                    FROM audit_logs a
                    {full_where_sql}
                    ORDER BY a.created_at DESC
                    LIMIT ? OFFSET ?
                    """,
                    tuple(full_params) + (page_size, offset),
                ).fetchall()
                out = [entry for entry, _, _ in self._enrich_audit_rows(conn, rows, has_docs=has_docs)]
                return {
                    "data": out,
                    "total": total,
                    "facets": facets,
                    "dayCounts": day_counts,
                }

            # Free-text search matches strictly over resolved visible meaningful fields
            # (never raw metadata / previousStatus / hidden IDs) and ranks exact phrase matches first.
            base_rows = conn.execute(
                f"""
                SELECT a.id, a.actor_id, a.role, a.organization_id, a.workstation_id,
                       a.action, a.resource_type, a.resource_id, a.metadata, a.created_at
                FROM audit_logs a
                {base_where_sql}
                ORDER BY a.created_at DESC
                """,
                tuple(base_params),
            ).fetchall()
            enriched_all = self._enrich_audit_rows(conn, base_rows, has_docs=has_docs)

            facets = {
                "all": 0,
                "auth": 0,
                "users": 0,
                "documents": 0,
                "workspaces": 0,
                "admin": 0,
            }
            matched_full: List[Tuple[int, Dict[str, Any]]] = []
            day_counts = {}

            for entry, doc_filename, target_email in enriched_all:
                sentence_norm, combined_norm = _build_audit_searchable_fields(
                    entry=entry,
                    doc_filename=doc_filename,
                    target_email=target_email,
                )
                rank = _match_audit_search(sentence_norm, combined_norm, norm_query, tokens)
                if rank is None:
                    continue
                bucket = audit_area_for_action(str(entry["action"] or ""))
                facets[bucket] = facets.get(bucket, 0) + 1
                facets["all"] += 1

                if not self._matches_area_or_action(str(entry["action"] or ""), area=area, action=action):
                    continue
                matched_full.append((rank, entry))
                dkey = _format_local_day_key(str(entry["createdAt"] or ""), tz_offset_minutes)
                day_counts[dkey] = day_counts.get(dkey, 0) + 1

            # Stable sort keeps newest-first within each relevance tier.
            matched_full.sort(key=lambda pair: pair[1]["createdAt"] or "", reverse=True)
            matched_full.sort(key=lambda pair: pair[0])

            total = len(matched_full)
            page_entries = [entry for _, entry in matched_full[offset : offset + page_size]]
            return {
                "data": page_entries,
                "total": total,
                "facets": facets,
                "dayCounts": day_counts,
            }

    def list_audit_logs(
        self,
        *,
        action: Optional[str] = None,
        actor_id: Optional[str] = None,
        search: Optional[str] = None,
        page: int = 1,
        page_size: int = 50,
    ) -> Tuple[List[Dict[str, Any]], int]:
        res = self.list_audit_logs_page(
            action=action,
            actor_id=actor_id,
            search=search,
            page=page,
            page_size=page_size,
        )
        return res["data"], res["total"]
