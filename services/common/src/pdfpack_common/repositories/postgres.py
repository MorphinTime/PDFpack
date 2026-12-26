"""
Async PostgreSQL 16 repository adapter aligned with services/common/migrations/001_postgres_schema.sql.

Designed for multi-replica deployments and 200+ concurrent users x 1,000 pages:
- Uses pooled SQLAlchemy 2.0 asyncio + asyncpg connections (no global write lock).
- Uses explicit column lists (never wildcard SELECT queries) and parameterized queries only.
- Uses pg_trgm GIN indexes for substring/tag candidate lookups and text_pattern_ops B-tree
  indexes for prefix scans.
- Uses atomic INSERT ... ON CONFLICT DO NOTHING for Idempotency-Key claims and atomic
  UPDATE ... WHERE status NOT IN (...) for indexing locks.
- Escapes SQL LIKE wildcards (\\, %, _) via repositories.sql_helpers.escape_like.
- Shares pure lexicon/bigram aggregation and search ranking logic with DurableRepository.

Activated only when USE_POSTGRES=true and DATABASE_URL points at PostgreSQL, after
running the staging cutover steps in Docs/postgres-cutover.md.
"""

from __future__ import annotations

import json
import re
import time as _time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from pdfpack_common.db import get_session_factory, is_postgres_enabled
from pdfpack_common.logger import get_logger
from pdfpack_common.matching import is_confusion_match, levenshtein_distance
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.repositories.sql_helpers import (
    DOCUMENT_COLUMNS,
    EXPORT_COLUMNS,
    PAGE_COLUMNS,
    REGION_COLUMNS,
    SEARCH_TERM_COLUMNS,
    escape_like,
)
from pdfpack_common.repository import DurableRepository
from pdfpack_common.settings import get_database_url

logger = get_logger("pdfpack_common.repositories.postgres")

_ACTIVE_INDEXING_STATUSES = ("VALIDATING", "INVENTORYING", "EXTRACTING", "INDEXING")
_DOC_LINKED_TABLES = (
    "text_regions",
    "search_term_pages",
    "search_terms",
    "search_bigram_pages",
    "search_bigrams",
    "pages",
    "hit_verifications",
    "jobs",
)


def get_active_backend_name() -> str:
    """Returns 'postgres' when USE_POSTGRES is enabled with a Postgres URL, else 'sqlite'."""
    url = get_database_url() or ""
    if is_postgres_enabled() and url.startswith("postgresql"):
        return "postgres"
    return "sqlite"


def _enum_str(value: Any) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _in_clause(prefix: str, values: list[Any] | tuple[Any, ...]) -> tuple[str, dict[str, Any]]:
    """Builds a parameterized SQL IN placeholder list compatible with asyncpg & SQLAlchemy."""
    params: dict[str, Any] = {}
    placeholders: list[str] = []
    for idx, val in enumerate(values):
        key = f"{prefix}_{idx}"
        placeholders.append(f":{key}")
        params[key] = val
    return ", ".join(placeholders), params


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


def _row_to_region(row: Any, fallback_doc_id: UUID | None = None) -> PageTextRegion:
    doc_id = UUID(str(row["document_id"])) if "document_id" in row and row["document_id"] else fallback_doc_id
    if doc_id is None:
        raise ValueError("Region row is missing document_id")
    return PageTextRegion(
        id=UUID(str(row["id"])),
        document_id=doc_id,
        page_id=UUID(str(row["page_id"])),
        source_type=row["source_type"],
        raw_text=row["raw_text"],
        normalized_text=row["normalized_text"],
        bbox=BoundingBox(
            x=float(row["bbox_x"]),
            y=float(row["bbox_y"]),
            width=float(row["bbox_width"]),
            height=float(row["bbox_height"]),
        ),
        confidence=float(row["confidence"]),
        reading_order=int(row["reading_order"]),
        region_kind=row.get("region_kind") if isinstance(row, dict) else row["region_kind"],
    )


