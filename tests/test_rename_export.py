"""
Tests for Work Pack File Renaming functionality before download/export.
"""

from pathlib import Path
from uuid import uuid4
import pytest
from httpx import AsyncClient, ASGITransport
from pdfpack_api.main import app
from pdfpack_api.repository import repo


@pytest.mark.anyio
async def test_rename_export_endpoint_and_download(tmp_path):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Create a dummy export record in repo
        dummy_file = tmp_path / "dummy_export.pdf"
        dummy_file.write_bytes(b"%PDF-1.4 dummy work pack content")

        export_id = uuid4()
        initial_name = "Original_WorkPack_1p.pdf"
        repo.save_export({
            "export_id": export_id,
            "document_id": uuid4(),
            "file_path": str(dummy_file),
            "status": "VALIDATED_AND_READY",
            "output_pages": 1,
            "source_sha256": "dummy_source_sha256",
            "output_sha256": "dummy_output_sha256",
            "integrity_verified": True,
            "download_url": f"/api/v1/exports/{export_id}/download/{initial_name}",
            "filename": initial_name,
        })

        # 1. Verify renaming with a clean new name
        new_name = "Project_Alpha_Submittal_RevB"
        rename_res = await client.patch(
            f"/api/v1/exports/{export_id}/filename",
            json={"filename": new_name},
        )
        assert rename_res.status_code == 200
        data = rename_res.json()
        assert data["filename"] == "Project_Alpha_Submittal_RevB.pdf"
        assert f"/api/v1/exports/{export_id}/download/Project_Alpha_Submittal_RevB.pdf" in data["download_url"]

        # 2. Verify repo record was updated
        rec = repo.get_export(export_id)
        assert rec is not None
        assert rec["filename"] == "Project_Alpha_Submittal_RevB.pdf"

        # 3. Verify download serves with the renamed filename header
        download_res = await client.get(data["download_url"])
        assert download_res.status_code == 200
        disp = download_res.headers.get("content-disposition", "")
        assert 'filename="Project_Alpha_Submittal_RevB.pdf"' in disp
        assert download_res.content == b"%PDF-1.4 dummy work pack content"

        # 4. Verify invalid empty name is rejected
        bad_res = await client.patch(
            f"/api/v1/exports/{export_id}/filename",
            json={"filename": "   "},
        )
        assert bad_res.status_code == 400

        # 5. Verify sanitization of invalid characters
        sanitize_res = await client.patch(
            f"/api/v1/exports/{export_id}/filename",
            json={"filename": "Submittal/Package:Phase1*.pdf"},
        )
        assert sanitize_res.status_code == 200
        san_data = sanitize_res.json()
        assert "/" not in san_data["filename"]
        assert ":" not in san_data["filename"]
        assert "*" not in san_data["filename"]
        assert san_data["filename"].endswith(".pdf")
