"""
Storage repository protocol shared by SQLite WAL (current single-node backend)
and the PostgreSQL 16 adapter planned for multi-replica / 200-user scale.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Protocol, Set, Tuple
from uuid import UUID

from pdfpack_common.models import DocStatus, PageInventoryRecord, PageStatus, PageTextRegion


class RepositoryProtocol(Protocol):
    def create_document(
        self,
        doc_id: UUID,
        filename: str,
        storage_path: str,
        sha256: str,
        file_size: int,
        organization_id: str = "org_default",
        uploaded_by: str = "pdfpack_engineer",
        workstation_id: Optional[str] = None,
    ) -> dict: ...

    def get_document(self, doc_id: UUID) -> Optional[dict]: ...

    def list_documents(
        self,
        org_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
    ) -> List[dict]: ...

    def update_document_status(
        self,
        doc_id: UUID,
        status: DocStatus,
        details: Optional[dict] = None,
    ) -> None: ...

    def update_document_total_pages(self, doc_id: UUID, total_pages: int) -> None: ...

    def add_page(self, doc_id: UUID, page_record: PageInventoryRecord) -> UUID: ...

    def get_pages(self, doc_id: UUID) -> List[dict]: ...

    def update_page_status(
        self,
        doc_id: UUID,
        page_number: int,
        status: PageStatus,
        warning: Optional[str] = None,
    ) -> None: ...

    def add_regions(self, doc_id: UUID, new_regions: List[PageTextRegion]) -> None: ...

    def get_regions(self, doc_id: UUID) -> List[PageTextRegion]: ...

    def get_regions_for_pages(
        self,
        doc_id: UUID,
        page_numbers: Set[int],
    ) -> Dict[int, List[PageTextRegion]]: ...

    def has_complete_lexicon(self, document_ids: List[UUID]) -> bool: ...

    def get_symspell_candidate_pages(
        self,
        document_ids: List[UUID],
        delete_keys: Set[str],
    ) -> Optional[Dict[UUID, Set[int]]]: ...

    def get_bigram_candidate_pages(
        self,
        document_ids: List[UUID],
        bigrams: List[str],
    ) -> Optional[Dict[UUID, Set[int]]]: ...

    def get_spec_candidate_pages(
        self,
        document_ids: List[UUID],
        dimension: str,
        min_value: Optional[float],
        max_value: Optional[float],
        inclusive_min: bool = True,
        inclusive_max: bool = True,
    ) -> Optional[Dict[UUID, Set[int]]]: ...

    def get_skeleton_candidate_pages(
        self,
        document_ids: List[UUID],
        skeleton_tokens: Set[str],
    ) -> Optional[Dict[UUID, Set[int]]]: ...

    def search_fts_literal_pages(
        self,
        document_ids: List[UUID],
        literals: List[str],
        match_any: bool = False,
    ) -> Optional[Dict[UUID, Set[int]]]: ...

    def get_posting_df_and_stats(
        self,
        doc_id: UUID,
        terms: Set[str],
        page_numbers: Optional[Set[int]] = None,
    ) -> Dict[str, Any]: ...

    def suggest_terms(
        self,
        document_ids: List[UUID],
        query: str,
        limit: Optional[int] = None,
        source_types: Optional[List[str]] = None,
    ) -> Tuple[List[dict], int]: ...

    def suggest_phrases(
        self,
        document_ids: List[UUID],
        query: str,
        limit: Optional[int] = None,
        source_types: Optional[List[str]] = None,
    ) -> Tuple[List[dict], int]: ...

    def save_export(self, export_data: dict) -> None: ...

    def get_export(self, export_id: UUID | str) -> Optional[dict]: ...

    def claim_indexing_lock(self, doc_id: UUID) -> bool: ...

    def claim_idempotency_key(self, scope_key: str, request_hash: str) -> Tuple[str, Optional[dict]]: ...

    def complete_idempotency_key(self, scope_key: str, response_status: int, response_body: Any) -> None: ...

    def release_idempotency_key(self, scope_key: str) -> None: ...

    def get_scope_storage_bytes(
        self,
        organization_id: Optional[str] = None,
        workstation_id: Optional[str] = None,
    ) -> int: ...

    def check_health(self) -> bool: ...

    def offload_document(self, doc_id: UUID, purge_vault: bool = False) -> dict: ...

    def wipe_scope_data(
        self,
        org_id: Optional[str],
        workstation_id: Optional[str],
    ) -> dict: ...
