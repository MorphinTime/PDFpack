"""Isolated semantic 'related pages' embedding store and offline embedder (Phase 4).

Design guarantees:
- Separate table `page_embeddings`; zero modifications to existing search tables.
- Strictly offline-first (`local_files_only=True`); never downloads models at request time.
- Uses sqlite-vec when available, falling back to exact pure-Python cosine similarity.
- Strict organization_id + workstation_id filtering on every query.
- Failures log warnings and degrade gracefully to [] without ever affecting indexing or search.
"""

from __future__ import annotations

import math
import sqlite3
import struct
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence
from uuid import UUID

from pdfpack_common.logger import get_logger
from pdfpack_common.settings import (
    get_semantic_model_cache_dir,
    get_semantic_model_name,
)

logger = get_logger("pdfpack_common.semantic_store")

EMBED_BATCH_SIZE = 16
MAX_CHUNK_CHARS = 1200
MAX_CHUNKS_PER_PAGE = 8
DEFAULT_QUERY_TIMEOUT_SECONDS = 5.0

_EMBEDDER_LOCK = threading.Lock()
_EMBEDDER: Optional[Any] = None
_EMBEDDER_KEY: Optional[tuple[str, str]] = None


def ensure_semantic_schema(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS page_embeddings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_id TEXT NOT NULL,
            organization_id TEXT NOT NULL,
            workstation_id TEXT,
            page_number INTEGER NOT NULL,
            chunk_index INTEGER NOT NULL,
            chunk_text TEXT NOT NULL,
            model_name TEXT NOT NULL,
            dim INTEGER NOT NULL,
            vector_blob BLOB NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_page_emb_doc ON page_embeddings (document_id)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_page_emb_scope ON page_embeddings (organization_id, workstation_id, document_id)"
    )


def _pack_vector(vec: Sequence[float]) -> bytes:
    return struct.pack(f"<{len(vec)}f", *(float(x) for x in vec))


def _unpack_vector(blob: bytes, dim: int) -> tuple[float, ...]:
    return struct.unpack(f"<{dim}f", blob)


def _cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    if len(a) != len(b) or not a:
        return 0.0
    dot = 0.0
    na = 0.0
    nb = 0.0
    for x, y in zip(a, b):
        dot += x * y
        na += x * x
        nb += y * y
    denom = math.sqrt(na) * math.sqrt(nb)
    return (dot / denom) if denom > 0.0 else 0.0


def _try_load_sqlite_vec(conn: sqlite3.Connection) -> bool:
    try:
        import sqlite_vec

        conn.enable_load_extension(True)
        sqlite_vec.load(conn)
        conn.enable_load_extension(False)
        return True
    except Exception:
        return False


def _get_offline_embedder(
    model_name: Optional[str] = None,
    cache_dir: Optional[str] = None,
) -> Optional[Any]:
    global _EMBEDDER, _EMBEDDER_KEY
    resolved_model = model_name or get_semantic_model_name()
    resolved_cache = cache_dir or get_semantic_model_cache_dir()
    key = (resolved_model, resolved_cache)
    with _EMBEDDER_LOCK:
        if _EMBEDDER is not None and _EMBEDDER_KEY == key:
            return _EMBEDDER
        cache_path = Path(resolved_cache)
        if not cache_path.exists():
            logger.debug("semantic_model_cache_missing", cache_dir=resolved_cache)
            return None
        try:
            from fastembed import TextEmbedding

            _EMBEDDER = TextEmbedding(
                model_name=resolved_model,
                cache_dir=resolved_cache,
                threads=1,
                local_files_only=True,
            )
            _EMBEDDER_KEY = key
            return _EMBEDDER
        except Exception as exc:
            logger.warning("semantic_embedder_unavailable", model=resolved_model, error=str(exc))
            return None


def _default_embed_fn(texts: List[str]) -> Optional[List[List[float]]]:
    embedder = _get_offline_embedder()
    if embedder is None:
        return None
    out: List[List[float]] = []
    for i in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[i : i + EMBED_BATCH_SIZE]
        for vec in embedder.embed(batch, batch_size=EMBED_BATCH_SIZE):
            out.append([float(x) for x in vec])
    return out


def chunk_page_text(text: str, max_chars: int = MAX_CHUNK_CHARS, max_chunks: int = MAX_CHUNKS_PER_PAGE) -> List[str]:
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return []
    chunks: List[str] = []
    for start in range(0, len(cleaned), max_chars):
        piece = cleaned[start : start + max_chars].strip()
        if piece:
            chunks.append(piece)
        if len(chunks) >= max_chunks:
            break
    return chunks