def _format_source_types(mask: int) -> list[str]:
    sources: list[str] = []
    if mask & 1:
        sources.append("NATIVE")
    if mask & 2:
        sources.append("OCR")
    return sources or ["NATIVE"]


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

    # ------------------------------------------------------------------
    # Documents & Pages
    # ------------------------------------------------------------------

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

    async def claim_indexing_lock(self, doc_id: UUID) -> bool:
        """Atomically transitions a document to VALIDATING only if not already actively indexing."""
        from sqlalchemy import text

        status_ph, status_params = _in_clause("st", _ACTIVE_INDEXING_STATUSES)
        params = {"target": DocStatus.VALIDATING.value, "id": str(doc_id), **status_params}
        async with self._session() as session:
            res = await session.execute(
                text(f"UPDATE documents SET status = :target WHERE id = :id AND status NOT IN ({status_ph})"),
                params,
            )
            won = (res.rowcount or 0) == 1
            await session.commit()
            return won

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

    async def update_page_status(
        self,
        doc_id: UUID,
        page_number: int,
        status: PageStatus,
        warning: str | None = None,
    ) -> None:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text(
                    """
                    UPDATE pages
                    SET status = :status, warning_details = :warning
                    WHERE document_id = :doc_id AND page_number = :page_number
                    """
                ),
                {
                    "status": _enum_str(status),
                    "warning": warning,
                    "doc_id": str(doc_id),
                    "page_number": int(page_number),
                },
            )
            await session.commit()

    # ------------------------------------------------------------------
    # Regions, Lexicon & Bigrams
    # ------------------------------------------------------------------

    async def _upsert_search_terms_in_session(
        self,
        session: Any,
        doc_id_str: str,
        regions: list[PageTextRegion],
        page_map: dict[str, int],
    ) -> int:
        """Atomically upserts search_term_pages, search_terms, search_bigram_pages, and search_bigrams."""
        from sqlalchemy import text

        per_term_page, term_meta = DurableRepository._aggregate_lexicon_from_regions(regions, page_map)
        if not per_term_page:
            return 0

        stp_rows = [
            {
                "doc_id": doc_id_str,
                "term_norm": t_norm,
                "page_number": int(p_num),
                "hit_count": int(stats["hit_count"]),
                "source_mask": int(stats["source_mask"]),
            }
            for (t_norm, p_num), stats in per_term_page.items()
        ]
        await session.execute(
            text(
                """
                INSERT INTO search_term_pages (document_id, term_norm, page_number, hit_count, source_mask)
                VALUES (:doc_id, :term_norm, :page_number, :hit_count, :source_mask)
                ON CONFLICT (document_id, term_norm, page_number) DO UPDATE SET
                    hit_count = search_term_pages.hit_count + EXCLUDED.hit_count,
                    source_mask = search_term_pages.source_mask | EXCLUDED.source_mask
                """
            ),
            stp_rows,
        )

        touched_terms = list(term_meta.keys())
        agg_rows: list[dict[str, Any]] = []
        chunk_size = 400
        for i in range(0, len(touched_terms), chunk_size):
            chunk = touched_terms[i : i + chunk_size]
            ph, t_params = _in_clause("t", chunk)
            res = await session.execute(
                text(
                    f"""
                    SELECT term_norm, hit_count, source_mask
                    FROM search_term_pages
                    WHERE document_id = :doc_id AND term_norm IN ({ph})
                    """
                ),
                {"doc_id": doc_id_str, **t_params},
            )
            totals: dict[str, list[int]] = {}
            for row in res.mappings().all():
                t = row["term_norm"]
                acc = totals.get(t)
                if acc is None:
                    totals[t] = [int(row["hit_count"]), 1, int(row["source_mask"])]
                else:
                    acc[0] += int(row["hit_count"])
                    acc[1] += 1
                    acc[2] |= int(row["source_mask"])
            for t, (total_hits, total_pages, combined_mask) in totals.items():
                meta = term_meta[t]
                agg_rows.append(
                    {
                        "doc_id": doc_id_str,
                        "term_norm": t,
                        "term_compact": meta["term_compact"],
                        "term_skeleton": meta["term_skeleton"],
                        "display_term": meta["display_term"],
                        "term_kind": meta["term_kind"],
                        "hit_count": total_hits,
                        "page_count": total_pages,
                        "source_mask": combined_mask,
                    }
                )

        if agg_rows:
            await session.execute(
                text(
                    """
                    INSERT INTO search_terms (
                        document_id, term_norm, term_compact, term_skeleton,
                        display_term, term_kind, hit_count, page_count, source_mask
                    ) VALUES (
                        :doc_id, :term_norm, :term_compact, :term_skeleton,
                        :display_term, :term_kind, :hit_count, :page_count, :source_mask
                    )
                    ON CONFLICT (document_id, term_norm) DO UPDATE SET
                        term_skeleton = EXCLUDED.term_skeleton,
                        hit_count = EXCLUDED.hit_count,
                        page_count = EXCLUDED.page_count,
                        source_mask = search_terms.source_mask | EXCLUDED.source_mask
                    """
                ),
                agg_rows,
            )

        per_phrase_page, phrase_meta = DurableRepository._aggregate_bigrams_from_regions(regions, page_map)
        if per_phrase_page:
            sbp_rows = [
                {
                    "doc_id": doc_id_str,
                    "phrase_norm": p_norm,
                    "page_number": int(p_num),
                    "hit_count": int(stats["hit_count"]),
                    "source_mask": int(stats["source_mask"]),
                }
                for (p_norm, p_num), stats in per_phrase_page.items()
            ]
            await session.execute(
                text(
                    """
                    INSERT INTO search_bigram_pages (document_id, phrase_norm, page_number, hit_count, source_mask)
                    VALUES (:doc_id, :phrase_norm, :page_number, :hit_count, :source_mask)
                    ON CONFLICT (document_id, phrase_norm, page_number) DO UPDATE SET
                        hit_count = search_bigram_pages.hit_count + EXCLUDED.hit_count,
                        source_mask = search_bigram_pages.source_mask | EXCLUDED.source_mask
                    """
                ),
                sbp_rows,
            )
            touched_phrases = list(phrase_meta.keys())
            bg_rows: list[dict[str, Any]] = []
            for i in range(0, len(touched_phrases), chunk_size):
                chunk = touched_phrases[i : i + chunk_size]
                ph, p_params = _in_clause("p", chunk)
                res = await session.execute(
                    text(
                        f"""
                        SELECT phrase_norm, hit_count, source_mask
                        FROM search_bigram_pages
                        WHERE document_id = :doc_id AND phrase_norm IN ({ph})
                        """
                    ),
                    {"doc_id": doc_id_str, **p_params},
                )
                p_totals: dict[str, list[int]] = {}
                for row in res.mappings().all():
                    pn = row["phrase_norm"]
                    acc = p_totals.get(pn)
                    if acc is None:
                        p_totals[pn] = [int(row["hit_count"]), 1, int(row["source_mask"])]
                    else:
                        acc[0] += int(row["hit_count"])
                        acc[1] += 1
                        acc[2] |= int(row["source_mask"])
                for pn, (th, tp, mask) in p_totals.items():
                    pm = phrase_meta[pn]
                    bg_rows.append(
                        {
                            "doc_id": doc_id_str,
                            "phrase_norm": pn,
                            "phrase_compact": pm["phrase_compact"],
                            "display_phrase": pm["display_phrase"],
                            "first_term": pm["first_term"],
                            "second_term": pm["second_term"],
                            "hit_count": th,
                            "page_count": tp,
                            "source_mask": mask,
                        }
                    )
            if bg_rows:
                await session.execute(
                    text(
                        """
                        INSERT INTO search_bigrams (
                            document_id, phrase_norm, phrase_compact, display_phrase,
                            first_term, second_term, hit_count, page_count, source_mask
                        ) VALUES (
                            :doc_id, :phrase_norm, :phrase_compact, :display_phrase,
                            :first_term, :second_term, :hit_count, :page_count, :source_mask
                        )
                        ON CONFLICT (document_id, phrase_norm) DO UPDATE SET
                            hit_count = EXCLUDED.hit_count,
                            page_count = EXCLUDED.page_count,
                            source_mask = search_bigrams.source_mask | EXCLUDED.source_mask
                        """
                    ),
                    bg_rows,
                )

        return len(agg_rows)

    async def add_regions(self, doc_id: UUID, new_regions: list[PageTextRegion]) -> None:
        from sqlalchemy import text

        if not new_regions:
            return
        doc_id_str = str(doc_id)
        rows = [
            {
                "id": str(r.id),
                "doc_id": doc_id_str,
                "page_id": str(r.page_id),
                "source_type": r.source_type,
                "raw_text": r.raw_text,
                "normalized_text": r.normalized_text,
                "bbox_x": float(r.bbox.x),
                "bbox_y": float(r.bbox.y),
                "bbox_width": float(r.bbox.width),
                "bbox_height": float(r.bbox.height),
                "confidence": float(r.confidence if r.confidence is not None else 1.0),
                "reading_order": int(r.reading_order),
                "region_kind": r.region_kind,
            }
            for r in new_regions
        ]
        page_ids = sorted({str(r.page_id) for r in new_regions})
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
            ph, p_params = _in_clause("pid", page_ids)
            p_res = await session.execute(
                text(f"SELECT id, page_number FROM pages WHERE document_id = :doc_id AND id IN ({ph})"),
                {"doc_id": doc_id_str, **p_params},
            )
            page_map = {str(row["id"]): int(row["page_number"]) for row in p_res.mappings().all()}
            await self._upsert_search_terms_in_session(session, doc_id_str, new_regions, page_map)
            await session.commit()

    async def get_regions(self, doc_id: UUID) -> list[PageTextRegion]:
        from sqlalchemy import text

        async with self._session() as session:
            res = await session.execute(
                text(
                    f"SELECT {REGION_COLUMNS} FROM text_regions "
                    "WHERE document_id = :doc_id ORDER BY reading_order ASC"
                ),
                {"doc_id": str(doc_id)},
            )
            return [_row_to_region(row, fallback_doc_id=doc_id) for row in res.mappings().all()]

    async def get_regions_by_page(self, doc_id: UUID) -> dict[int, list[PageTextRegion]]:
        from sqlalchemy import text

        async with self._session() as session:
            p_res = await session.execute(
                text("SELECT id, page_number FROM pages WHERE document_id = :doc_id"),
                {"doc_id": str(doc_id)},
            )
            page_num_by_id = {UUID(str(r["id"])): int(r["page_number"]) for r in p_res.mappings().all()}
            r_res = await session.execute(
                text(
                    f"SELECT {REGION_COLUMNS} FROM text_regions "
                    "WHERE document_id = :doc_id ORDER BY reading_order ASC"
                ),
                {"doc_id": str(doc_id)},
            )
            grouped: dict[int, list[PageTextRegion]] = {}
            for row in r_res.mappings().all():
                region = _row_to_region(row, fallback_doc_id=doc_id)
                page_number = page_num_by_id.get(region.page_id, 1)
                grouped.setdefault(page_number, []).append(region)
            return grouped

    # ------------------------------------------------------------------
    # Search, Suggest & Candidate Page Pruning (pg_trgm + B-tree)
    # ------------------------------------------------------------------

    async def suggest_terms(
        self,
        document_ids: list[UUID],
        query: str,
        limit: int | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        """Ranked autocomplete across one or many documents using PostgreSQL indexes."""
        from sqlalchemy import text

        if not document_ids:
            return ([], 0)
        raw_q = (query or "").strip()
        if not raw_q:
            return ([], 0)

        is_regex_q = raw_q.lower().startswith("regex:") or (
            raw_q.startswith("/") and raw_q.endswith("/") and len(raw_q) >= 3
        )
        is_wildcard_q = (not is_regex_q) and ("*" in raw_q or "?" in raw_q)
        safe_limit = int(limit) if (limit is not None and int(limit) > 0) else None

        doc_strs = [str(d) for d in document_ids]
        doc_ph, doc_params = _in_clause("d", doc_strs)
        candidates: dict[str, dict[str, Any]] = {}

        def _merge_rows(
            rows: list[Any],
            match_type: str,
            match_rank: int,
            exact_norm: str = "",
            exact_compact: str = "",
        ) -> None:
            for row in rows:
                t_norm = row["term_norm"]
                is_exact = bool(exact_norm and (t_norm == exact_norm or row["term_compact"] == exact_compact))
                m_type = "EXACT" if is_exact else match_type
                m_rank = 6 if is_exact else match_rank
                hits = int(row["hit_count"])
                pages = int(row["page_count"])
                mask = int(row["source_mask"])
                doc_val = str(row["document_id"])
                existing = candidates.get(t_norm)
                if existing is None:
                    candidates[t_norm] = {
                        "term": t_norm,
                        "display_term": row["display_term"],
                        "term_kind": row["term_kind"],
                        "match_type": m_type,
                        "match_rank": m_rank,
                        "hit_count": hits,
                        "page_count": pages,
                        "doc_ids": {doc_val},
                        "source_mask": mask,
                    }
                else:
                    if m_rank > existing["match_rank"]:
                        existing["match_rank"] = m_rank
                        existing["match_type"] = m_type
                    if doc_val not in existing["doc_ids"]:
                        existing["doc_ids"].add(doc_val)
                        existing["hit_count"] += hits
                        existing["page_count"] += pages
                        existing["source_mask"] |= mask

        is_tag_like = False
        async with self._session() as session:
            if is_regex_q:
                try:
                    pattern = TagNormalizer.build_regex_pattern(raw_q)
                except Exception:
                    return ([], 0)
                t_budget = _time.perf_counter()
                res = await session.execute(
                    text(f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms WHERE document_id IN ({doc_ph})"),
                    doc_params,
                )
                matched = []
                for row in res.mappings().all():
                    if _time.perf_counter() - t_budget > 0.35:
                        break
                    if pattern.search(row["term_norm"]) or pattern.search(row["display_term"]):
                        matched.append(row)
                _merge_rows(matched, "REGEX", 5)

            elif is_wildcard_q:
                wildcard_like = escape_like(raw_q.upper()).replace("*", "%").replace("?", "_")
                wildcard_rx = TagNormalizer.build_wildcard_regex(raw_q)
                res = await session.execute(
                    text(
                        f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                        f"WHERE document_id IN ({doc_ph}) AND term_norm LIKE :pat ESCAPE '\\'"
                    ),
                    {**doc_params, "pat": wildcard_like},
                )
                matched = [
                    row
                    for row in res.mappings().all()
                    if wildcard_rx.search(row["term_norm"]) or wildcard_like.strip("%_") == ""
                ]
                if not matched:
                    compact_raw = TagNormalizer.compact_suggest_term(
                        raw_q.replace("*", "\x01").replace("?", "\x02")
                    )
                    compact_like = escape_like(compact_raw).replace("\x01", "%").replace("\x02", "_")
                    res = await session.execute(
                        text(
                            f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                            f"WHERE document_id IN ({doc_ph}) AND term_compact LIKE :pat ESCAPE '\\'"
                        ),
                        {**doc_params, "pat": compact_like},
                    )
                    matched = list(res.mappings().all())
                _merge_rows(matched, "WILDCARD", 5)

            else:
                q_clean = TagNormalizer.normalize_suggest_term(raw_q)
                if not q_clean:
                    raw_upper = raw_q.upper()
                    if len(raw_upper) < 2:
                        return ([], 0)
                    q_clean = raw_upper
                q_compact = TagNormalizer.compact_suggest_term(q_clean)
                if len(q_clean) < 2 and len(q_compact) < 2:
                    return ([], 0)

                is_tag_like = any(ch.isdigit() for ch in q_clean) or any(ch in q_clean for ch in "-_/.#")
                prefix_upper = DurableRepository._prefix_upper_bound(q_clean)
                compact_upper = DurableRepository._prefix_upper_bound(q_compact) if q_compact else "\uffff"

                res = await session.execute(
                    text(
                        f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                        f"WHERE document_id IN ({doc_ph}) "
                        f"AND term_norm >= :lo AND term_norm < :hi "
                        "ORDER BY hit_count DESC, page_count DESC"
                    ),
                    {**doc_params, "lo": q_clean, "hi": prefix_upper},
                )
                _merge_rows(list(res.mappings().all()), "PREFIX", 5, exact_norm=q_clean, exact_compact=q_compact)

                if q_compact and len(q_compact) >= 2:
                    res = await session.execute(
                        text(
                            f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                            f"WHERE document_id IN ({doc_ph}) "
                            f"AND term_compact >= :lo AND term_compact < :hi "
                            "ORDER BY hit_count DESC, page_count DESC"
                        ),
                        {**doc_params, "lo": q_compact, "hi": compact_upper},
                    )
                    _merge_rows(
                        list(res.mappings().all()),
                        "COMPACT_PREFIX",
                        4,
                        exact_norm=q_clean,
                        exact_compact=q_compact,
                    )

                if len(q_compact) >= 3:
                    res = await session.execute(
                        text(
                            f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                            f"WHERE document_id IN ({doc_ph}) "
                            f"AND term_compact LIKE :pat ESCAPE '\\' "
                            "ORDER BY hit_count DESC, page_count DESC"
                        ),
                        {**doc_params, "pat": f"%{escape_like(q_compact)}%"},
                    )
                    _merge_rows(
                        list(res.mappings().all()),
                        "CONTAINS",
                        3,
                        exact_norm=q_clean,
                        exact_compact=q_compact,
                    )

                    q_skel = TagNormalizer.ocr_skeleton(q_clean)
                    confusion_rx = TagNormalizer.build_confusion_boundary_regex(q_clean)
                    if q_skel:
                        res = await session.execute(
                            text(
                                f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                                f"WHERE document_id IN ({doc_ph}) AND term_skeleton = :skel"
                            ),
                            {**doc_params, "skel": q_skel},
                        )
                        ocr_rows = [
                            row
                            for row in res.mappings().all()
                            if row["term_norm"] not in candidates
                            and (confusion_rx.search(row["term_norm"]) or is_confusion_match(q_clean, row["term_norm"]))
                        ]
                        if ocr_rows:
                            _merge_rows(ocr_rows, "OCR_CONFUSION", 2, exact_norm=q_clean, exact_compact=q_compact)

                    q_len = len(q_compact)
                    t_budget = _time.perf_counter()
                    res = await session.execute(
                        text(
                            f"SELECT {SEARCH_TERM_COLUMNS} FROM search_terms "
                            f"WHERE document_id IN ({doc_ph}) "
                            "AND CHAR_LENGTH(term_compact) BETWEEN :min_len AND :max_len"
                        ),
                        {**doc_params, "min_len": max(2, q_len - 1), "max_len": q_len + 1},
                    )
                    fuzzy_rows = []
                    for row in res.mappings().all():
                        if _time.perf_counter() - t_budget > 0.25:
                            break
                        if row["term_norm"] in candidates:
                            continue
                        if levenshtein_distance(q_compact, row["term_compact"]) <= 1:
                            fuzzy_rows.append(row)
                    if fuzzy_rows:
                        _merge_rows(fuzzy_rows, "FUZZY", 1, exact_norm=q_clean, exact_compact=q_compact)

        ranked = sorted(
            candidates.values(),
            key=lambda item: (
                -item["match_rank"],
                -(1 if (is_tag_like and item["term_kind"] == "TAG") else 0),
                -len(item["doc_ids"]),
                -item["page_count"],
                -item["hit_count"],
                len(item["term"]),
                item["term"],
            ),
        )
        total = len(ranked)
        sliced = ranked if safe_limit is None else ranked[:safe_limit]
        items = [
            {
                "term": entry["term"],
                "display_term": entry["display_term"],
                "term_kind": entry["term_kind"],
                "match_type": entry["match_type"],
                "hit_count": entry["hit_count"],
                "page_count": entry["page_count"],
                "doc_count": len(entry["doc_ids"]),
                "source_types": _format_source_types(entry["source_mask"]),
            }
            for entry in sliced
        ]
        return (items, total)

    async def suggest_phrases(
        self,
        document_ids: list[UUID],
        query: str,
        limit: int | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        """Phrase autocomplete backed by search_bigrams B-tree prefix index."""
        from sqlalchemy import text

        if not document_ids:
            return ([], 0)
        parts = [p for p in re.split(r"\s+", (query or "").strip()) if p]
        if len(parts) < 2:
            return ([], 0)
        p1 = TagNormalizer.normalize_suggest_term(parts[-2])
        p2 = TagNormalizer.normalize_suggest_term(parts[-1])
        if not p1 or not p2:
            return ([], 0)

        prefix = f"{p1} {p2}"
        upper = DurableRepository._prefix_upper_bound(prefix)
        doc_ph, doc_params = _in_clause("d", [str(d) for d in document_ids])
        merged: dict[str, dict[str, Any]] = {}

        async with self._session() as session:
            res = await session.execute(
                text(
                    "SELECT document_id, phrase_norm, display_phrase, hit_count, page_count, source_mask "
                    f"FROM search_bigrams WHERE document_id IN ({doc_ph}) "
                    "AND phrase_norm >= :lo AND phrase_norm < :hi "
                    "ORDER BY hit_count DESC, page_count DESC"
                ),
                {**doc_params, "lo": prefix, "hi": upper},
            )
            for row in res.mappings().all():
                pn = row["phrase_norm"]
                doc_val = str(row["document_id"])
                m_type = "EXACT" if pn == prefix else "PREFIX"
                existing = merged.get(pn)
                if existing is None:
                    merged[pn] = {
                        "term": pn,
                        "display_term": row["display_phrase"],
                        "term_kind": "PHRASE",
                        "match_type": m_type,
                        "hit_count": int(row["hit_count"]),
                        "page_count": int(row["page_count"]),
                        "doc_ids": {doc_val},
                        "source_mask": int(row["source_mask"]),
                    }
                elif doc_val not in existing["doc_ids"]:
                    existing["doc_ids"].add(doc_val)
                    existing["hit_count"] += int(row["hit_count"])
                    existing["page_count"] += int(row["page_count"])
                    existing["source_mask"] |= int(row["source_mask"])

        ranked = sorted(
            merged.values(),
            key=lambda it: (
                -(1 if it["match_type"] == "EXACT" else 0),
                -len(it["doc_ids"]),
                -it["page_count"],
                -it["hit_count"],
                len(it["term"]),
                it["term"],
            ),
        )
        total = len(ranked)
        sliced = ranked if (limit is None or limit <= 0) else ranked[: int(limit)]
        items = [
            {
                "term": entry["term"],
                "display_term": entry["display_term"],
                "term_kind": "PHRASE",
                "match_type": entry["match_type"],
                "hit_count": entry["hit_count"],
                "page_count": entry["page_count"],
                "doc_count": len(entry["doc_ids"]),
                "source_types": _format_source_types(entry["source_mask"]),
            }
            for entry in sliced
        ]
        return (items, total)

    async def get_vault_candidate_pages(
        self,
        document_ids: list[UUID],
        lookup_tokens: set[str],
        skeleton_tokens: set[str] | None = None,
        match_any: bool = True,
    ) -> dict[UUID, set[int]] | None:
        """Single-round-trip candidate page pruning across multiple vault documents."""
        from sqlalchemy import text

        if not document_ids or not lookup_tokens:
            return None
        norm_tokens = sorted({t.upper().strip() for t in lookup_tokens if t and t.strip()})
        if not norm_tokens:
            return None

        doc_ph, doc_params = _in_clause("d", [str(d) for d in document_ids])
        tok_ph, tok_params = _in_clause("t", norm_tokens)
        async with self._session() as session:
            missing = await session.execute(
                text(
                    f"""
                    SELECT d.id
                    FROM documents d
                    WHERE d.id IN ({doc_ph})
                      AND EXISTS (SELECT 1 FROM text_regions tr WHERE tr.document_id = d.id LIMIT 1)
                      AND NOT EXISTS (SELECT 1 FROM search_terms st WHERE st.document_id = d.id LIMIT 1)
                    LIMIT 1
                    """
                ),
                doc_params,
            )
            if missing.first() is not None:
                return None

            result: dict[UUID, set[int]] = {}
            if match_any:
                res = await session.execute(
                    text(
                        f"SELECT document_id, page_number FROM search_term_pages "
                        f"WHERE document_id IN ({doc_ph}) AND term_norm IN ({tok_ph})"
                    ),
                    {**doc_params, **tok_params},
                )
                for row in res.mappings().all():
                    result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))

                skels = sorted({s for s in (skeleton_tokens or set()) if s and len(s) >= 2})
                if skels:
                    sk_ph, sk_params = _in_clause("sk", skels)
                    sk_res = await session.execute(
                        text(
                            "SELECT stp.document_id, stp.page_number "
                            "FROM search_terms st "
                            "JOIN search_term_pages stp "
                            "  ON stp.document_id = st.document_id AND stp.term_norm = st.term_norm "
                            f"WHERE st.document_id IN ({doc_ph}) AND st.term_skeleton IN ({sk_ph})"
                        ),
                        {**doc_params, **sk_params},
                    )
                    for row in sk_res.mappings().all():
                        result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
            else:
                res = await session.execute(
                    text(
                        "SELECT document_id, page_number FROM search_term_pages "
                        f"WHERE document_id IN ({doc_ph}) AND term_norm IN ({tok_ph}) "
                        "GROUP BY document_id, page_number "
                        "HAVING COUNT(DISTINCT term_norm) >= :needed"
                    ),
                    {**doc_params, **tok_params, "needed": len(norm_tokens)},
                )
                for row in res.mappings().all():
                    result.setdefault(UUID(str(row["document_id"])), set()).add(int(row["page_number"]))
            return result

    async def search_trigram_candidate_pages(
        self,
        doc_id: UUID,
        query_tokens: set[str],
        match_any: bool = True,
    ) -> set[int] | None:
        """Uses PostgreSQL pg_trgm GIN indexes to prune matching page numbers."""
        from sqlalchemy import text

        clean_tokens = [tok.strip().strip('"').strip("'") for tok in query_tokens if tok and tok.strip()]
        clean_tokens = [tok for tok in clean_tokens if len(tok) >= 3]
        if not clean_tokens:
            return None

        matched_pages: set[int] | None = set() if match_any else None
        async with self._session() as session:
            for tok in clean_tokens:
                res = await session.execute(
                    text(
                        """
                        SELECT DISTINCT p.page_number
                        FROM text_regions tr
                        JOIN pages p ON p.id = tr.page_id
                        WHERE tr.document_id = :doc_id
                          AND (tr.normalized_text ILIKE :pat ESCAPE '\\' OR tr.raw_text ILIKE :pat ESCAPE '\\')
                        """
                    ),
                    {"doc_id": str(doc_id), "pat": f"%{escape_like(tok)}%"},
                )
                pages_for_tok = {int(row["page_number"]) for row in res.mappings().all()}
                if match_any:
                    assert matched_pages is not None
                    matched_pages.update(pages_for_tok)
                else:
                    matched_pages = pages_for_tok if matched_pages is None else (matched_pages & pages_for_tok)
                    if not matched_pages:
                        break
        return matched_pages

    async def search_fts_candidate_pages(
        self,
        doc_id: UUID,
        query_tokens: set[str],
        match_any: bool = True,
    ) -> set[int] | None:
        """Parity alias mapping SQLite FTS5 candidate lookup to PostgreSQL pg_trgm."""
        return await self.search_trigram_candidate_pages(doc_id, query_tokens, match_any=match_any)

    async def get_candidate_pages(
        self,
        doc_id: UUID,
        candidate_tokens: set[str],
        match_any: bool = True,
    ) -> set[int] | None:
        """Returns page numbers matching any/all tokens via search_term_pages, falling back to pg_trgm."""
        from sqlalchemy import text

        norm_tokens = sorted({t.upper().strip() for t in candidate_tokens if t and t.strip()})
        if not norm_tokens:
            return None

        async with self._session() as session:
            if match_any:
                tok_ph, tok_params = _in_clause("t", norm_tokens)
                res = await session.execute(
                    text(
                        f"SELECT DISTINCT page_number FROM search_term_pages "
                        f"WHERE document_id = :doc_id AND term_norm IN ({tok_ph})"
                    ),
                    {"doc_id": str(doc_id), **tok_params},
                )
                pages = {int(row["page_number"]) for row in res.mappings().all()}
            else:
                tok_ph, tok_params = _in_clause("t", norm_tokens)
                res = await session.execute(
                    text(
                        "SELECT page_number FROM search_term_pages "
                        f"WHERE document_id = :doc_id AND term_norm IN ({tok_ph}) "
                        "GROUP BY page_number HAVING COUNT(DISTINCT term_norm) >= :needed"
                    ),
                    {"doc_id": str(doc_id), **tok_params, "needed": len(norm_tokens)},
                )
                pages = {int(row["page_number"]) for row in res.mappings().all()}

        if pages:
            return pages
        return await self.search_trigram_candidate_pages(doc_id, set(norm_tokens), match_any=match_any)

    # ------------------------------------------------------------------
    # Storage Quotas, Exports, Idempotency, Audit & Verification
    # ------------------------------------------------------------------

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
                text("DELETE FROM idempotency_keys WHERE scope_key = :scope_key AND expires_at <= :now"),
                {"scope_key": scope_key, "now": now},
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

    async def complete_idempotency_key(self, scope_key: str, response_status: int, response_body: Any) -> None:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text(
                    """
                    UPDATE idempotency_keys
                    SET status = 'COMPLETED',
                        response_status = :status,
                        response_body = CAST(:body AS jsonb)
                    WHERE scope_key = :scope_key
                    """
                ),
                {
                    "scope_key": scope_key,
                    "status": int(response_status),
                    "body": json.dumps(response_body, default=str),
                },
            )
            await session.commit()

    async def release_idempotency_key(self, scope_key: str) -> None:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text("DELETE FROM idempotency_keys WHERE scope_key = :scope_key AND status = 'IN_PROGRESS'"),
                {"scope_key": scope_key},
            )
            await session.commit()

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
                    "document_id": str(export_data["document_id"]) if export_data.get("document_id") else None,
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

    async def mark_expired_exports(self, file_paths: list[str]) -> int:
        from sqlalchemy import text

        if not file_paths:
            return 0
        fp_ph, fp_params = _in_clause("fp", file_paths)
        async with self._session() as session:
            res = await session.execute(
                text(
                    f"UPDATE exports SET status = 'EXPIRED' "
                    f"WHERE file_path IN ({fp_ph}) AND status != 'EXPIRED'"
                ),
                fp_params,
            )
            await session.commit()
            return int(res.rowcount or 0)

    async def record_audit_log(
        self,
        actor_id: str,
        role: str,
        organization_id: str,
        action: str,
        resource_type: str,
        resource_id: str | None = None,
        workstation_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        from sqlalchemy import text

        async with self._session() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO audit_logs (
                        id, actor_id, role, organization_id, workstation_id,
                        action, resource_type, resource_id, metadata, created_at
                    ) VALUES (
                        :id, :actor_id, :role, :org_id, :ws_id,
                        :action, :resource_type, :resource_id, CAST(:metadata AS jsonb), :created_at
                    )
                    """
                ),
                {
                    "id": str(uuid4()),
                    "actor_id": actor_id,
                    "role": role,
                    "org_id": organization_id,
                    "ws_id": workstation_id,
                    "action": action,
                    "resource_type": resource_type,
                    "resource_id": resource_id,
                    "metadata": json.dumps(metadata or {}, default=str),
                    "created_at": datetime.now(timezone.utc),
                },
            )
            await session.commit()

    async def record_hit_verification(
        self,
        document_id: UUID,
        page_number: int,
        hit_text: str,
        decision: str,
        reviewer: str,
        notes: str | None = None,
    ) -> UUID:
        from sqlalchemy import text

        verif_id = uuid4()
        async with self._session() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO hit_verifications (
                        id, document_id, page_number, hit_text, decision, reviewer, notes
                    ) VALUES (
                        :id, :doc_id, :page_number, :hit_text, :decision, :reviewer, :notes
                    )
                    """
                ),
                {
                    "id": str(verif_id),
                    "doc_id": str(document_id),
                    "page_number": int(page_number),
                    "hit_text": hit_text,
                    "decision": decision,
                    "reviewer": reviewer,
                    "notes": notes,
                },
            )
            await session.commit()
        return verif_id

    # ------------------------------------------------------------------
    # Offload & Full Scope Wipe
    # ------------------------------------------------------------------

    async def delete_idempotency_keys_for_scope(
        self,
        org_id: str | None,
        workstation_id: str | None,
        *,
        session: Any | None = None,
    ) -> None:
        """Deletes scoped idempotency keys safely with escaped LIKE wildcards."""
        from sqlalchemy import text

        async def _run(active_session: Any) -> None:
            if org_id is None and workstation_id is None:
                await active_session.execute(text("DELETE FROM idempotency_keys"))
            elif org_id is not None and workstation_id is not None:
                pattern = f"{escape_like(org_id)}:{escape_like(workstation_id)}:%"
                await active_session.execute(
                    text("DELETE FROM idempotency_keys WHERE scope_key LIKE :pat ESCAPE '\\'"),
                    {"pat": pattern},
                )
            elif org_id is not None:
                pattern = f"{escape_like(org_id)}:%"
                await active_session.execute(
                    text("DELETE FROM idempotency_keys WHERE scope_key LIKE :pat ESCAPE '\\'"),
                    {"pat": pattern},
                )
            else:
                pattern = f"%:{escape_like(workstation_id or '')}:%"
                await active_session.execute(
                    text("DELETE FROM idempotency_keys WHERE scope_key LIKE :pat ESCAPE '\\'"),
                    {"pat": pattern},
                )

        if session is not None:
            await _run(session)
            return
        async with self._session() as own_session:
            await _run(own_session)
            await own_session.commit()

    async def offload_document(self, doc_id: UUID, purge_vault: bool = False) -> dict[str, Any]:
        """Removes document records atomically when purge_vault=True and unlinks unreferenced files."""
        from sqlalchemy import text

        doc_id_str = str(doc_id)
        if not purge_vault:
            return {
                "document_id": doc_id_str,
                "status": "OFFLOADED",
                "evicted_pages": 0,
                "evicted_regions": 0,
                "purged_file": False,
                "purge_vault": False,
                "deleted_records": 0,
            }

        deleted_records = 0
        storage_path: str | None = None
        should_unlink = False
        async with self._session() as session:
            doc_res = await session.execute(
                text("SELECT storage_path FROM documents WHERE id = :id"),
                {"id": doc_id_str},
            )
            doc_row = doc_res.mappings().first()
            if doc_row and doc_row["storage_path"]:
                storage_path = str(doc_row["storage_path"])

            for tbl in _DOC_LINKED_TABLES:
                res = await session.execute(
                    text(f"DELETE FROM {tbl} WHERE document_id = :id"),
                    {"id": doc_id_str},
                )
                if tbl in ("text_regions", "pages", "hit_verifications"):
                    deleted_records += int(res.rowcount or 0)

            d_res = await session.execute(text("DELETE FROM documents WHERE id = :id"), {"id": doc_id_str})
            deleted_records += int(d_res.rowcount or 0)

            if storage_path:
                cnt_res = await session.execute(
                    text("SELECT COUNT(*) FROM documents WHERE storage_path = :sp AND id != :id"),
                    {"sp": storage_path, "id": doc_id_str},
                )
                should_unlink = int(cnt_res.scalar_one() or 0) == 0

            await session.commit()

        purged_file = False
        if should_unlink and storage_path:
            p = Path(storage_path)
            if p.exists() and p.is_file() and "tests/corpus" not in str(p):
                p.unlink()
                purged_file = True

        return {
            "document_id": doc_id_str,
            "status": "OFFLOADED",
            "evicted_pages": 0,
            "evicted_regions": 0,
            "purged_file": purged_file,
            "purge_vault": True,
            "deleted_records": deleted_records,
        }

    async def wipe_scope_data(
        self,
        org_id: str | None = None,
        workstation_id: str | None = None,
    ) -> dict[str, Any]:
        """Atomically deletes all persisted data for the given (org_id, workstation_id) scope."""
        from sqlalchemy import text

        clauses: list[str] = []
        scope_params: dict[str, Any] = {}
        if org_id is not None:
            clauses.append("organization_id = :org_id")
            scope_params["org_id"] = org_id
        if workstation_id is not None:
            clauses.append("workstation_id = :ws_id")
            scope_params["ws_id"] = workstation_id
        scope_where = " AND ".join(clauses) if clauses else "1=1"

        doc_ids: list[str] = []
        candidate_storage_paths: set[str] = set()
        export_ids: list[str] = []
        export_file_paths: set[str] = set()
        unreferenced_storage_paths: list[str] = []
        remaining_documents = 0
        remaining_exports = 0

        async with self._session() as session:
            doc_res = await session.execute(
                text(f"SELECT id, storage_path FROM documents WHERE {scope_where}"),
                scope_params,
            )
            for row in doc_res.mappings().all():
                doc_ids.append(str(row["id"]))
                if row["storage_path"]:
                    candidate_storage_paths.add(str(row["storage_path"]))

            export_clauses = [f"({scope_where})"]
            export_params = dict(scope_params)
            if doc_ids:
                doc_ph, doc_in_params = _in_clause("ed", doc_ids)
                export_clauses.append(f"document_id IN ({doc_ph})")
                export_params.update(doc_in_params)
            exp_res = await session.execute(
                text(f"SELECT export_id, file_path FROM exports WHERE {' OR '.join(export_clauses)}"),
                export_params,
            )
            for row in exp_res.mappings().all():
                export_ids.append(str(row["export_id"]))
                if row["file_path"]:
                    export_file_paths.add(str(row["file_path"]))

            if doc_ids:
                for i in range(0, len(doc_ids), 500):
                    batch = doc_ids[i : i + 500]
                    b_ph, b_params = _in_clause("bd", batch)
                    for tbl in _DOC_LINKED_TABLES:
                        await session.execute(
                            text(f"DELETE FROM {tbl} WHERE document_id IN ({b_ph})"),
                            b_params,
                        )
                    await session.execute(text(f"DELETE FROM documents WHERE id IN ({b_ph})"), b_params)

            if export_ids:
                for i in range(0, len(export_ids), 500):
                    batch = export_ids[i : i + 500]
                    e_ph, e_params = _in_clause("be", batch)
                    await session.execute(text(f"DELETE FROM exports WHERE export_id IN ({e_ph})"), e_params)

            await self.delete_idempotency_keys_for_scope(org_id, workstation_id, session=session)
            await session.execute(text(f"DELETE FROM audit_logs WHERE {scope_where}"), scope_params)

            for sp in sorted(candidate_storage_paths):
                cnt_res = await session.execute(
                    text("SELECT COUNT(*) FROM documents WHERE storage_path = :sp"),
                    {"sp": sp},
                )
                if int(cnt_res.scalar_one() or 0) == 0:
                    unreferenced_storage_paths.append(sp)

            rem_docs_res = await session.execute(text("SELECT COUNT(*) FROM documents"))
            remaining_documents = int(rem_docs_res.scalar_one() or 0)
            rem_exps_res = await session.execute(text("SELECT COUNT(*) FROM exports"))
            remaining_exports = int(rem_exps_res.scalar_one() or 0)

            await session.commit()

        return {
            "doc_ids": doc_ids,
            "unreferenced_storage_paths": unreferenced_storage_paths,
            "export_file_paths": sorted(export_file_paths),
            "purged_documents": len(doc_ids),
            "purged_exports": len(export_ids),
            "remaining_documents": remaining_documents,
            "remaining_exports": remaining_exports,
        }
