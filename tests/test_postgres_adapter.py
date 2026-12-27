"""Unit checks for the PostgreSQL 16 repository adapter and backend selector."""

from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from pdfpack_common.models import DocStatus, PageStatus
from pdfpack_common.repositories.postgres import AsyncPostgresRepository, get_active_backend_name


class _FakeMappings:
    def __init__(self, rows):
        self._rows = rows

    def first(self):
        return self._rows[0] if self._rows else None

    def all(self):
        return list(self._rows)


class _FakeResult:
    def __init__(self, rows=None, scalar=None, rowcount=0):
        self._rows = rows or []
        self._scalar = scalar
        self.rowcount = rowcount

    def mappings(self):
        return _FakeMappings(self._rows)

    def first(self):
        return self._rows[0] if self._rows else None

    def scalar_one(self):
        return self._scalar


class _FakeSession:
    def __init__(self, handler):
        self._handler = handler
        self.executed: list[tuple[str, object]] = []
        self.committed = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        self.executed.append((sql, params))
        return self._handler(sql, params)

    async def commit(self):
        self.committed = True


def _make_repo_with_fake_session(handler):
    repo = AsyncPostgresRepository("postgresql+asyncpg://u:p@localhost:5432/pdfpack_db")
    sessions: list[_FakeSession] = []

    def _factory():
        s = _FakeSession(handler)
        sessions.append(s)
        return s

    return repo, _factory, sessions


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


def test_async_postgres_repository_exposes_full_protocol_contract():
    repo = AsyncPostgresRepository("postgresql+asyncpg://u:p@localhost:5432/pdfpack_db")
    for name in (
        "check_health",
        "create_document",
        "get_document",
        "list_documents",
        "update_document_status",
        "update_document_total_pages",
        "claim_indexing_lock",
        "add_page",
        "get_pages",
        "update_page_status",
        "add_regions",
        "get_regions",
        "get_regions_for_pages",
        "get_regions_by_page",
        "has_complete_lexicon",
        "get_symspell_candidate_pages",
        "get_bigram_candidate_pages",
        "get_spec_candidate_pages",
        "get_skeleton_candidate_pages",
        "search_fts_literal_pages",
        "get_posting_df_and_stats",
        "suggest_terms",
        "suggest_phrases",
        "get_vault_candidate_pages",
        "search_trigram_candidate_pages",
        "search_fts_candidate_pages",
        "get_candidate_pages",
        "get_scope_storage_bytes",
        "claim_idempotency_key",
        "complete_idempotency_key",
        "release_idempotency_key",
        "save_export",
        "get_export",
        "mark_expired_exports",
        "record_audit_log",
        "record_hit_verification",
        "delete_idempotency_keys_for_scope",
        "offload_document",
        "wipe_scope_data",
    ):
        assert callable(getattr(repo, name)), f"Missing method {name}"


def test_suggest_terms_merges_and_ranks_exact_over_prefix():
    doc_id = uuid4()

    def handler(sql, params):
        if "term_norm >= :lo" in sql:
            return _FakeResult(
                rows=[
                    {
                        "document_id": str(doc_id),
                        "term_norm": "PT-001A",
                        "term_compact": "PT001A",
                        "display_term": "PT-001A",
                        "term_kind": "TAG",
                        "hit_count": 3,
                        "page_count": 2,
                        "source_mask": 1,
                    },
                    {
                        "document_id": str(doc_id),
                        "term_norm": "PT-001",
                        "term_compact": "PT001",
                        "display_term": "PT-001",
                        "term_kind": "TAG",
                        "hit_count": 1,
                        "page_count": 1,
                        "source_mask": 3,
                    },
                ]
            )
        return _FakeResult(rows=[])

    repo, factory, _ = _make_repo_with_fake_session(handler)
    with patch("pdfpack_common.repositories.postgres.get_session_factory", return_value=factory):
        items, total = asyncio.run(repo.suggest_terms([doc_id], "PT-001", limit=10))
    assert total == 2
    assert items[0]["term"] == "PT-001"
    assert items[0]["match_type"] == "EXACT"
    assert items[0]["source_types"] == ["NATIVE", "OCR"]
    assert items[1]["term"] == "PT-001A"
    assert items[1]["match_type"] == "PREFIX"


