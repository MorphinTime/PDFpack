"""
End-to-end API integration tests.
Tests all endpoints from Docs/Architecture.md Section 6.
"""

from pathlib import Path
import pytest
from httpx import AsyncClient, ASGITransport
from pdfpack_api.main import app
from pdfpack_api.services.document_service import DocumentService


CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"


@pytest.mark.anyio
async def test_health_check_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "healthy"
        assert data["airgap_mode"] is True


@pytest.mark.anyio
async def test_e2e_document_upload_search_export(tmp_path):
    assert DIGITAL_PDF.exists()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Step 1: Upload document
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("digital_sample.pdf", f, "application/pdf")}
            upload_res = await client.post("/api/v1/documents/upload", files=files)

        assert upload_res.status_code == 202
        upload_data = upload_res.json()
        doc_id = upload_data["document_id"]
        assert upload_data["status"] == "VALIDATING"
        assert upload_data["sha256"] is not None

        # Step 2: Manually invoke background pipeline to guarantee synchronous completion in test
        vault_path = Path(DIGITAL_PDF)
        await DocumentService.process_document_pipeline(
            document_id=doc_id,
            pdf_path=vault_path,
        )

        # Step 3: Check document status
        status_res = await client.get(f"/api/v1/documents/{doc_id}")
        assert status_res.status_code == 200
        status_data = status_res.json()
        assert status_data["total_pages"] == 3
        assert status_data["status"] in ("READY_FOR_SEARCH", "COMPLETED_WITH_WARNINGS")

        # Step 4: Execute Deterministic Search for 'PT 001A'
        search_payload = {
            "query": "PT 001A",
            "modes": ["EXACT_NATIVE", "EXACT_OCR", "NORMALIZED_VARIANT", "OCR_CONFUSION"],
            "include_fuzzy": False,
            "case_sensitive": False,
        }
        search_res = await client.post(f"/api/v1/documents/{doc_id}/search", json=search_payload)
        assert search_res.status_code == 200
        search_data = search_res.json()

        assert search_data["query_normalized"] == "PT-001A"
        assert search_data["total_hits"] >= 1
        assert len(search_data["hits"]) >= 1

        # Check hit structure
        first_hit = search_data["hits"][0]
        assert "page_number" in first_hit
        assert "bbox" in first_hit
        assert "confidence" in first_hit
        assert first_hit["confidence"] >= 0.90

        # Step 5: Export Work Pack for pages [1, 2]
        export_payload = {
            "selected_pages": [1, 2],
            "preserve_order": True,
            "insert_manifest_cover": False,
        }
        export_res = await client.post(f"/api/v1/documents/{doc_id}/export", json=export_payload)
        assert export_res.status_code == 201
        export_data = export_res.json()

        assert export_data["status"] == "VALIDATED_AND_READY"
        assert export_data["output_pages"] == 2
        assert export_data["integrity_verified"] is True
        assert "filename" in export_data
        assert export_data["filename"].endswith(".pdf")
        assert "digital_sample" in export_data["filename"]
        export_id = export_data["export_id"]

        # Step 6: Download sliced work pack via standard and filename routes
        download_res = await client.get(f"/api/v1/exports/{export_id}/download")
        assert download_res.status_code == 200
        assert download_res.headers["content-type"] == "application/pdf"
        assert "attachment" in download_res.headers["content-disposition"]
        assert ".pdf" in download_res.headers["content-disposition"]
        assert len(download_res.content) > 1000

        # Step 6b: Download via download_url with filename path
        download_named_res = await client.get(export_data["download_url"])
        assert download_named_res.status_code == 200
        assert download_named_res.headers["content-type"] == "application/pdf"
        assert export_data["filename"] in download_named_res.headers["content-disposition"]


        # Step 7: Retrieve page preview and thumbnail images
        preview_res = await client.get(f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=100")
        assert preview_res.status_code == 200
        assert preview_res.headers["content-type"] == "image/png"
        assert len(preview_res.content) > 500

        thumb_res = await client.get(f"/api/v1/documents/{doc_id}/pages/1/thumbnail")
        assert thumb_res.status_code == 200
        assert thumb_res.headers["content-type"] == "image/png"
        assert len(thumb_res.content) > 200

