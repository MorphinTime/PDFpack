"""Shared SQLite connection guard, LIKE escaping, and explicit column lists."""

from __future__ import annotations

import sqlite3

DOCUMENT_COLUMNS = (
    "id, original_filename, storage_path, sha256_hash, file_size_bytes, "
    "total_pages, status, status_details, organization_id, uploaded_by, "
    "workstation_id, created_at"
)

PAGE_COLUMNS = (
    "id, document_id, page_number, width_points, height_points, "
    "rotation_degrees, route, status, native_char_count, warning_details"
)

EXPORT_COLUMNS = (
    "export_id, document_id, file_path, status, output_pages, source_sha256, "
    "output_sha256, integrity_verified, download_url, filename, expires_at, "
    "organization_id, workstation_id"
)

REGION_COLUMNS = (
    "id, document_id, page_id, source_type, raw_text, normalized_text, "
    "bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind"
)

SEARCH_TERM_COLUMNS = (
    "document_id, term_norm, term_compact, display_term, term_kind, "
    "hit_count, page_count, source_mask"
)

SEARCH_SPEC_COLUMNS = (
    "id, document_id, page_number, region_id, dimension, canonical_value, "
    "raw_unit, raw_text, source_type"
)

DOC_SEARCH_STATS_COLUMNS = (
    "document_id, total_pages, total_tokens, avg_page_tokens"
)


class ClosingConnection(sqlite3.Connection):
    """SQLite connection that ALWAYS closes its FD on context-manager exit."""

    def __exit__(self, exc_type, exc_val, exc_tb):
        try:
            return super().__exit__(exc_type, exc_val, exc_tb)
        finally:
            self.close()


def escape_like(value: str) -> str:
    """Escapes SQL LIKE wildcards (\\, %, _) for use with ESCAPE '\\'."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