def test_postgres_suggest_filters_by_source_types():
    doc_id = uuid4()

    def handler(sql, params):
        if "search_terms" in sql and "term_norm >= :lo" in sql:
            return _FakeResult(
                rows=[
                    {
                        "document_id": str(doc_id),
                        "term_norm": "VALVE-NAT",
                        "term_compact": "VALVENAT",
                        "display_term": "VALVE-NAT",
                        "term_kind": "TAG",
                        "hit_count": 2,
                        "page_count": 1,
                        "source_mask": 1,
                    },
                    {
                        "document_id": str(doc_id),
                        "term_norm": "VALVE-OCR",
                        "term_compact": "VALVEOCR",
                        "display_term": "VALVE-OCR",
                        "term_kind": "TAG",
                        "hit_count": 1,
                        "page_count": 1,
                        "source_mask": 2,
                    },
                ]
            )
        if "search_bigrams" in sql:
            return _FakeResult(
                rows=[
                    {
                        "document_id": str(doc_id),
                        "phrase_norm": "VALVE CONTROL",
                        "display_phrase": "Valve Control",
                        "hit_count": 1,
                        "page_count": 1,
                        "source_mask": 1,
                    },
                    {
                        "document_id": str(doc_id),
                        "phrase_norm": "VALVE CHECK",
                        "display_phrase": "Valve Check",
                        "hit_count": 1,
                        "page_count": 1,
                        "source_mask": 2,
                    },
                ]
            )
        return _FakeResult(rows=[])

    repo, factory, _ = _make_repo_with_fake_session(handler)
    with patch("pdfpack_common.repositories.postgres.get_session_factory", return_value=factory):
        ocr_items, ocr_total = asyncio.run(repo.suggest_terms([doc_id], "VALVE", source_types=["OCR"]))
        nat_phrases, nat_p_total = asyncio.run(repo.suggest_phrases([doc_id], "VALVE CO", source_types=["NATIVE"]))
    assert ocr_total == 1
    assert [i["term"] for i in ocr_items] == ["VALVE-OCR"]
    assert nat_p_total == 1
    assert [i["term"] for i in nat_phrases] == ["VALVE CONTROL"]


def test_wipe_scope_data_escapes_wildcards_and_deletes_all_tables():
    doc_id = str(uuid4())
    exp_id = str(uuid4())

    def handler(sql, params):
        if "SELECT id, storage_path FROM documents" in sql:
            return _FakeResult(rows=[{"id": doc_id, "storage_path": "/data/vault/a.pdf"}])
        if "SELECT export_id, file_path FROM exports" in sql:
            return _FakeResult(rows=[{"export_id": exp_id, "file_path": "/data/vault/exp.pdf"}])
        if "SELECT COUNT(*)" in sql:
            return _FakeResult(scalar=0)
        return _FakeResult(rowcount=1)

    repo, factory, sessions = _make_repo_with_fake_session(handler)
    with patch("pdfpack_common.repositories.postgres.get_session_factory", return_value=factory):
        summary = asyncio.run(repo.wipe_scope_data(org_id="org_1", workstation_id="ws_100%"))

    assert summary["purged_documents"] == 1
    assert summary["purged_exports"] == 1
    assert summary["unreferenced_storage_paths"] == ["/data/vault/a.pdf"]
    assert summary["export_file_paths"] == ["/data/vault/exp.pdf"]
    assert sessions[0].committed is True
    idem_calls = [(sql, p) for sql, p in sessions[0].executed if "DELETE FROM idempotency_keys" in sql]
    assert len(idem_calls) == 1
    assert "ESCAPE '\\'" in idem_calls[0][0]
    assert idem_calls[0][1] == {"pat": r"org\_1:ws\_100\%:%"}


def test_lock_page_status_idempotency_and_offload():
    doc_id = uuid4()

    def handler(sql, params):
        if "SELECT storage_path FROM documents" in sql:
            return _FakeResult(rows=[{"storage_path": "/tmp/does-not-exist-pdfpack.pdf"}])
        if "SELECT COUNT(*)" in sql:
            return _FakeResult(scalar=1)
        return _FakeResult(rowcount=1)

    repo, factory, sessions = _make_repo_with_fake_session(handler)
    with patch("pdfpack_common.repositories.postgres.get_session_factory", return_value=factory):
        assert asyncio.run(repo.claim_indexing_lock(doc_id)) is True
        asyncio.run(repo.update_page_status(doc_id, 2, PageStatus.INDEXED))
        asyncio.run(repo.complete_idempotency_key("k1", 200, {"ok": True}))
        asyncio.run(repo.release_idempotency_key("k1"))
        assert asyncio.run(repo.mark_expired_exports(["/data/vault/e1.pdf"])) == 1
        asyncio.run(repo.record_audit_log("u1", "engineer", "org1", "DELETE", "document", str(doc_id)))
        vid = asyncio.run(repo.record_hit_verification(doc_id, 1, "PT-101", "CONFIRMED", "rev1"))
        assert vid is not None
        offloaded = asyncio.run(repo.offload_document(doc_id, purge_vault=True))
    assert offloaded["purged_file"] is False
    assert offloaded["purge_vault"] is True
    assert offloaded["deleted_records"] == 4
    assert all(s.committed for s in sessions)
    assert DocStatus.VALIDATING.value == "VALIDATING"
