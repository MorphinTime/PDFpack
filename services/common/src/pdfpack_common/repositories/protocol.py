"""
Storage repository protocol shared by SQLite WAL (current single-node backend)
and the PostgreSQL 16 adapter planned for multi-replica / 200-user scale.
"""

from __future__ import annotations

from typing import Any, List, Optional, Protocol, Tuple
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
