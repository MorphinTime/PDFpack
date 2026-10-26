"""
Unit and integration tests for bypass search / indexing mechanism.
Verifies instant loading, inventory generation, WorkPack export exemption,
and on-demand indexing activation.
"""

from pathlib import Path
from uuid import UUID
import pytest
from httpx import AsyncClient, ASGITransport
from pdfpack_api.main import app
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.repository import repo

CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"


@pytest.mark.anyio
async def test_bypass_indexing_upload_and_export():
    assert DIGITAL_PDF.exists()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Upload with skip_indexing=True
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("digital_sample.pdf", f, "application/pdf")}
            data = {"orientation": 0, "is_engineering_drawing": False, "skip_indexing": True}
            upload_res = await client.post("/api/v1/documents/upload", files=files, data=data)

        assert upload_res.status_code == 202
        upload_data = upload_res.json()
        doc_id = upload_data["document_id"]

        # Run process_document_pipeline with skip_indexing=True (synchronous test execution)
        doc = repo.get_document(UUID(doc_id))
        vault_path = Path(doc["storage_path"])
        await DocumentService.process_document_pipeline(
            document_id=UUID(doc_id),
            pdf_path=vault_path,
            skip_indexing=True,
        )

        # 2. Check document status: should be READY_FOR_SEARCH, indexing_bypassed=True, total_pages=3
        status_res = await client.get(f"/api/v1/documents/{doc_id}")
        assert status_res.status_code == 200
        status_data = status_res.json()
        assert status_data["total_pages"] == 3
        assert status_data["indexing_bypassed"] is True
        assert status_data["status"] == "READY_FOR_SEARCH"

        # 3. Export WorkPack containing Sheet 1 & 2 without unindexed warning blocks
        export_payload = {
            "items": [
                {"document_id": doc_id, "page_number": 1, "slice_name": "Sheet 1"},
                {"document_id": doc_id, "page_number": 2, "slice_name": "Sheet 2"},
            ],
            "title": "Quick Mode WorkPack",
            "insert_manifest_cover": True,
        }
        export_res = await client.post("/api/v1/workpack/export", json=export_payload)
        assert export_res.status_code == 201, f"Export failed: {export_res.text}"
        export_data = export_res.json()
        assert export_data["integrity_verified"] is True
        assert export_data["output_pages"] == 3  # 1 cover page + 2 sheets

        # 4. Trigger on-demand indexing via POST /documents/{id}/index
        index_res = await client.post(f"/api/v1/documents/{doc_id}/index")
        assert index_res.status_code == 202
        assert index_res.json()["status"] == "VALIDATING"

        # Run full pipeline to complete indexing
        await DocumentService.process_document_pipeline(
            document_id=UUID(doc_id),
            pdf_path=vault_path,
            skip_indexing=False,
        )

        # Verify indexing is no longer bypassed
        updated_status_res = await client.get(f"/api/v1/documents/{doc_id}")
        assert updated_status_res.status_code == 200
        updated_data = updated_status_res.json()
        assert updated_data["indexing_bypassed"] is False
