"""
Async PostgreSQL 16 repository adapter aligned with services/common/migrations/001_postgres_schema.sql.

Designed for multi-replica deployments and 200+ concurrent users x 1,000 pages:
- Uses pooled SQLAlchemy 2.0 asyncio + asyncpg connections (no global write lock).
- Uses explicit column lists (never wildcard SELECT queries) and parameterized queries only.
- Uses pg_trgm GIN indexes for substring/tag candidate lookups.
- Uses atomic INSERT ... ON CONFLICT DO NOTHING for Idempotency-Key claims.
- Escapes SQL LIKE wildcards (\\, %, _) via repositories.sql_helpers.escape_like.

Activated only when USE_POSTGRES=true and DATABASE_URL points at PostgreSQL, after
running the staging cutover steps in Docs/postgres-cutover.md.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

from pdfpack_common.db import get_session_factory, is_postgres_enabled
from pdfpack_common.logger import get_logger
from pdfpack_common.models import DocStatus, PageInventoryRecord, PageRoute, PageStatus, PageTextRegion
from pdfpack_common.repositories.sql_helpers import (
    DOCUMENT_COLUMNS,
    EXPORT_COLUMNS,
    PAGE_COLUMNS,
    escape_like,
)
from pdfpack_common.settings import get_database_url

logger = get_logger("pdfpack_common.repositories.postgres")


def get_active_backend_name() -> str:
    """Returns 'postgres' when USE_POSTGRES is enabled with a Postgres URL, else 'sqlite'."""
    url = get_database_url() or ""
    if is_postgres_enabled() and url.startswith("postgresql"):
        return "postgres"
    return "sqlite"


def _enum_str(value: Any) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _row_to_document(row: Any) -> dict[str, Any]:
    raw_details = row["status_details"]
    if isinstance(raw_details, str):
        details = json.loads(raw_details) if raw_details else {}
    else:
        details = dict(raw_details or {})
    status_raw = row["status"]
    return {
        "id": UUID(str(row["id"])),
        "original_filename": row["original_filename"],
        "storage_path": row["storage_path"],
        "sha256_hash": row["sha256_hash"],
        "file_size_bytes": int(row["file_size_bytes"]),
        "total_pages": int(row["total_pages"]),
        "status": DocStatus(status_raw) if status_raw in DocStatus._value2member_map_ else status_raw,
        "status_details": details,
        "unindexed_pages": details.get("unindexed_pages", []),
        "organization_id": row["organization_id"],
        "uploaded_by": row["uploaded_by"],
        "workstation_id": row["workstation_id"],
    }


def _row_to_page(row: Any) -> dict[str, Any]:
    route_raw = row["route"]
    status_raw = row["status"]
    return {
        "id": UUID(str(row["id"])),
        "document_id": UUID(str(row["document_id"])),
        "page_number": int(row["page_number"]),
        "width_points": float(row["width_points"]),
        "height_points": float(row["height_points"]),
        "rotation_degrees": int(row["rotation_degrees"]),
        "route": PageRoute(route_raw) if route_raw in PageRoute._value2member_map_ else route_raw,
        "status": PageStatus(status_raw) if status_raw in PageStatus._value2member_map_ else status_raw,
        "native_char_count": int(row["native_char_count"]),
        "warning_details": row["warning_details"],
    }


class AsyncPostgresRepository:
    """Async SQLAlchemy 2.0 PostgreSQL 16 repository matching 001_postgres_schema.sql."""

    def __init__(self, database_url: str | None = None) -> None:
        self._database_url = database_url or get_database_url()

    def _session(self):
        factory = get_session_factory(self._database_url)
        if factory is None:
            raise RuntimeError("PostgreSQL session factory is unavailable. Check DATABASE_URL.")
        return factory()

    async def check_health(self) -> bool:
        from sqlalchemy import text

        try:
            async with self._session() as session:
                await session.execute(text("SELECT 1"))
            return True
        except Exception as exc:
            logger.debug("postgres_repo_health_failed", error=str(exc))
            return False

    async def create_document(
        self,
        doc_id: UUID,
        filename: str,
        storage_path: str,
        sha256: str,
        file_size: int,
        organization_id: str = "org_default",
        uploaded_by: str = "pdfpack_engineer",
        workstation_id: str | None = None,
    ) -> dict[str, Any]:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO documents (
                        id, original_filename, storage_path, sha256_hash, file_size_bytes,
                        total_pages, status, status_details, organization_id, uploaded_by, workstation_id
                    ) VALUES (
                        :id, :filename, :storage_path, :sha256, :file_size,
                        0, :status, '{}'::jsonb, :org_id, :uploaded_by, :ws_id
                    )
                    """
                ),
                {
                    "id": str(doc_id),
                    "filename": filename,
                    "storage_path": storage_path,
                    "sha256": sha256,
                    "file_size": int(file_size),
                    "status": DocStatus.CREATED.value,
                    "org_id": organization_id,
                    "uploaded_by": uploaded_by,
                    "ws_id": workstation_id,
                },
            )
            await session.commit()
        return {
            "id": doc_id,
            "original_filename": filename,
            "storage_path": storage_path,
            "sha256_hash": sha256,
            "file_size_bytes": int(file_size),
            "total_pages": 0,
            "status": DocStatus.CREATED,
            "status_details": {},
            "unindexed_pages": [],
            "organization_id": organization_id,
            "uploaded_by": uploaded_by,
            "workstation_id": workstation_id,
        }

    async def get_document(self, doc_id: UUID) -> dict[str, Any] | None:
        from sqlalchemy import text

        async with self._session() as session:
            res = await session.execute(
                text(f"SELECT {DOCUMENT_COLUMNS} FROM documents WHERE id = :id"),
                {"id": str(doc_id)},
            )
            row = res.mappings().first()
            return _row_to_document(row) if row else None

    async def list_documents(
        self,
        org_id: str | None = None,
        workstation_id: str | None = None,
        *,
        limit: int = 100,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        from sqlalchemy import text

        clauses = ["1=1"]
        params: dict[str, Any] = {"limit": max(1, min(limit, 500)), "offset": max(0, offset)}
        if org_id is not None:
            clauses.append("organization_id = :org_id")
            params["org_id"] = org_id
        if workstation_id is not None:
            clauses.append("workstation_id = :ws_id")
            params["ws_id"] = workstation_id
        where_sql = " AND ".join(clauses)
        async with self._session() as session:
            res = await session.execute(
                text(
                    f"SELECT {DOCUMENT_COLUMNS} FROM documents "
                    f"WHERE {where_sql} ORDER BY created_at DESC LIMIT :limit OFFSET :offset"
                ),
                params,
            )
            return [_row_to_document(row) for row in res.mappings().all()]

    async def update_document_status(
        self,
        doc_id: UUID,
        status: DocStatus,
        details: dict[str, Any] | None = None,
    ) -> None:
        from sqlalchemy import text

        payload_json = json.dumps(details or {})
        async with self._session() as session:
            await session.execute(
                text(
                    "UPDATE documents SET status = :status, status_details = CAST(:details AS jsonb) "
                    "WHERE id = :id"
                ),
                {"id": str(doc_id), "status": _enum_str(status), "details": payload_json},
            )
            await session.commit()

    async def update_document_total_pages(self, doc_id: UUID, total_pages: int) -> None:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text("UPDATE documents SET total_pages = :total_pages WHERE id = :id"),
                {"id": str(doc_id), "total_pages": int(total_pages)},
            )
            await session.commit()

    async def add_page(self, doc_id: UUID, page_record: PageInventoryRecord) -> UUID:
        from sqlalchemy import text

        page_id = uuid4()
        async with self._session() as session:
            res = await session.execute(
                text(
                    """
                    INSERT INTO pages (
                        id, document_id, page_number, width_points, height_points,
                        rotation_degrees, route, status, native_char_count
                    ) VALUES (
                        :id, :doc_id, :page_number, :width_points, :height_points,
                        :rotation_degrees, :route, :status, :native_char_count
                    )
                    ON CONFLICT (document_id, page_number) DO UPDATE SET
                        width_points = EXCLUDED.width_points,
                        height_points = EXCLUDED.height_points,
                        rotation_degrees = EXCLUDED.rotation_degrees,
                        route = EXCLUDED.route,
                        native_char_count = EXCLUDED.native_char_count
                    RETURNING id
                    """
                ),
                {
                    "id": str(page_id),
                    "doc_id": str(doc_id),
                    "page_number": int(page_record.page_number),
                    "width_points": float(page_record.width_points),
                    "height_points": float(page_record.height_points),
                    "rotation_degrees": int(page_record.rotation_degrees),
                    "route": _enum_str(page_record.route),
                    "status": PageStatus.PENDING.value,
                    "native_char_count": int(page_record.native_char_count),
                },
            )
            returned_id = res.scalar_one()
            await session.commit()
            return UUID(str(returned_id))

    async def get_pages(self, doc_id: UUID) -> list[dict[str, Any]]:
        from sqlalchemy import text

        async with self._session() as session:
            res = await session.execute(
                text(f"SELECT {PAGE_COLUMNS} FROM pages WHERE document_id = :doc_id ORDER BY page_number ASC"),
                {"doc_id": str(doc_id)},
            )
            return [_row_to_page(row) for row in res.mappings().all()]

    async def add_regions(self, doc_id: UUID, new_regions: list[PageTextRegion]) -> None:
        from sqlalchemy import text

        if not new_regions:
            return
        rows = [
            {
                "id": str(r.id),
                "doc_id": str(doc_id),
                "page_id": str(r.page_id),
                "source_type": r.source_type,
                "raw_text": r.raw_text,
                "normalized_text": r.normalized_text,
                "bbox_x": float(r.bbox.x),
                "bbox_y": float(r.bbox.y),
                "bbox_width": float(r.bbox.width),
                "bbox_height": float(r.bbox.height),
                "confidence": float(r.confidence or 0.0),
                "reading_order": int(r.reading_order),
                "region_kind": r.region_kind,
            }
            for r in new_regions
        ]
        async with self._session() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO text_regions (
                        id, document_id, page_id, source_type, raw_text, normalized_text,
                        bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind
                    ) VALUES (
                        :id, :doc_id, :page_id, :source_type, :raw_text, :normalized_text,
                        :bbox_x, :bbox_y, :bbox_width, :bbox_height, :confidence, :reading_order, :region_kind
                    )
                    ON CONFLICT (id) DO NOTHING
                    """
                ),
                rows,
            )
            await session.commit()

    async def get_scope_storage_bytes(
        self,
        organization_id: str | None = None,
        workstation_id: str | None = None,
    ) -> int:
        from sqlalchemy import text

        clauses = ["1=1"]
        params: dict[str, Any] = {}
        if organization_id is not None:
            clauses.append("organization_id = :org_id")
            params["org_id"] = organization_id
        if workstation_id is not None:
            clauses.append("workstation_id = :ws_id")
            params["ws_id"] = workstation_id
        where_sql = " AND ".join(clauses)
        async with self._session() as session:
            res = await session.execute(
                text(f"SELECT COALESCE(SUM(file_size_bytes), 0) FROM documents WHERE {where_sql}"),
                params,
            )
            return int(res.scalar_one() or 0)

    async def claim_idempotency_key(
        self,
        scope_key: str,
        request_hash: str,
        ttl_days: int = 14,
    ) -> tuple[str, dict[str, Any] | None]:
        """Atomic claim using PostgreSQL PRIMARY KEY uniqueness (zero TOCTOU race)."""
        from sqlalchemy import text

        now = datetime.now(timezone.utc)
        expires = now + timedelta(days=ttl_days)
        async with self._session() as session:
            await session.execute(
                text("DELETE FROM idempotency_keys WHERE expires_at <= :now"),
                {"now": now},
            )
            inserted = await session.execute(
                text(
                    """
                    INSERT INTO idempotency_keys (scope_key, request_hash, status, created_at, expires_at)
                    VALUES (:scope_key, :request_hash, 'IN_PROGRESS', :now, :expires)
                    ON CONFLICT (scope_key) DO NOTHING
                    RETURNING scope_key
                    """
                ),
                {"scope_key": scope_key, "request_hash": request_hash, "now": now, "expires": expires},
            )
            if inserted.first() is not None:
                await session.commit()
                return ("CLAIMED", None)

            existing_res = await session.execute(
                text(
                    "SELECT request_hash, status, response_status, response_body "
                    "FROM idempotency_keys WHERE scope_key = :scope_key"
                ),
                {"scope_key": scope_key},
            )
            row = existing_res.mappings().first()
            await session.commit()
            if not row:
                return ("IN_PROGRESS", None)
            if row["request_hash"] != request_hash:
                return ("MISMATCH", None)
            if row["status"] == "COMPLETED" and row["response_status"] is not None:
                return ("COMPLETED", {"status": int(row["response_status"]), "body": row["response_body"]})
            return ("IN_PROGRESS", None)

    async def save_export(self, export_data: dict[str, Any]) -> None:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO exports (
                        export_id, document_id, file_path, status, output_pages,
                        source_sha256, output_sha256, integrity_verified, download_url,
                        filename, expires_at, organization_id, workstation_id
                    ) VALUES (
                        :export_id, :document_id, :file_path, :status, :output_pages,
                        :source_sha256, :output_sha256, :integrity_verified, :download_url,
                        :filename, :expires_at, :organization_id, :workstation_id
                    )
                    ON CONFLICT (export_id) DO UPDATE SET
                        filename = EXCLUDED.filename,
                        download_url = EXCLUDED.download_url,
                        status = EXCLUDED.status
                    """
                ),
                {
                    "export_id": str(export_data["export_id"]),
                    "document_id": str(export_data["document_id"]),
                    "file_path": export_data["file_path"],
                    "status": export_data["status"],
                    "output_pages": int(export_data["output_pages"]),
                    "source_sha256": export_data["source_sha256"],
                    "output_sha256": export_data["output_sha256"],
                    "integrity_verified": bool(export_data.get("integrity_verified", True)),
                    "download_url": export_data["download_url"],
                    "filename": export_data["filename"],
                    "expires_at": export_data.get("expires_at"),
                    "organization_id": export_data.get("organization_id", "org_default"),
                    "workstation_id": export_data.get("workstation_id"),
                },
            )
            await session.commit()

    async def get_export(self, export_id: UUID | str) -> dict[str, Any] | None:
        from sqlalchemy import text

        async with self._session() as session:
            res = await session.execute(
                text(f"SELECT {EXPORT_COLUMNS} FROM exports WHERE export_id = :id"),
                {"id": str(export_id)},
            )
            row = res.mappings().first()
            return dict(row) if row else None

    async def delete_idempotency_keys_for_scope(
        self,
        org_id: str | None,
        workstation_id: str | None,
    ) -> None:
        """Deletes scoped idempotency keys safely with escaped LIKE wildcards."""
        from sqlalchemy import text

        async with self._session() as session:
            if org_id is None and workstation_id is None:
                await session.execute(text("DELETE FROM idempotency_keys"))
            elif org_id is not None and workstation_id is not None:
                pattern = f"{escape_like(org_id)}:{escape_like(workstation_id)}:%"
                await session.execute(
                    text("DELETE FROM idempotency_keys WHERE scope_key LIKE :pat ESCAPE '\\'"),
                    {"pat": pattern},
                )
            elif org_id is not None:
                pattern = f"{escape_like(org_id)}:%"
                await session.execute(
                    text("DELETE FROM idempotency_keys WHERE scope_key LIKE :pat ESCAPE '\\'"),
                    {"pat": pattern},
                )
            else:
                pattern = f"%:{escape_like(workstation_id or '')}:%"
                await session.execute(
                    text("DELETE FROM idempotency_keys WHERE scope_key LIKE :pat ESCAPE '\\'"),
                    {"pat": pattern},
                )
            await session.commit()
