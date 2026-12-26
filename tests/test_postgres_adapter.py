"""Unit checks for the PostgreSQL 16 repository adapter and backend selector."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

from pdfpack_common.repositories.postgres import AsyncPostgresRepository, get_active_backend_name


def test_postgres_adapter_contains_no_select_star():
    src = Path("services/common/src/pdfpack_common/repositories/postgres.py").read_text(encoding="utf-8")
    assert "SELECT *" not in src


def test_postgres_migration_schema_parity():
    sql = Path("services/common/migrations/001_postgres_schema.sql").read_text(encoding="utf-8")
    for table in (
        "documents",
        "pages",
        "text_regions",
        "search_terms",
        "search_bigrams",
        "exports",
        "hit_verifications",
        "idempotency_keys",
        "audit_logs",
    ):
        assert f"CREATE TABLE IF NOT EXISTS {table}" in sql
    assert "gin_trgm_ops" in sql


def test_backend_selector_respects_flag_and_url():
    with (
        patch("pdfpack_common.repositories.postgres.is_postgres_enabled", return_value=False),
        patch("pdfpack_common.repositories.postgres.get_database_url", return_value="postgresql+asyncpg://u:p@h/db"),
    ):
        assert get_active_backend_name() == "sqlite"

    with (
        patch("pdfpack_common.repositories.postgres.is_postgres_enabled", return_value=True),
        patch("pdfpack_common.repositories.postgres.get_database_url", return_value="postgresql+asyncpg://u:p@h/db"),
    ):
        assert get_active_backend_name() == "postgres"


def test_async_postgres_repository_exposes_core_contract():
    repo = AsyncPostgresRepository("postgresql+asyncpg://u:p@localhost:5432/pdfpack_db")
    for name in (
        "check_health",
        "create_document",
        "get_document",
        "list_documents",
        "update_document_status",
        "update_document_total_pages",
        "add_page",
        "get_pages",
        "add_regions",
        "get_scope_storage_bytes",
        "claim_idempotency_key",
        "save_export",
        "get_export",
        "delete_idempotency_keys_for_scope",
    ):
        assert callable(getattr(repo, name)), f"Missing method {name}"
