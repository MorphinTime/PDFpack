"""
SQLite Auth, Users, Workspaces, WebAuthn Passkeys, App Settings, and Audit Logs repository mixin.
Uses explicit BEGIN IMMEDIATE transactions with UNIQUE constraints so setup, registration,
approval/reject/disable state transitions, and workspace creation are atomic and race-safe.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from uuid import uuid4

from pdfpack_common.repositories.sqlite_common import _escape_like_sql, logger

AUTH_USER_COLUMNS = (
    "id, name, email, role, status, workspace_id, failed_pin_attempts, "
    "locked_until, created_at, updated_at, approved_at, approved_by, last_login_at, notified_at"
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
        "failedPinAttempts": int(row["failed_pin_attempts"] or 0),
        "lockedUntil": row["locked_until"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "approvedAt": row["approved_at"],
        "approvedBy": row["approved_by"],
        "lastLoginAt": row["last_login_at"],
        "notifiedAt": row["notified_at"],
    }
    if include_pin_hash:
        data["pin_hash"] = row["pin_hash"]
    return data


def _sanitize_audit_metadata(meta: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Drops any sensitive keys before writing audit metadata."""
    if not meta:
        return {}
    blocked = ("pin", "password", "token", "secret", "ticket", "phone", "credential", "public_key", "hash")
    clean: Dict[str, Any] = {}
    for k, v in meta.items():
        kl = str(k).lower()
        if any(b in kl for b in blocked):
            continue
        clean[str(k)] = v
    return clean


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
        cols = f"{AUTH_USER_COLUMNS}, pin_hash" if include_pin_hash else AUTH_USER_COLUMNS
        with self._get_connection() as conn:
            row = conn.execute(f"SELECT {cols} FROM users WHERE id = ?", (user_id,)).fetchone()
            return _row_to_user(row, include_pin_hash=include_pin_hash) if row else None

    def get_user_by_email(self, email: str, *, include_pin_hash: bool = False) -> Optional[Dict[str, Any]]:
        cols = f"{AUTH_USER_COLUMNS}, pin_hash" if include_pin_hash else AUTH_USER_COLUMNS
        norm = email.strip().lower()
        with self._get_connection() as conn:
            row = conn.execute(f"SELECT {cols} FROM users WHERE email = ?", (norm,)).fetchone()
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
                clauses.append("status IN ('rejected', 'disabled')")
            elif norm_filter in ("pending", "approved"):
                clauses.append("status = ?")
                params.append(norm_filter)
        if search and search.strip():
            escaped = _escape_like_sql(search.strip().lower())
            like_val = f"%{escaped}%"
            clauses.append("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\')")
            params.extend([like_val, like_val])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        offset = (page - 1) * page_size

        with self._get_connection() as conn:
            total = int(
                conn.execute(f"SELECT COUNT(*) AS cnt FROM users {where_sql}", tuple(params)).fetchone()["cnt"] or 0
            )
            rows = conn.execute(
                f"""
                SELECT {AUTH_USER_COLUMNS}
                FROM users
                {where_sql}
                ORDER BY
                    CASE status
                        WHEN 'pending' THEN 0
                        WHEN 'approved' THEN 1
                        ELSE 2
                    END,
                    created_at DESC
                LIMIT ? OFFSET ?
                """,
                tuple(params) + (page_size, offset),
            ).fetchall()
            return [_row_to_user(r) for r in rows], total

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
            return {
                "waiting": waiting,
                "approved": approved,
                "rejected": rejected,
                "total": waiting + approved + rejected,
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

    def mark_user_notified(self, user_id: str) -> None:
        now = _utcnow_iso()

        def _op(conn: sqlite3.Connection) -> None:
            conn.execute(
                "UPDATE users SET notified_at = ?, updated_at = ? WHERE id = ?",
                (now, now, user_id),
            )

        self._run_write_tx("mark_user_notified", _op)

    # ---- WebAuthn Passkey Credentials ----

    def add_webauthn_credential(
        self,
        *,
        credential_id: str,
        user_id: str,
        public_key_b64: str,
        sign_count: int,
        transports: List[str],
        label: str,
    ) -> Dict[str, Any]:
        now = _utcnow_iso()
        clean_label = (label or "Passkey").strip()[:80] or "Passkey"

        def _op(conn: sqlite3.Connection) -> Dict[str, Any]:
            conn.execute(
                """
                INSERT INTO webauthn_credentials (
                    id, user_id, public_key, sign_count, transports, label, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    credential_id,
                    user_id,
                    public_key_b64,
                    int(sign_count),
                    json.dumps(transports or []),
                    clean_label,
                    now,
                ),
            )
            return {
                "id": credential_id,
                "label": clean_label,
                "signCount": int(sign_count),
                "transports": transports or [],
                "createdAt": now,
                "lastUsedAt": None,
            }

        return self._run_write_tx("add_webauthn_credential", _op)

    def list_webauthn_credentials(self, user_id: str, *, include_public_key: bool = False) -> List[Dict[str, Any]]:
        cols = (
            "id, user_id, public_key, sign_count, transports, label, created_at, last_used_at"
            if include_public_key
            else "id, user_id, sign_count, transports, label, created_at, last_used_at"
        )
        with self._get_connection() as conn:
            rows = conn.execute(
                f"SELECT {cols} FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC",
                (user_id,),
            ).fetchall()
            out: List[Dict[str, Any]] = []
            for r in rows:
                try:
                    transports = json.loads(r["transports"]) if r["transports"] else []
                except Exception:
                    transports = []
                item: Dict[str, Any] = {
                    "id": r["id"],
                    "userId": r["user_id"],
                    "signCount": int(r["sign_count"] or 0),
                    "transports": transports,
                    "label": r["label"],
                    "createdAt": r["created_at"],
                    "lastUsedAt": r["last_used_at"],
                }
                if include_public_key:
                    item["public_key"] = r["public_key"]
                out.append(item)
            return out

    def get_webauthn_credential(self, credential_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            r = conn.execute(
                """
                SELECT id, user_id, public_key, sign_count, transports, label, created_at, last_used_at
                FROM webauthn_credentials
                WHERE id = ?
                """,
                (credential_id,),
            ).fetchone()
            if r is None:
                return None
            try:
                transports = json.loads(r["transports"]) if r["transports"] else []
            except Exception:
                transports = []
            return {
                "id": r["id"],
                "userId": r["user_id"],
                "public_key": r["public_key"],
                "signCount": int(r["sign_count"] or 0),
                "transports": transports,
                "label": r["label"],
                "createdAt": r["created_at"],
                "lastUsedAt": r["last_used_at"],
            }

    def update_webauthn_sign_count(self, credential_id: str, new_sign_count: int) -> None:
        now = _utcnow_iso()

        def _op(conn: sqlite3.Connection) -> None:
            conn.execute(
                "UPDATE webauthn_credentials SET sign_count = ?, last_used_at = ? WHERE id = ?",
                (int(new_sign_count), now, credential_id),
            )

        self._run_write_tx("update_webauthn_sign_count", _op)

    def delete_webauthn_credential(self, credential_id: str, user_id: str) -> bool:
        def _op(conn: sqlite3.Connection) -> bool:
            cur = conn.execute(
                "DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?",
                (credential_id, user_id),
            )
            return cur.rowcount > 0

        return bool(self._run_write_tx("delete_webauthn_credential", _op))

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

    def list_audit_logs(
        self,
        *,
        action: Optional[str] = None,
        actor_id: Optional[str] = None,
        search: Optional[str] = None,
        page: int = 1,
        page_size: int = 50,
    ) -> Tuple[List[Dict[str, Any]], int]:
        page = max(1, page)
        page_size = max(1, min(100, page_size))
        clauses: List[str] = []
        params: List[Any] = []
        if action and action.strip():
            escaped = _escape_like_sql(action.strip().lower())
            clauses.append("LOWER(action) LIKE ? ESCAPE '\\'")
            params.append(f"%{escaped}%")
        if actor_id and actor_id.strip():
            clauses.append("actor_id = ?")
            params.append(actor_id.strip())
        if search and search.strip():
            escaped = _escape_like_sql(search.strip().lower())
            like_val = f"%{escaped}%"
            clauses.append(
                "(LOWER(action) LIKE ? ESCAPE '\\' OR LOWER(actor_id) LIKE ? ESCAPE '\\' OR LOWER(metadata) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(resource_id, '')) LIKE ? ESCAPE '\\')"
            )
            params.extend([like_val, like_val, like_val, like_val])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        offset = (page - 1) * page_size

        with self._get_connection() as conn:
            total = int(
                conn.execute(f"SELECT COUNT(*) AS cnt FROM audit_logs {where_sql}", tuple(params)).fetchone()["cnt"] or 0
            )
            rows = conn.execute(
                f"""
                SELECT id, actor_id, role, organization_id, workstation_id,
                       action, resource_type, resource_id, metadata, created_at
                FROM audit_logs
                {where_sql}
                ORDER BY created_at DESC
                LIMIT ? OFFSET ?
                """,
                tuple(params) + (page_size, offset),
            ).fetchall()
            out: List[Dict[str, Any]] = []
            for r in rows:
                try:
                    meta = json.loads(r["metadata"]) if r["metadata"] else {}
                except Exception:
                    meta = {}
                out.append(
                    {
                        "id": r["id"],
                        "actorId": r["actor_id"],
                        "role": r["role"],
                        "organizationId": r["organization_id"],
                        "workspaceId": r["workstation_id"],
                        "action": r["action"],
                        "resourceType": r["resource_type"],
                        "resourceId": r["resource_id"],
                        "metadata": _sanitize_audit_metadata(meta),
                        "createdAt": r["created_at"],
                    }
                )
            return out, total
