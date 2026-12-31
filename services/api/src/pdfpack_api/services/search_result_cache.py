"""
Bounded, tenant-isolated snapshot cache for paginated search results.

Uses a two-tier strategy:
- L1: bounded in-process LRU + sliding TTL (zero network cost, fallback in dev/tests).
- L2: optional shared Redis store via pdfpack_common.redis_pool.get_sync_redis() so
  follow-up pagination requests routed across multiple Uvicorn workers share snapshots.

Cross-worker invalidation uses O(1) Redis version keys per document and per scope
(never SCAN/KEYS). Any Redis outage, timeout, or oversized payload degrades silently
to L1 LRU without failing user requests.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Set, Tuple
from uuid import UUID

import structlog

from pdfpack_common.models import SearchFacets, SearchHit, SearchQueryRequest
from pdfpack_common.redis_pool import get_sync_redis

logger = structlog.get_logger("pdfpack_api.search_result_cache")

CacheScopeKey = Tuple[Optional[str], Optional[str], str]

DEFAULT_TTL_SECONDS = 3600.0
DEFAULT_MAX_ENTRIES = 64
DEFAULT_MAX_TOTAL_HITS = 250_000
DEFAULT_MAX_SINGLE_RUN_HITS = 100_000
DEFAULT_MAX_REDIS_SNAPSHOT_BYTES = 8 * 1024 * 1024

_REDIS_SNAP_PREFIX = "pdfpack:search:snap:"
_REDIS_VER_DOC_PREFIX = "pdfpack:search:ver:doc:"
_REDIS_VER_GLOBAL = "pdfpack:search:ver:global"
_REDIS_VER_ORG_PREFIX = "pdfpack:search:ver:org:"
_REDIS_VER_WS_PREFIX = "pdfpack:search:ver:ws:"
_REDIS_VER_SCOPE_PREFIX = "pdfpack:search:ver:scope:"


def compute_request_fingerprint(request: SearchQueryRequest) -> str:
    """
    Hashes all query-semantics fields that determine result membership or order.
    Excludes pagination window fields (offset, limit, search_run_id, include_all,
    include_facets) so follow-up page slices reuse the same snapshot.
    """
    filters_payload = None
    if request.filters is not None:
        filters_payload = {
            "page_numbers": sorted(request.filters.page_numbers) if request.filters.page_numbers else None,
            "document_ids": sorted(str(d) for d in request.filters.document_ids) if request.filters.document_ids else None,
            "source_types": sorted(s.upper() for s in request.filters.source_types) if request.filters.source_types else None,
            "region_kinds": sorted(k.upper() for k in request.filters.region_kinds) if request.filters.region_kinds else None,
            "min_confidence": request.filters.min_confidence,
        }

    canonical = {
        "query": request.query.strip(),
        "modes": sorted(m.value for m in request.modes),
        "include_fuzzy": request.include_fuzzy,
        "fuzzy_max_distance": request.fuzzy_max_distance,
        "case_sensitive": request.case_sensitive,
        "search_type": request.search_type.value,
        "proximity_distance": request.proximity_distance,
        "proximity_metric": request.proximity_metric,
        "sort_by": request.sort_by.value,
        "filters": filters_payload,
        "include_context": request.include_context,
        "explain": request.explain,
    }
    raw = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


@dataclass
class CachedSearchSnapshot:
    search_run_id: UUID
    scope_key: CacheScopeKey
    fingerprint: str
    query_normalized: str
    coverage_status: str
    unindexed_pages: List[int]
    hits: List[SearchHit]
    search_type_applied: str
    pages_scanned: int
    regions_scanned: int
    documents_scanned: int
    total_documents: int
    facets: Optional[SearchFacets]
    pruning_strategy: Optional[str]
    unindexed_pages_by_doc: Optional[Dict[str, List[int]]]
    warning_codes: List[str]
    document_ids: Set[str] = field(default_factory=set)
    expires_at: float = 0.0
    version_stamps: Optional[Dict[str, int]] = None


def _version_keys_for(scope_key: CacheScopeKey, document_ids: Set[str]) -> List[str]:
    org_id, ws_id, target = scope_key
    keys: List[str] = [_REDIS_VER_GLOBAL]
    if org_id is not None:
        keys.append(f"{_REDIS_VER_ORG_PREFIX}{org_id}")
    if ws_id is not None:
        keys.append(f"{_REDIS_VER_WS_PREFIX}{ws_id}")
    if org_id is not None and ws_id is not None:
        keys.append(f"{_REDIS_VER_SCOPE_PREFIX}{org_id}:{ws_id}")
    doc_ids = set(document_ids)
    if target.startswith("doc:"):
        doc_ids.add(target[4:])
    for doc_id in sorted(doc_ids):
        keys.append(f"{_REDIS_VER_DOC_PREFIX}{doc_id}")
    return keys


def _parse_int(val: Any) -> int:
    if val is None:
        return 0
    try:
        return int(val)
    except (TypeError, ValueError):
        return 0


class SearchResultCache:
    """
    Thread-safe L1 LRU + optional L2 Redis snapshot cache bounded by entry count,
    total hit count, and serialized Redis payload size.
    """

    def __init__(
        self,
        ttl_seconds: float = DEFAULT_TTL_SECONDS,
        max_entries: int = DEFAULT_MAX_ENTRIES,
        max_total_hits: int = DEFAULT_MAX_TOTAL_HITS,
        max_single_run_hits: int = DEFAULT_MAX_SINGLE_RUN_HITS,
        max_redis_bytes: int = DEFAULT_MAX_REDIS_SNAPSHOT_BYTES,
        redis_client_provider: Optional[Callable[[], Any]] = None,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._max_total_hits = max_total_hits
        self._max_single_run_hits = max_single_run_hits
        self._max_redis_bytes = max_redis_bytes
        self._redis_provider = redis_client_provider or get_sync_redis
        self._lock = threading.RLock()
        self._entries: OrderedDict[Tuple[UUID, CacheScopeKey], CachedSearchSnapshot] = OrderedDict()
        self._total_hits = 0

    def _get_redis(self) -> Any:
        try:
            return self._redis_provider()
        except Exception as exc:
            logger.debug("search_cache_redis_unavailable", error=str(exc))
            return None

    def _read_versions(self, redis_client: Any, keys: List[str]) -> Optional[Dict[str, int]]:
        if not keys:
            return {}
        try:
            raw_vals = redis_client.mget(keys)
            return {k: _parse_int(v) for k, v in zip(keys, raw_vals, strict=True)}
        except Exception as exc:
            logger.debug("search_cache_version_read_failed", error=str(exc))
            return None

    def _versions_match(self, redis_client: Any, snapshot: CachedSearchSnapshot) -> bool:
        if snapshot.version_stamps is None:
            # Written while Redis was unavailable: if Redis is still unreachable keep L1
            # available; once Redis responds cleanly, treat unstamped L1 as stale.
            probe = self._read_versions(redis_client, [_REDIS_VER_GLOBAL])
            return probe is None
        keys = list(snapshot.version_stamps.keys())
        current = self._read_versions(redis_client, keys)
        if current is None:
            # Redis became unreachable mid-flight: preserve L1 availability
            return True
        return all(current.get(k, 0) == expected for k, expected in snapshot.version_stamps.items())

    def _bump_version(self, key: str) -> None:
        client = self._get_redis()
        if client is None:
            return
        try:
            ttl = max(3600, int(self._ttl_seconds * 10))
            client.incr(key)
            client.expire(key, ttl)
        except Exception as exc:
            logger.debug("search_cache_version_bump_failed", key=key, error=str(exc))

    def _serialize_snapshot(self, snapshot: CachedSearchSnapshot) -> bytes:
        payload = {
            "search_run_id": str(snapshot.search_run_id),
            "scope_key": list(snapshot.scope_key),
            "fingerprint": snapshot.fingerprint,
            "query_normalized": snapshot.query_normalized,
            "coverage_status": snapshot.coverage_status,
            "unindexed_pages": snapshot.unindexed_pages,
            "hits": [h.model_dump(mode="json") for h in snapshot.hits],
            "search_type_applied": snapshot.search_type_applied,
            "pages_scanned": snapshot.pages_scanned,
            "regions_scanned": snapshot.regions_scanned,
            "documents_scanned": snapshot.documents_scanned,
            "total_documents": snapshot.total_documents,
            "facets": snapshot.facets.model_dump(mode="json") if snapshot.facets is not None else None,
            "pruning_strategy": snapshot.pruning_strategy,
            "unindexed_pages_by_doc": snapshot.unindexed_pages_by_doc,
            "warning_codes": snapshot.warning_codes,
            "document_ids": sorted(snapshot.document_ids),
            "version_stamps": snapshot.version_stamps,
        }
        return json.dumps(payload, separators=(",", ":")).encode("utf-8")

    def _deserialize_snapshot(self, raw: Any) -> Optional[CachedSearchSnapshot]:
        try:
            data = json.loads(raw)
            scope_list = data["scope_key"]
            if not isinstance(scope_list, list) or len(scope_list) != 3:
                return None
            scope_key: CacheScopeKey = (scope_list[0], scope_list[1], scope_list[2])
            hits = [SearchHit.model_validate(h) for h in data["hits"]]
            facets = SearchFacets.model_validate(data["facets"]) if data.get("facets") is not None else None
            stamps = data.get("version_stamps")
            version_stamps = {str(k): int(v) for k, v in stamps.items()} if isinstance(stamps, dict) else None
            return CachedSearchSnapshot(
                search_run_id=UUID(data["search_run_id"]),
                scope_key=scope_key,
                fingerprint=data["fingerprint"],
                query_normalized=data["query_normalized"],
                coverage_status=data["coverage_status"],
                unindexed_pages=list(data.get("unindexed_pages") or []),
                hits=hits,
                search_type_applied=data["search_type_applied"],
                pages_scanned=int(data.get("pages_scanned") or 0),
                regions_scanned=int(data.get("regions_scanned") or 0),
                documents_scanned=int(data.get("documents_scanned") or 0),
                total_documents=int(data.get("total_documents") or 0),
                facets=facets,
                pruning_strategy=data.get("pruning_strategy"),
                unindexed_pages_by_doc=data.get("unindexed_pages_by_doc"),
                warning_codes=list(data.get("warning_codes") or []),
                document_ids=set(data.get("document_ids") or []),
                version_stamps=version_stamps,
            )
        except Exception as exc:
            logger.debug("search_cache_deserialize_failed", error=str(exc))
            return None

    def _evict_expired_locked(self, now: float) -> None:
        expired_keys = [k for k, v in self._entries.items() if v.expires_at <= now]
        for key in expired_keys:
            removed = self._entries.pop(key, None)
            if removed is not None:
                self._total_hits -= len(removed.hits)

    def _evict_for_capacity_locked(self) -> None:
        while self._entries and (
            len(self._entries) > self._max_entries or self._total_hits > self._max_total_hits
        ):
            _, removed = self._entries.popitem(last=False)
            self._total_hits -= len(removed.hits)

    def _store_l1(self, snapshot: CachedSearchSnapshot) -> None:
        key = (snapshot.search_run_id, snapshot.scope_key)
        now = time.monotonic()
        with self._lock:
            self._evict_expired_locked(now)
            existing = self._entries.pop(key, None)
            if existing is not None:
                self._total_hits -= len(existing.hits)
            snapshot.expires_at = now + self._ttl_seconds
            self._entries[key] = snapshot
            self._total_hits += len(snapshot.hits)
            self._entries.move_to_end(key, last=True)
            self._evict_for_capacity_locked()

    @staticmethod
    def _fp_redis_key(scope_key: CacheScopeKey, fingerprint: str) -> str:
        raw = f"{scope_key[0]}|{scope_key[1]}|{scope_key[2]}|{fingerprint}".encode("utf-8")
        return f"pdfpack:search:fp:{hashlib.sha256(raw).hexdigest()[:24]}"

    def get_by_fingerprint(
        self,
        scope_key: CacheScopeKey,
        fingerprint: str,
    ) -> Optional[CachedSearchSnapshot]:
        """Looks up a cached snapshot by (scope_key, fingerprint) for warm repeated queries."""
        now = time.monotonic()
        snap: Optional[CachedSearchSnapshot] = None
        key: Optional[Tuple[UUID, CacheScopeKey]] = None
        with self._lock:
            self._evict_expired_locked(now)
            for k, candidate in reversed(list(self._entries.items())):
                if k[1] == scope_key and candidate.fingerprint == fingerprint:
                    key = k
                    snap = candidate
                    break

        redis_client = self._get_redis()
        if snap is not None and key is not None:
            if redis_client is not None and not self._versions_match(redis_client, snap):
                with self._lock:
                    removed = self._entries.pop(key, None)
                    if removed is not None:
                        self._total_hits -= len(removed.hits)
                return None
            with self._lock:
                if key in self._entries:
                    self._entries[key].expires_at = time.monotonic() + self._ttl_seconds
                    self._entries.move_to_end(key, last=True)
            return snap

        if redis_client is None:
            return None
        try:
            run_id_raw = redis_client.get(self._fp_redis_key(scope_key, fingerprint))
        except Exception:
            return None
        if not run_id_raw:
            return None
        try:
            run_id = UUID(run_id_raw.decode("utf-8") if isinstance(run_id_raw, bytes) else str(run_id_raw))
        except ValueError:
            return None
        return self.get(run_id, scope_key, fingerprint)

    def get(
        self,
        search_run_id: UUID,
        scope_key: CacheScopeKey,
        fingerprint: str,
    ) -> Optional[CachedSearchSnapshot]:
        key = (search_run_id, scope_key)
        now = time.monotonic()
        snap: Optional[CachedSearchSnapshot] = None
        with self._lock:
            self._evict_expired_locked(now)
            candidate = self._entries.get(key)
            if candidate is not None and candidate.fingerprint == fingerprint:
                snap = candidate

        redis_client = self._get_redis()
        if snap is not None:
            if redis_client is not None and not self._versions_match(redis_client, snap):
                with self._lock:
                    removed = self._entries.pop(key, None)
                    if removed is not None:
                        self._total_hits -= len(removed.hits)
                return None
            with self._lock:
                if key in self._entries:
                    self._entries[key].expires_at = time.monotonic() + self._ttl_seconds
                    self._entries.move_to_end(key, last=True)
            return snap

        # L1 miss -> check Redis L2
        if redis_client is None:
            return None
        try:
            raw = redis_client.get(f"{_REDIS_SNAP_PREFIX}{search_run_id}")
        except Exception as exc:
            logger.debug("search_cache_redis_get_failed", error=str(exc))
            return None
        if not raw:
            return None

        loaded = self._deserialize_snapshot(raw)
        if loaded is None or loaded.scope_key != scope_key or loaded.fingerprint != fingerprint:
            return None
        if not self._versions_match(redis_client, loaded):
            return None
        if len(loaded.hits) <= self._max_single_run_hits:
            self._store_l1(loaded)
        return loaded

    def put(self, snapshot: CachedSearchSnapshot) -> bool:
        hit_count = len(snapshot.hits)
        if hit_count == 0 or hit_count > self._max_single_run_hits:
            return False

        redis_client = self._get_redis()
        version_stamps: Optional[Dict[str, int]] = None
        if redis_client is not None:
            ver_keys = _version_keys_for(snapshot.scope_key, snapshot.document_ids)
            version_stamps = self._read_versions(redis_client, ver_keys)

        stored = CachedSearchSnapshot(
            search_run_id=snapshot.search_run_id,
            scope_key=snapshot.scope_key,
            fingerprint=snapshot.fingerprint,
            query_normalized=snapshot.query_normalized,
            coverage_status=snapshot.coverage_status,
            unindexed_pages=list(snapshot.unindexed_pages),
            hits=list(snapshot.hits),
            search_type_applied=snapshot.search_type_applied,
            pages_scanned=snapshot.pages_scanned,
            regions_scanned=snapshot.regions_scanned,
            documents_scanned=snapshot.documents_scanned,
            total_documents=snapshot.total_documents,
            facets=snapshot.facets,
            pruning_strategy=snapshot.pruning_strategy,
            unindexed_pages_by_doc=snapshot.unindexed_pages_by_doc,
            warning_codes=list(snapshot.warning_codes),
            document_ids=set(snapshot.document_ids),
            version_stamps=version_stamps,
        )
        self._store_l1(stored)

        if redis_client is not None and stored.version_stamps is not None:
            try:
                raw_bytes = self._serialize_snapshot(stored)
                if len(raw_bytes) <= self._max_redis_bytes:
                    redis_key = f"{_REDIS_SNAP_PREFIX}{stored.search_run_id}"
                    ttl = max(1, int(self._ttl_seconds))
                    redis_client.setex(redis_key, ttl, raw_bytes.decode("utf-8"))
                    redis_client.setex(
                        self._fp_redis_key(stored.scope_key, stored.fingerprint),
                        ttl,
                        str(stored.search_run_id),
                    )
                else:
                    logger.debug(
                        "search_cache_redis_payload_skipped",
                        size_bytes=len(raw_bytes),
                        max_bytes=self._max_redis_bytes,
                    )
            except Exception as exc:
                logger.debug("search_cache_redis_put_failed", error=str(exc))
        return True

    def invalidate_document(self, document_id: UUID) -> int:
        doc_str = str(document_id)
        doc_target = f"doc:{doc_str}"
        removed_count = 0
        with self._lock:
            keys_to_drop = [
                k
                for k, v in self._entries.items()
                if v.scope_key[2] == doc_target or doc_str in v.document_ids
            ]
            for key in keys_to_drop:
                removed = self._entries.pop(key, None)
                if removed is not None:
                    self._total_hits -= len(removed.hits)
                    removed_count += 1
        self._bump_version(f"{_REDIS_VER_DOC_PREFIX}{doc_str}")
        return removed_count

    def invalidate_scope(self, organization_id: Optional[str], workstation_id: Optional[str]) -> int:
        removed_count = 0
        with self._lock:
            keys_to_drop = [
                k
                for k, v in self._entries.items()
                if (organization_id is None or v.scope_key[0] == organization_id)
                and (workstation_id is None or v.scope_key[1] == workstation_id)
            ]
            for key in keys_to_drop:
                removed = self._entries.pop(key, None)
                if removed is not None:
                    self._total_hits -= len(removed.hits)
                    removed_count += 1
        if organization_id is None and workstation_id is None:
            self._bump_version(_REDIS_VER_GLOBAL)
        elif organization_id is not None and workstation_id is not None:
            self._bump_version(f"{_REDIS_VER_SCOPE_PREFIX}{organization_id}:{workstation_id}")
        elif organization_id is not None:
            self._bump_version(f"{_REDIS_VER_ORG_PREFIX}{organization_id}")
        else:
            self._bump_version(f"{_REDIS_VER_WS_PREFIX}{workstation_id}")
        return removed_count

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self._total_hits = 0
        self._bump_version(_REDIS_VER_GLOBAL)

    def stats(self) -> Dict[str, int]:
        with self._lock:
            return {"entries": len(self._entries), "total_hits": self._total_hits}


search_result_cache = SearchResultCache()
