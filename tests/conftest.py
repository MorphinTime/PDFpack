import os
import pytest

# Ensure testing environment defaults are established prior to loading FastAPI settings
os.environ.setdefault("REQUIRE_AUTH", "false")
os.environ.setdefault("ENVIRONMENT", "development")
os.environ.setdefault("AIRGAP_STRICT_MODE", "true")


@pytest.fixture(autouse=True)
def _allow_synthetic_jwt_identities_in_non_auth_tests(request, monkeypatch):
    """Pre-existing feature tests mint bare JWTs without seeding a users table row.
    Production auth always fails closed; test_auth_admin.py tests the real DB unpatched.
    """
    if request.node.fspath.basename == "test_auth_admin.py":
        yield
        return

    import pdfpack_api.repository as repo_mod

    orig_get = repo_mod.repo.get_user_by_id

    def _get_or_synthetic(user_id: str, include_pin_hash: bool = False):
        found = orig_get(user_id, include_pin_hash=include_pin_hash)
        if found is not None:
            return found
        if user_id == "pdfpack_operator":
            return None
        return {
            "id": user_id,
            "name": user_id,
            "email": f"{user_id}@pdfpack.internal",
            "role": "admin" if "admin" in user_id else "user",
            "status": "approved",
            "workspaceId": None,
        }

    monkeypatch.setattr(repo_mod.repo, "get_user_by_id", _get_or_synthetic)
    yield
