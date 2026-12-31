"""Tests for two-tier page preview caching, format negotiation, and ETag/304."""

from __future__ import annotations

import hashlib
import os
import time
from uuid import uuid4

import pymupdf
from fastapi.testclient import TestClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.services.page_preview_cache import page_preview_cache, supports_webp

client = TestClient(app)


def _auth_headers(ws: str = "ws_preview_cache", accept: str | None = None) -> dict[str, str]:
    token = create_session_token(
        sub="tester",
        role="engineer",
        org="org_pc",
        expires_in_seconds=3600,
        workstation_id=ws,
    )
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": ws,
    }
    if accept:
        headers["Accept"] = accept
    return headers


def _make_pdf(tmp_path, name: str = "preview.pdf"):
    path = tmp_path / name
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text((72, 100), "PDFpack preview cache test page 1", fontsize=16)
    p2 = doc.new_page(width=595, height=842)
    p2.insert_text((72, 100), "PDFpack preview cache test page 2", fontsize=16)
    doc.save(str(path))
    doc.close()
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    return path, sha


def test_page_preview_lru_disk_etag_and_format_negotiation(tmp_path):
    pdf_path, sha = _make_pdf(tmp_path)
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="preview.pdf",
        storage_path=str(pdf_path),
        sha256=sha,
        file_size=pdf_path.stat().st_size,
        organization_id="org_pc",
        workstation_id="ws_pc",
    )
    page_preview_cache.invalidate_document(doc_id)

    try:
        # Cold miss -> JPEG q82
        r1 = client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
            headers=_auth_headers("ws_pc", accept="image/jpeg"),
        )
        assert r1.status_code == 200
        assert r1.headers["content-type"] == "image/jpeg"
        assert r1.headers["x-preview-cache"] == "miss"
        assert "private" in r1.headers["cache-control"]
        assert "immutable" in r1.headers["cache-control"]
        assert "accept" in r1.headers.get("vary", "").lower()
        etag = r1.headers["etag"]
        assert etag

        # Warm memory LRU hit
        r2 = client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
            headers=_auth_headers("ws_pc", accept="image/jpeg"),
        )
        assert r2.status_code == 200
        assert r2.headers["x-preview-cache"] == "memory"
        assert r2.content == r1.content

        # Clear memory only -> disk hit
        page_preview_cache.clear_memory()
        r3 = client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
            headers=_auth_headers("ws_pc", accept="image/jpeg"),
        )
        assert r3.status_code == 200
        assert r3.headers["x-preview-cache"] == "disk"
        assert r3.content == r1.content

        # ETag revalidation -> 304 empty body
        r304 = client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
            headers={**_auth_headers("ws_pc", accept="image/jpeg"), "If-None-Match": etag},
        )
        assert r304.status_code == 304
        assert r304.content == b""

        # Weak ETag prefix also matches
        r304_weak = client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
            headers={**_auth_headers("ws_pc", accept="image/jpeg"), "If-None-Match": f"W/{etag}"},
        )
        assert r304_weak.status_code == 304

        # WebP negotiation when supported
        if supports_webp():
            rw1 = client.get(
                f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
                headers=_auth_headers("ws_pc", accept="image/webp,*/*"),
            )
            assert rw1.status_code == 200
            assert rw1.headers["content-type"] == "image/webp"
            assert rw1.headers["x-preview-cache"] == "miss"
            assert rw1.headers["etag"] != etag

            rw2 = client.get(
                f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
                headers=_auth_headers("ws_pc", accept="image/webp,*/*"),
            )
            assert rw2.status_code == 200
            assert rw2.headers["x-preview-cache"] == "memory"

        # mtime change invalidates key & ETag
        st = pdf_path.stat()
        os.utime(pdf_path, ns=(st.st_atime_ns, st.st_mtime_ns + int(2 * 1e9)))
        time.sleep(0.01)
        r_after = client.get(
            f"/api/v1/documents/{doc_id}/pages/1/preview?dpi=150",
            headers=_auth_headers("ws_pc", accept="image/jpeg"),
        )
        assert r_after.status_code == 200
        assert r_after.headers["x-preview-cache"] == "miss"
        assert r_after.headers["etag"] != etag
    finally:
        page_preview_cache.invalidate_document(doc_id)
        repo.offload_document(doc_id, purge_vault=True)