def index_document_pages(
    repo: Any,
    document_id: UUID,
    organization_id: str,
    workstation_id: Optional[str],
    *,
    embed_fn: Optional[Callable[[List[str]], Optional[List[List[float]]]]] = None,
    model_name: Optional[str] = None,
) -> int:
    """Embeds page-level text into `page_embeddings`. Returns chunk count stored (0 on skip/failure)."""
    if not hasattr(repo, "_get_connection"):
        return 0
    try:
        regions_by_page = repo.get_regions_by_page(document_id)
        if not regions_by_page:
            return 0

        items: List[tuple[int, int, str]] = []
        for page_num in sorted(regions_by_page):
            words = [
                r.raw_text for r in regions_by_page[page_num]
                if (r.region_kind or "") in ("WORD", "OCR_WORD", "TAG_STITCHED", "TABLE_CELL")
                and (r.raw_text or "").strip()
            ]
            if not words:
                words = [r.raw_text for r in regions_by_page[page_num] if (r.raw_text or "").strip()]
            for c_idx, chunk in enumerate(chunk_page_text(" ".join(words))):
                items.append((int(page_num), c_idx, chunk))
        if not items:
            return 0

        fn = embed_fn or _default_embed_fn
        vectors = fn([it[2] for it in items])
        if not vectors or len(vectors) != len(items):
            return 0

        resolved_model = model_name or get_semantic_model_name()
        doc_str = str(document_id)
        rows = [
            (
                doc_str,
                organization_id,
                workstation_id,
                page_num,
                chunk_idx,
                chunk_text[:320],
                resolved_model,
                len(vec),
                _pack_vector(vec),
            )
            for (page_num, chunk_idx, chunk_text), vec in zip(items, vectors)
        ]

        with repo._get_connection() as conn:
            ensure_semantic_schema(conn)
            conn.execute("DELETE FROM page_embeddings WHERE document_id = ?", (doc_str,))
            conn.executemany(
                """
                INSERT INTO page_embeddings
                (document_id, organization_id, workstation_id, page_number, chunk_index, chunk_text, model_name, dim, vector_blob)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
            conn.commit()
        return len(rows)
    except Exception as exc:
        logger.warning("semantic_index_failed_nonfatal", document_id=str(document_id), error=str(exc))
        return 0


def delete_document_embeddings(repo: Any, document_id: UUID) -> int:
    """Deletes all semantic vectors for a document. Safe no-op if table doesn't exist."""
    if not hasattr(repo, "_get_connection"):
        return 0
    try:
        with repo._get_connection() as conn:
            exists = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='page_embeddings'"
            ).fetchone()
            if not exists:
                return 0
            cur = conn.execute("DELETE FROM page_embeddings WHERE document_id = ?", (str(document_id),))
            conn.commit()
            return int(cur.rowcount or 0)
    except Exception as exc:
        logger.warning("semantic_delete_failed", document_id=str(document_id), error=str(exc))
        return 0


def search_semantic_pages(
    repo: Any,
    query: str,
    organization_id: str,
    workstation_id: Optional[str],
    *,
    document_id: Optional[UUID] = None,
    limit: int = 5,
    timeout_seconds: float = DEFAULT_QUERY_TIMEOUT_SECONDS,
    embed_fn: Optional[Callable[[List[str]], Optional[List[List[float]]]]] = None,
) -> List[Dict[str, Any]]:
    """
    Finds semantically related pages strictly within (organization_id, workstation_id).
    Returns [] cleanly when unavailable, empty, or timed out.
    """
    q = (query or "").strip()
    if not q or not hasattr(repo, "_get_connection"):
        return []

    deadline = time.monotonic() + max(0.2, float(timeout_seconds))
    try:
        fn = embed_fn or _default_embed_fn
        q_vecs = fn([q])
        if not q_vecs or not q_vecs[0] or time.monotonic() >= deadline:
            return []
        q_vec = q_vecs[0]
        q_dim = len(q_vec)

        clauses = ["organization_id = ?", "dim = ?"]
        params: List[Any] = [organization_id, q_dim]
        if workstation_id is not None:
            clauses.append("workstation_id = ?")
            params.append(workstation_id)
        else:
            clauses.append("workstation_id IS NULL")
        if document_id is not None:
            clauses.append("document_id = ?")
            params.append(str(document_id))
        where_sql = " AND ".join(clauses)

        with repo._get_connection() as conn:
            exists = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='page_embeddings'"
            ).fetchone()
            if not exists:
                return []

            has_vec = _try_load_sqlite_vec(conn)
            best_by_page: Dict[tuple[str, int], Dict[str, Any]] = {}
            if has_vec:
                q_blob = _pack_vector(q_vec)
                rows = conn.execute(
                    f"""
                    SELECT document_id, page_number, chunk_text,
                           (1.0 - vec_distance_cosine(vector_blob, ?)) AS score
                    FROM page_embeddings
                    WHERE {where_sql}
                    ORDER BY score DESC
                    LIMIT ?
                    """,
                    tuple([q_blob] + params + [max(1, limit) * 4]),
                ).fetchall()
                for r in rows:
                    key = (str(r["document_id"]), int(r["page_number"]))
                    sc = float(r["score"] or 0.0)
                    if key not in best_by_page or sc > best_by_page[key]["score"]:
                        best_by_page[key] = {
                            "document_id": key[0],
                            "page_number": key[1],
                            "score": round(sc, 4),
                            "snippet": str(r["chunk_text"]),
                        }
            else:
                rows = conn.execute(
                    f"SELECT document_id, page_number, chunk_text, dim, vector_blob FROM page_embeddings WHERE {where_sql}",
                    tuple(params),
                ).fetchall()
                for r in rows:
                    if time.monotonic() >= deadline:
                        break
                    vec = _unpack_vector(r["vector_blob"], int(r["dim"]))
                    sc = _cosine_similarity(q_vec, vec)
                    key = (str(r["document_id"]), int(r["page_number"]))
                    if key not in best_by_page or sc > best_by_page[key]["score"]:
                        best_by_page[key] = {
                            "document_id": key[0],
                            "page_number": key[1],
                            "score": round(sc, 4),
                            "snippet": str(r["chunk_text"]),
                        }

        ranked = sorted(best_by_page.values(), key=lambda x: x["score"], reverse=True)[: max(1, limit)]
        for item in ranked:
            doc = repo.get_document(UUID(item["document_id"]))
            item["filename"] = doc["original_filename"] if doc else ""
        return ranked
    except Exception as exc:
        logger.warning("semantic_search_failed_fallback", error=str(exc))
        return []
