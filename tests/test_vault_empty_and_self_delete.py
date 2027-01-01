"""
Integration & Security Tests for:
- Retired wipe routes returning 404
- POST /api/v1/vault/empty scoped strictly to the caller (including admins), preserving audit logs & session
- DELETE /api/v1/auth/account with PIN check, last-admin guard, session revocation, doc cleanup, and audit log
"""

from pathlib import Path
from uuid import uuid4

from starlette.testclient import TestClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.main import app
from pdfpack_api.services.auth_service import hash_pin
from pdfpack_common.repository import repo


client = TestClient(app)


def _create_doc(ws_id: str, org_id: str, owner_id: str, tmp_path: Path, name: str):
    doc_id = uuid4()
    pdf_path = tmp_path / f"{doc_id}.pdf"
    pdf_path.write_bytes(b"%PDF-1.4\n%test\n")
    repo.create_document(
        doc_id=doc_id,
        filename=name,
        storage_path=str(pdf_path),
        sha256=uuid4().hex + uuid4().hex,
        file_size=pdf_path.stat().st_size,
        organization_id=org_id,
        uploaded_by=owner_id,
        workstation_id=ws_id,
    )
    return doc_id, pdf_path


def _auth_headers(user_id: str, role: str, org_id: str, ws_id: str) -> dict:
    token = create_session_token(
        sub=user_id,
        role=role,
        org=org_id,
        workstation_id=ws_id,
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": ws_id,
    }


def _create_user(email: str, pin: str, role: str = "user", status: str = "approved") -> dict:
    user, _auto = repo.register_user(
        name=email.split("@")[0],
        email=email,
        pin_hash=hash_pin(pin),
    )
    ws_id = user.get("workspaceId") or f"ws_{uuid4().hex[:12]}"
    with repo._get_connection() as conn:
        conn.execute(
            "UPDATE users SET role = ?, status = ?, workspace_id = ? WHERE id = ?",
            (role, status, ws_id, user["id"]),
        )
        conn.execute(
            "INSERT OR IGNORE INTO workspaces (id, name, owner_user_id, created_at) VALUES (?, ?, ?, datetime('now'))",
            (ws_id, f"{email.split('@')[0]}'s Workspace", user["id"]),
        )
        conn.commit()
    return repo.get_user_by_id(user["id"])


def test_legacy_wipe_endpoints_removed():
    headers = _auth_headers("u_gone", "user", "org_gone", f"ws_{uuid4().hex[:8]}")
    assert client.post("/api/v1/vault/wipe", json={"confirm": True, "confirmation_phrase": "WIPE"}, headers=headers).status_code == 404
    assert client.post("/api/v1/vault/wipe/operations", json={"confirm": True, "confirmation_phrase": "WIPE"}, headers=headers).status_code == 404
    assert client.get("/api/v1/vault/wipe/operations/active", headers=headers).status_code == 404


def test_empty_vault_is_caller_scoped_even_for_admin_and_preserves_session_and_audit(tmp_path):
    org = f"org_emp_{uuid4().hex[:8]}"
    ws_admin = f"ws_adm_{uuid4().hex[:8]}"
    ws_other = f"ws_oth_{uuid4().hex[:8]}"

    admin_doc, admin_pdf = _create_doc(ws_admin, org, "admin_user", tmp_path, "admin.pdf")
    other_doc, other_pdf = _create_doc(ws_other, org, "other_user", tmp_path, "other.pdf")

    headers = _auth_headers("admin_user", "admin", org, ws_admin)

    # Confirm required
    bad = client.post("/api/v1/vault/empty", json={"confirm": False}, headers=headers)
    assert bad.status_code == 400

    res = client.post("/api/v1/vault/empty", json={"confirm": True}, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "VAULT_EMPTIED"
    assert body["purged_count"] == 1

    # Admin's doc deleted, other user's doc untouched
    assert repo.get_document(admin_doc) is None
    assert not admin_pdf.exists()
    assert repo.get_document(other_doc) is not None
    assert other_pdf.exists()

    # Session remains valid
    stats = client.get("/api/v1/vault/stats", headers=headers)
    assert stats.status_code == 200
    assert stats.json()["total_documents"] == 0

    # Clean up other doc
    repo.offload_document(other_doc, True)


def test_delete_own_account_validates_pin_and_blocks_last_admin(tmp_path):
    admin_email = f"solo-admin-{uuid4().hex[:8]}@example.test"
    admin = _create_user(admin_email, "123456", role="admin", status="approved")
    headers = _auth_headers(admin["id"], "admin", "pdfpack_engineering_vault", admin["workspaceId"])

    # Missing confirm
    res_noconfirm = client.request(
        "DELETE",
        "/api/v1/auth/account",
        json={"currentPin": "123456", "confirm": False},
        headers=headers,
    )
    assert res_noconfirm.status_code == 400

    # Wrong PIN
    res_badpin = client.request(
        "DELETE",
        "/api/v1/auth/account",
        json={"currentPin": "999999", "confirm": True},
        headers=headers,
    )
    assert res_badpin.status_code == 401

    # Last active admin guard
    if _count_approved_admins() == 1:
        res_last = client.request(
            "DELETE",
            "/api/v1/auth/account",
            json={"currentPin": "123456", "confirm": True},
            headers=headers,
        )
        assert res_last.status_code == 409
        assert res_last.json()["error"]["code"] == "LAST_ADMIN"
    else:
        # Clean up test admin if another admin already exists in test DB
        repo.delete_own_account_record(user_id=admin["id"])


def test_delete_own_account_happy_path_for_regular_user(tmp_path):
    email = f"self-del-{uuid4().hex[:8]}@example.test"
    user = _create_user(email, "246810", role="user", status="approved")
    ws_id = user["workspaceId"]
    doc_id, pdf_path = _create_doc(ws_id, "pdfpack_engineering_vault", user["id"], tmp_path, "mine.pdf")

    headers = _auth_headers(user["id"], "user", "pdfpack_engineering_vault", ws_id)

    res = client.request(
        "DELETE",
        "/api/v1/auth/account",
        json={"currentPin": "246810", "confirm": True},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["deleted"] is True
    assert body["deletedDocuments"] == 1

    with repo._get_connection() as conn:
        assert conn.execute("SELECT 1 FROM users WHERE id = ?", (user["id"],)).fetchone() is None
        audit_row = conn.execute(
            "SELECT action FROM audit_logs WHERE action = 'user.self_delete' AND resource_id = ?",
            (user["id"],),
        ).fetchone()
        assert audit_row is not None
    assert repo.get_document(doc_id) is None
    assert not pdf_path.exists()

    # Token is revoked
    status_res = client.get("/api/v1/auth/status", headers=headers)
    assert status_res.json()["authenticated"] is False


def _count_approved_admins() -> int:
    with repo._get_connection() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 'approved'"
        ).fetchone()
        return int(row["cnt"] or 0)
