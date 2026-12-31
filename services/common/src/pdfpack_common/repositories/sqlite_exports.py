from __future__ import annotations

from pdfpack_common.repositories.sqlite_common import *  # noqa: F401,F403


class SqliteExportsMixin:
    def save_export(self, export_data: dict) -> None:
        exp_id = export_data["export_id"]
        self.exports[exp_id] = export_data

        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO exports 
                    (export_id, document_id, file_path, status, output_pages, source_sha256, output_sha256, integrity_verified, download_url, filename, expires_at, organization_id, workstation_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(exp_id),
                        str(export_data["document_id"]),
                        str(export_data["file_path"]),
                        str(export_data["status"]),
                        export_data["output_pages"],
                        str(export_data["source_sha256"]),
                        str(export_data.get("output_sha256", "")),
                        1 if export_data.get("integrity_verified", True) else 0,
                        str(export_data["download_url"]),
                        str(export_data["filename"]),
                        export_data.get("expires_at"),
                        str(export_data.get("organization_id", "org_default")),
                        export_data.get("workstation_id"),
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.error("durable_save_export_failed", error=str(e))

    def get_export(self, export_id: UUID | str) -> Optional[dict]:
        try:
            uuid_key = UUID(str(export_id))
        except Exception:
            uuid_key = None
        rec = self.exports.get(export_id) or (self.exports.get(uuid_key) if uuid_key else None)
        if rec:
            return rec
        try:
            with self._get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(
                    """
                    SELECT export_id, document_id, file_path, status, output_pages,
                           source_sha256, output_sha256, integrity_verified, download_url,
                           filename, expires_at, organization_id, workstation_id
                    FROM exports WHERE export_id = ?
                    """,
                    (str(export_id),),
                )
                row = cursor.fetchone()
                if row:
                    rec = {
                        "export_id": UUID(row["export_id"]),
                        "document_id": UUID(row["document_id"]),
                        "file_path": row["file_path"],
                        "status": row["status"],
                        "output_pages": row["output_pages"],
                        "source_sha256": row["source_sha256"],
                        "output_sha256": row["output_sha256"],
                        "integrity_verified": bool(row["integrity_verified"]),
                        "download_url": row["download_url"],
                        "filename": row["filename"],
                        "expires_at": row["expires_at"],
                        "organization_id": row["organization_id"],
                        "workstation_id": row["workstation_id"],
                    }
                    if uuid_key:
                        self.exports[uuid_key] = rec
                    return rec
        except Exception as e:
            logger.error("durable_get_export_failed", error=str(e))
        return None

    def mark_expired_exports(self, file_paths: List[str]) -> int:
        """Marks purged export rows as EXPIRED in SQLite and evicts them from cache."""
        if not file_paths:
            return 0
        updated = 0
        try:
            with self._get_connection() as conn:
                placeholders = ",".join("?" for _ in file_paths)
                cur = conn.cursor()
                cur.execute(
                    f"UPDATE exports SET status = 'EXPIRED' WHERE file_path IN ({placeholders}) AND status != 'EXPIRED'",
                    tuple(file_paths),
                )
                updated = cur.rowcount
                conn.commit()
            for _exp_id, rec in list(self.exports.items()):
                if rec.get("file_path") in file_paths:
                    rec["status"] = "EXPIRED"
        except Exception as e:
            logger.error("mark_expired_exports_failed", error=str(e))
        return updated

    def claim_indexing_lock(self, doc_id: UUID) -> bool:
        """Atomically transitions a document to VALIDATING only if not already actively indexing."""
        doc_str = str(doc_id)
        active = ("VALIDATING", "INVENTORYING", "EXTRACTING", "INDEXING")
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    f"""
                    UPDATE documents
                    SET status = ?
                    WHERE id = ? AND status NOT IN ({",".join("?" for _ in active)})
                    """,
                    (DocStatus.VALIDATING.value, doc_str, *active),
                )
                won = cur.rowcount == 1
                conn.commit()
                if won and doc_id in self.documents:
                    self.documents[doc_id]["status"] = DocStatus.VALIDATING
                return won
        except Exception as e:
            logger.error("claim_indexing_lock_failed", document_id=doc_str, error=str(e))
            return False

    def claim_idempotency_key(
        self,
        scope_key: str,
        request_hash: str,
        ttl_days: int = 14,
    ) -> Tuple[str, Optional[dict]]:
        """
        Atomically claims an idempotency key via PRIMARY KEY uniqueness.
        Returns one of:
          ('CLAIMED', None)
          ('MISMATCH', None)      -- same key reused with a different payload hash
          ('IN_PROGRESS', None)   -- concurrent duplicate currently running
          ('COMPLETED', {'status': int, 'body': dict})
        """
        from datetime import timedelta

        now = datetime.now(timezone.utc)
        exp = now + timedelta(days=ttl_days)
        try:
            with self._get_connection() as conn:
                cur = conn.cursor()
                # Clean expired entry for this exact key if past retention
                cur.execute(
                    "DELETE FROM idempotency_keys WHERE scope_key = ? AND expires_at < ?",
                    (scope_key, now.isoformat()),
                )
                cur.execute(
                    """
                    INSERT OR IGNORE INTO idempotency_keys
                    (scope_key, request_hash, status, created_at, expires_at)
                    VALUES (?, ?, 'IN_PROGRESS', ?, ?)
                    """,
                    (scope_key, request_hash, now.isoformat(), exp.isoformat()),
                )
                if cur.rowcount == 1:
                    conn.commit()
                    return ("CLAIMED", None)
                cur.execute(
                    "SELECT request_hash, status, response_status, response_body FROM idempotency_keys WHERE scope_key = ?",
                    (scope_key,),
                )
                row = cur.fetchone()
                conn.commit()
                if not row:
                    return ("IN_PROGRESS", None)
                if row["request_hash"] != request_hash:
                    return ("MISMATCH", None)
                if row["status"] == "COMPLETED" and row["response_body"] is not None:
                    return (
                        "COMPLETED",
                        {
                            "status": int(row["response_status"] or 200),
                            "body": json.loads(row["response_body"]),
                        },
                    )
                return ("IN_PROGRESS", None)
        except Exception as e:
            logger.error("claim_idempotency_key_failed", scope_key=scope_key, error=str(e))
            raise

    def complete_idempotency_key(self, scope_key: str, response_status: int, response_body: Any) -> None:
        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    UPDATE idempotency_keys
                    SET status = 'COMPLETED', response_status = ?, response_body = ?
                    WHERE scope_key = ?
                    """,
                    (response_status, json.dumps(response_body, default=str), scope_key),
                )
                conn.commit()
        except Exception as e:
            logger.error("complete_idempotency_key_failed", scope_key=scope_key, error=str(e))

    def release_idempotency_key(self, scope_key: str) -> None:
        """Releases an IN_PROGRESS claim if handler failed before completing."""
        try:
            with self._get_connection() as conn:
                conn.execute(
                    "DELETE FROM idempotency_keys WHERE scope_key = ? AND status = 'IN_PROGRESS'",
                    (scope_key,),
                )
                conn.commit()
        except Exception as e:
            logger.debug("release_idempotency_key_failed", scope_key=scope_key, error=str(e))

    def record_audit_log(
        self,
        actor_id: str,
        role: str,
        organization_id: str,
        action: str,
        resource_type: str,
        resource_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
        metadata: Optional[dict] = None,
    ) -> None:
        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO audit_logs
                    (id, actor_id, role, organization_id, workstation_id, action, resource_type, resource_id, metadata, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid4()),
                        actor_id,
                        role,
                        organization_id,
                        workstation_id,
                        action,
                        resource_type,
                        resource_id,
                        json.dumps(metadata or {}, default=str),
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.error("record_audit_log_failed", action=action, error=str(e))

    def record_hit_verification(
        self,
        document_id: UUID,
        page_number: int,
        hit_text: str,
        decision: str,
        reviewer: str,
        notes: Optional[str] = None,
    ) -> UUID:
        verif_id = uuid4()
        verif_entry = {
            "id": verif_id,
            "document_id": document_id,
            "page_number": page_number,
            "hit_text": hit_text,
            "decision": decision,
            "reviewer": reviewer,
            "notes": notes,
        }
        self.verifications.setdefault(document_id, []).append(verif_entry)

        try:
            with self._get_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO hit_verifications (id, document_id, page_number, hit_text, decision, reviewer, notes)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(verif_id), str(document_id), page_number, hit_text, decision, reviewer, notes),
                )
                conn.commit()
        except Exception as e:
            logger.error("record_hit_verification_failed", error=str(e))

        return verif_id

