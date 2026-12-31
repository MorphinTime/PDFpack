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
        assert data == {"status": "healthy"}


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


        # Step 7: Retrieve page preview (cached JPEG q82 / ETag) and thumbnail images
        preview_res = await client.get(f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=100")
        assert preview_res.status_code == 200
        assert preview_res.headers["content-type"] == "image/jpeg"
        assert "immutable" in preview_res.headers["cache-control"]
        assert "private" in preview_res.headers["cache-control"]
        assert preview_res.headers.get("etag")
        assert len(preview_res.content) > 500

        # Step 7b: 304 Not Modified on matching ETag
        not_mod = await client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=100",
            headers={"If-None-Match": preview_res.headers["etag"]},
        )
        assert not_mod.status_code == 304
        assert len(not_mod.content) == 0

        thumb_res = await client.get(f"/api/v1/documents/{doc_id}/pages/1/thumbnail")
        assert thumb_res.status_code == 200
        assert thumb_res.headers["content-type"] == "image/png"
        assert len(thumb_res.content) > 200


@pytest.mark.anyio
async def test_chunked_multipart_upload():
    """Verifies chunked multipart upload session initialization, chunking, and assembly."""
    assert DIGITAL_PDF.exists()
    content = DIGITAL_PDF.read_bytes()
    total_size = len(content)
    midpoint = total_size // 2
    chunk1 = content[:midpoint]
    chunk2 = content[midpoint:]

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Step 1: Init
        init_res = await client.post(
            "/api/v1/documents/upload/init",
            json={
                "filename": "chunked_digital.pdf",
                "total_size": total_size,
                "total_chunks": 2,
            },
        )
        assert init_res.status_code == 200
        init_data = init_res.json()
        upload_id = init_data["upload_id"]
        assert init_data["status"] == "INITIALIZED"

        # Step 2: Upload Chunk 0
        c0_res = await client.post(
            "/api/v1/documents/upload/chunk",
            data={"upload_id": upload_id, "chunk_index": 0},
            files={"chunk_file": ("part0.part", chunk1, "application/octet-stream")},
        )
        assert c0_res.status_code == 200
        assert c0_res.json()["status"] == "CHUNK_RECEIVED"

        # Step 3: Upload Chunk 1
        c1_res = await client.post(
            "/api/v1/documents/upload/chunk",
            data={"upload_id": upload_id, "chunk_index": 1},
            files={"chunk_file": ("part1.part", chunk2, "application/octet-stream")},
        )
        assert c1_res.status_code == 200
        assert c1_res.json()["status"] == "CHUNK_RECEIVED"

        # Step 4: Complete
        comp_res = await client.post(
            "/api/v1/documents/upload/complete",
            json={
                "upload_id": upload_id,
                "filename": "chunked_digital.pdf",
                "total_chunks": 2,
            },
        )
        assert comp_res.status_code == 202
        comp_data = comp_res.json()
        doc_id = comp_data["document_id"]
        assert comp_data["status"] == "VALIDATING"
        assert comp_data["sha256"] is not None

        # Verify document exists in repo
        status_res = await client.get(f"/api/v1/documents/{doc_id}")
        assert status_res.status_code == 200
        assert status_res.json()["filename"] == "chunked_digital.pdf"


@pytest.mark.anyio
async def test_document_offload_and_purge():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Upload
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("test_offload.pdf", f, "application/pdf")}
            upload_res = await client.post("/api/v1/documents/upload", files=files)
        assert upload_res.status_code == 202
        doc_id = upload_res.json()["document_id"]

        # Run extraction
        await DocumentService.process_document_pipeline(
            document_id=doc_id,
            pdf_path=DIGITAL_PDF,
        )

        # Offload (evict memory)
        offload_res = await client.post(f"/api/v1/documents/{doc_id}/offload?purge_vault=false")
        assert offload_res.status_code == 200
        offload_data = offload_res.json()
        assert offload_data["status"] == "OFFLOADED"
        assert offload_data["purge_vault"] is False

        # Purge completely from vault
        purge_res = await client.delete(f"/api/v1/documents/{doc_id}")
        assert purge_res.status_code == 200
        purge_data = purge_res.json()
        assert purge_data["status"] == "OFFLOADED"
        assert purge_data["purge_vault"] is True

        # Verify not found
        get_res = await client.get(f"/api/v1/documents/{doc_id}")
        assert get_res.status_code == 404


@pytest.mark.anyio
async def test_cancel_document_indexing():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("test_cancel.pdf", f, "application/pdf")}
            upload_res = await client.post("/api/v1/documents/upload", files=files)
        assert upload_res.status_code == 202
        doc_id = upload_res.json()["document_id"]

        cancel_res = await client.post(f"/api/v1/documents/{doc_id}/cancel")
        assert cancel_res.status_code == 200
        cancel_data = cancel_res.json()
        assert cancel_data["status"] == "CANCELLED"
        assert cancel_data["document_id"] == doc_id


@pytest.mark.anyio
async def test_quick_preview_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("digital_sample.pdf", f, "application/pdf")}
            res = await client.post("/api/v1/documents/quick-preview", files=files)
        assert res.status_code == 200
        assert res.headers["content-type"] == "image/jpeg"
        assert len(res.content) > 1000  # Valid JPEG image bytes returned


@pytest.mark.anyio
async def test_upload_with_orientation_options():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        with open(DIGITAL_PDF, "rb") as f:
            files = {"file": ("digital_sample.pdf", f, "application/pdf")}
            data = {"orientation": "90", "is_engineering_drawing": "true"}
            res = await client.post("/api/v1/documents/upload", files=files, data=data)
        assert res.status_code == 202
        upload_data = res.json()
        assert upload_data["status"] == "VALIDATING"
        assert "document_id" in upload_data




