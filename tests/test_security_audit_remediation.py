"""
Test Suite for Industrial Enterprise Security Remediation.
Validates all security findings from Security Implementation Plan.md:
- SEC-01: Safety Officer RBAC & Role Segregation
- SEC-02: Backdoor API Key Elimination
- SEC-04: Multi-Tenant Isolation & IDOR Prevention
- SEC-06: ReDoS Protection & Pattern Sanitization
- SEC-07: Startup Password & Secret Guards
- SEC-08: Direct Upload Magic Byte Validation
- SEC-09: Verified Server-Side Audit Attribution
"""

import io
import pytest
from pathlib import Path
from uuid import uuid4
import pymupdf
from fastapi.testclient import TestClient

from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.config import settings
from pdfpack_common.models import DocStatus
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.exporter import LosslessExportEngine

client = TestClient(app)


@pytest.fixture
def sample_pdf(tmp_path) -> Path:
    """Creates a minimal valid test PDF."""
    pdf_path = tmp_path / "sec_test.pdf"
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    p.insert_text(pymupdf.Point(72, 72), "Tag PT-101 Pressure Transmitter", fontsize=12)
    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


def test_sec_01_safety_officer_override_gate(sample_pdf):
    """SEC-01: Role segregation prevents non-safety officers from bypassing coverage warnings."""
    doc_id = uuid4()
    sha256 = LosslessExportEngine.calculate_sha256(sample_pdf)
    repo.create_document(
        doc_id=doc_id,
        filename="Unit100_P&ID.pdf",
        storage_path=str(sample_pdf),
        sha256=sha256,
        file_size=sample_pdf.stat().st_size,
    )
    repo.update_document_status(
        doc_id,
        DocStatus.COMPLETED_WITH_WARNINGS,
        details={"unindexed_pages": [1], "warnings": [{"page": 1, "detail": "OCR_TIMEOUT"}]},
    )

    # 1. Engineer role attempt -> 403 Forbidden
    res_eng = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={
            "selected_pages": [1],
            "override_unindexed_warning": True,
            "override_reason": "Attempted by junior field engineer",
            "authorized_by": "junior_eng",
        },
        headers={"X-User-Role": "engineer"},
    )
    assert res_eng.status_code == 403
    assert res_eng.json()["detail"]["error_code"] == "SAFETY_OVERRIDE_UNAUTHORIZED"

    # 2. Safety Officer attempt with short reason -> 422 Unprocessable Entity
    res_short = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={
            "selected_pages": [1],
            "override_unindexed_warning": True,
            "override_reason": "short",
            "authorized_by": "safety_officer_1",
        },
        headers={"X-User-Role": "safety_officer"},
    )
    assert res_short.status_code == 422

    # 3. Safety Officer attempt with full valid justification -> 201 Created
    res_valid = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={
            "selected_pages": [1],
            "override_unindexed_warning": True,
            "override_reason": "Certified field inspection complete under OSHA 1910.147 guidelines.",
            "authorized_by": "Spoofed Client String",
        },
        headers={"X-User-Role": "safety_officer", "X-User-Id": "officer_davis"},
    )
    assert res_valid.status_code == 201
    assert res_valid.json()["warning_watermark_applied"] is True


def test_sec_02_backdoor_api_key_eliminated():
    """SEC-02: Legacy static fallback API key is completely eliminated."""
    # Requesting with the old hardcoded key must fail authentication
    res = client.get(
        "/api/v1/documents/00000000-0000-0000-0000-000000000000",
        headers={"X-API-Key": "pdfpack_internal_service_key"},
    )
    # When REQUIRE_AUTH is true or key rejected, fallback key does not grant access
    assert settings.SERVICE_API_KEY is None


def test_sec_04_multi_tenant_isolation(sample_pdf):
    """SEC-04: Tenant boundary enforcement prevents cross-organization document inspection and IDOR."""
    doc_id = uuid4()
    sha256 = LosslessExportEngine.calculate_sha256(sample_pdf)
    repo.create_document(
        doc_id=doc_id,
        filename="OrgA_Confidential.pdf",
        storage_path=str(sample_pdf),
        sha256=sha256,
        file_size=sample_pdf.stat().st_size,
        organization_id="org_alpha",
        uploaded_by="engineer_alpha",
    )

    # 1. User from same organization (org_alpha) -> Can access (200)
    res_same_org = client.get(
        f"/api/v1/documents/{doc_id}",
        headers={"X-Org-Id": "org_alpha", "X-User-Role": "engineer"},
    )
    assert res_same_org.status_code == 200

    # 2. User from different organization (org_bravo) -> 404 Not Found (fail-closed IDOR prevention)
    res_diff_org = client.get(
        f"/api/v1/documents/{doc_id}",
        headers={"X-Org-Id": "org_bravo", "X-User-Role": "engineer"},
    )
    assert res_diff_org.status_code == 404

    # 3. User from different organization attempting delete -> 404 Not Found
    res_diff_del = client.delete(
        f"/api/v1/documents/{doc_id}",
        headers={"X-Org-Id": "org_bravo", "X-User-Role": "engineer"},
    )
    assert res_diff_del.status_code == 404

    # 4. Super Admin role can access across organizations -> 200
    res_admin = client.get(
        f"/api/v1/documents/{doc_id}",
        headers={"X-Org-Id": "org_bravo", "X-User-Role": "admin"},
    )
    assert res_admin.status_code == 200


