"""
PDFpack Storage Repository Layer.
Manages document records, page metadata, indexed text regions, and export manifests.
"""

from __future__ import annotations

from typing import Dict, List, Optional
from uuid import UUID, uuid4
from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageTextRegion,
    PageInventoryRecord,
    SearchHit,
    ExportResponse,
)


class InMemoryRepository:
    """
    High-performance in-memory repository for local development and test isolation,
    mirrored with the PostgreSQL schema specification.
    """

    def __init__(self) -> None:
        self.documents: Dict[UUID, dict] = {}
        self.pages: Dict[UUID, List[dict]] = {}
        self.regions: Dict[UUID, List[PageTextRegion]] = {}
        self.exports: Dict[UUID, dict] = {}

    def create_document(
        self,
        doc_id: UUID,
        filename: str,
        storage_path: str,
        sha256: str,
        file_size: int,
    ) -> dict:
        doc = {
            "id": doc_id,
            "original_filename": filename,
            "storage_path": storage_path,
            "sha256_hash": sha256,
            "file_size_bytes": file_size,
            "total_pages": 0,
            "status": DocStatus.CREATED,
            "status_details": {},
            "unindexed_pages": [],
        }
        self.documents[doc_id] = doc
        self.pages[doc_id] = []
        self.regions[doc_id] = []
        return doc

    def get_document(self, doc_id: UUID) -> Optional[dict]:
        return self.documents.get(doc_id)

    def update_document_status(
        self,
        doc_id: UUID,
        status: DocStatus,
        details: Optional[dict] = None,
    ) -> None:
        if doc_id in self.documents:
            self.documents[doc_id]["status"] = status
            if details:
                self.documents[doc_id]["status_details"].update(details)

    def add_page(self, doc_id: UUID, page_record: PageInventoryRecord) -> UUID:
        page_id = uuid4()
        record = {
            "id": page_id,
            "document_id": doc_id,
            "page_number": page_record.page_number,
            "width_points": page_record.width_points,
            "height_points": page_record.height_points,
            "rotation_degrees": page_record.rotation_degrees,
            "route": page_record.route,
            "status": PageStatus.PENDING,
            "native_char_count": page_record.native_char_count,
            "warning_details": None,
        }
        self.pages[doc_id].append(record)
        return page_id

    def update_page_status(
        self,
        doc_id: UUID,
        page_number: int,
        status: PageStatus,
        warning: Optional[str] = None,
    ) -> None:
        for p in self.pages.get(doc_id, []):
            if p["page_number"] == page_number:
                p["status"] = status
                p["warning_details"] = warning
                break

    def add_regions(self, doc_id: UUID, new_regions: List[PageTextRegion]) -> None:
        if doc_id not in self.regions:
            self.regions[doc_id] = []
        self.regions[doc_id].extend(new_regions)

    def get_regions(self, doc_id: UUID) -> List[PageTextRegion]:
        return self.regions.get(doc_id, [])

    def save_export(self, export_data: dict) -> None:
        self.exports[export_data["export_id"]] = export_data

    def get_export(self, export_id: UUID) -> Optional[dict]:
        return self.exports.get(export_id)


repo = InMemoryRepository()
