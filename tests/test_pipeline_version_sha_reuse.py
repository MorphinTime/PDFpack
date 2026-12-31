from uuid import uuid4

from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
)
from pdfpack_common.repository import DurableRepository
from pdfpack_common.settings import get_indexing_pipeline_version


def _seed_indexed_doc(repo: DurableRepository, sha: str, pipeline_version: str | None):
    doc_id = uuid4()
    repo.create_document(doc_id, "doc.pdf", "/vault/doc.pdf", sha, 1024, "org_a", "u1", "ws_1")
    p_map = repo.add_pages_bulk(
        doc_id,
        [PageInventoryRecord(page_number=1, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL)],
    )
    repo.add_regions(
        doc_id,
        [
            PageTextRegion(
                page_id=p_map[1],
                document_id=doc_id,
                source_type="NATIVE",
                raw_text="PUMP-101",
                normalized_text="PUMP-101",
                bbox=BoundingBox(x=10, y=10, width=40, height=12),
                confidence=1.0,
                reading_order=0,
                region_kind="WORD",
            )
        ],
    )
    repo.update_document_total_pages(doc_id, 1)
    repo.update_page_status(doc_id, 1, PageStatus.INDEXED)
    details = {"pipeline_version": pipeline_version} if pipeline_version is not None else {}
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH, details=details)
    return doc_id


def test_sha256_reuse_is_version_aware(tmp_path):
    db_path = tmp_path / "sha_version.db"
    test_repo = DurableRepository(db_path=db_path)
    current_ver = get_indexing_pipeline_version()

    old_doc = _seed_indexed_doc(test_repo, "sha_old", pipeline_version="1")
    unversioned_doc = _seed_indexed_doc(test_repo, "sha_unver", pipeline_version=None)
    current_doc = _seed_indexed_doc(test_repo, "sha_cur", pipeline_version=current_ver)

    assert test_repo.find_indexed_document_by_sha256("sha_old", "org_a", "ws_1") is None
    assert test_repo.find_indexed_document_by_sha256("sha_unver", "org_a", "ws_1") is None
    assert test_repo.find_indexed_document_by_sha256("sha_cur", "org_a", "ws_1") == current_doc
    assert old_doc != unversioned_doc


def test_pipeline_version_change_forces_reindex(tmp_path, monkeypatch):
    db_path = tmp_path / "pipeline_upgrade.db"
    monkeypatch.setenv("INDEXING_PIPELINE_VERSION", "10")
    repo_v10 = DurableRepository(db_path=db_path)
    stale_doc = _seed_indexed_doc(repo_v10, "sha_v10", pipeline_version="10")

    bypassed_doc = uuid4()
    repo_v10.create_document(bypassed_doc, "quick.pdf", "/vault/quick.pdf", "sha_q", 512, "org_a", "u1", "ws_1")
    repo_v10.update_document_total_pages(bypassed_doc, 1)
    repo_v10.update_document_status(bypassed_doc, DocStatus.READY_FOR_SEARCH, details={"indexing_bypassed": True})

    # Simulate pipeline version bump on restart
    monkeypatch.setenv("INDEXING_PIPELINE_VERSION", "11")
    repo_v11 = DurableRepository(db_path=db_path)

    stale_row = repo_v11.get_document(stale_doc)
    assert stale_row is not None
    assert stale_row["status"] == DocStatus.CREATED
    assert stale_row["status_details"].get("needs_reindex") is True
    assert repo_v11.find_indexed_document_by_sha256("sha_v10", "org_a", "ws_1") is None

    needing = repo_v11.list_documents_needing_reindex()
    assert [d["id"] for d in needing] == [stale_doc]

    # Bypassed quick-open docs must not be forced into reindexing
    bypassed_row = repo_v11.get_document(bypassed_doc)
    assert bypassed_row is not None
    assert bypassed_row["status"] == DocStatus.READY_FOR_SEARCH