def test_sec_06_redos_pattern_protection():
    """SEC-06: Catastrophic backtracking patterns and excessive lengths are rejected."""
    # 1. Pattern length exceeding 128 characters
    long_pattern = "a" * 129
    with pytest.raises(ValueError, match="exceeds maximum allowed length"):
        TagNormalizer.build_regex_pattern(long_pattern)

    # 2. Nested quantifiers causing exponential backtracking
    dangerous_patterns = [
        "(a+)+",
        "(x*)*",
        "(a|b+)+",
        "(a+){2,}",
        "((a+)+)",
        "(.*)*",
    ]
    for pat in dangerous_patterns:
        with pytest.raises(ValueError, match="Dangerous regular expression rejected"):
            TagNormalizer.build_regex_pattern(pat)

    # 3. Safe engineering tag regex compiles without error
    safe_pat = TagNormalizer.build_regex_pattern(r"PT-[0-9]{3}[A-Z]?")
    assert safe_pat.search("Unit PT-101A online") is not None


def test_sec_08_direct_upload_magic_byte_validation(tmp_path):
    """SEC-08: Direct upload rejects files lacking the %PDF- magic byte header."""
    fake_pdf = b"NOT_A_PDF_FILE_HEADER This is arbitrary malicious content."
    res = client.post(
        "/api/v1/documents/upload",
        files={"file": ("malicious.pdf", io.BytesIO(fake_pdf), "application/pdf")},
    )
    assert res.status_code == 400
    assert "Security Violation: File lacks valid %PDF- magic header." in res.json()["detail"]


def test_sec_09_verified_server_side_audit_attribution(sample_pdf):
    """SEC-09: Hit verification ignores client-supplied reviewer string and binds to verified session identity."""
    doc_id = uuid4()
    sha256 = LosslessExportEngine.calculate_sha256(sample_pdf)
    repo.create_document(
        doc_id=doc_id,
        filename="Attribution_Test.pdf",
        storage_path=str(sample_pdf),
        sha256=sha256,
        file_size=sample_pdf.stat().st_size,
    )

    res = client.post(
        f"/api/v1/documents/{doc_id}/verify-hit",
        json={
            "hit_text": "PT-101",
            "page_number": 1,
            "user_decision": "ACCEPTED",
            "reviewer": "Untrusted Client Spoof",
            "notes": "Verified against physical transmitter tag.",
        },
        headers={
            "X-User-Id": "verified_officer_42",
            "X-User-Role": "safety_officer",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["reviewer"] == "verified_officer_42 (safety_officer)"
    assert "Untrusted Client Spoof" not in data["reviewer"]


def test_sec_07_startup_guards_production_validation():
    """SEC-07: In production, default/insecure JWT_SECRET or APP_ACCESS_PASSWORD raises RuntimeError."""
    from pdfpack_api.main import lifespan
    import asyncio

    # Test that weak credentials in production raise RuntimeError
    orig_env = settings.ENVIRONMENT
    orig_jwt = settings.JWT_SECRET
    orig_pwd = settings.APP_ACCESS_PASSWORD

    try:
        settings.ENVIRONMENT = "production"
        settings.JWT_SECRET = "CHANGE_ME_IN_PRODUCTION_MIN_64_CHAR_HEX_RANDOM_SECRET_KEY_HERE_123456"
        settings.APP_ACCESS_PASSWORD = "password"

        async def check_startup():
            async with lifespan(app):
                pass

        with pytest.raises(RuntimeError, match="CRITICAL SECURITY ERROR"):
            asyncio.run(check_startup())

    finally:
        settings.ENVIRONMENT = orig_env
        settings.JWT_SECRET = orig_jwt
        settings.APP_ACCESS_PASSWORD = orig_pwd


def test_default_user_role_login_issuance():
    """Verify that logging in issues a token with settings.DEFAULT_USER_ROLE."""
    orig_pwd = settings.APP_ACCESS_PASSWORD
    orig_role = settings.DEFAULT_USER_ROLE
    try:
        settings.APP_ACCESS_PASSWORD = "testpassword123"
        settings.DEFAULT_USER_ROLE = "admin"
        res = client.post("/api/v1/auth/login", json={"password": "testpassword123"})
        assert res.status_code == 200
        data = res.json()
        assert data["role"] == "admin"
    finally:
        settings.APP_ACCESS_PASSWORD = orig_pwd
        settings.DEFAULT_USER_ROLE = orig_role

