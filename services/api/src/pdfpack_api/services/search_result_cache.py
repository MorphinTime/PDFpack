"""
Bounded, tenant-isolated in-memory snapshot cache for paginated search results.

Eliminates full re-scans when clients stream additional pages (infinite scroll or
"load all") for the same search_run_id, while preserving exact ordering with zero
duplicate or skipped hits. Cache misses transparently fall back to a fresh search.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple
from uuid import UUID

from pdfpack_common.models import SearchFacets, SearchHit, SearchQueryRequest

CacheScopeKey = Tuple[Optional[str], Optional[str], str]

DEFAULT_TTL_SECONDS = 180.0
DEFAULT_MAX_ENTRIES = 64
DEFAULT_MAX_TOTAL_HITS = 250_000
DEFAULT_MAX_SINGLE_RUN_HITS = 100_000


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


class SearchResultCache:
    """
    Thread-safe LRU + sliding-TTL cache bounded by both entry count and total hit count.
    Invalidation hooks clear stale entries on document delete/offload/wipe.
    """

    def __init__(
        self,
        ttl_seconds: float = DEFAULT_TTL_SECONDS,
        max_entries: int = DEFAULT_MAX_ENTRIES,
        max_total_hits: int = DEFAULT_MAX_TOTAL_HITS,
        max_single_run_hits: int = DEFAULT_MAX_SINGLE_RUN_HITS,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._max_total_hits = max_total_hits
        self._max_single_run_hits = max_single_run_hits
        self._lock = threading.RLock()
        self._entries: "OrderedDict[Tuple[UUID, CacheScopeKey], CachedSearchSnapshot]" = OrderedDict()
        self._total_hits = 0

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

    def get(
        self,
        search_run_id: UUID,
        scope_key: CacheScopeKey,
        fingerprint: str,
    ) -> Optional[CachedSearchSnapshot]:
        key = (search_run_id, scope_key)
        now = time.monotonic()
        with self._lock:
            self._evict_expired_locked(now)
            snap = self._entries.get(key)
            if snap is None or snap.fingerprint != fingerprint:
                return None
            snap.expires_at = now + self._ttl_seconds
            self._entries.move_to_end(key, last=True)
            return snap

    def put(self, snapshot: CachedSearchSnapshot) -> bool:
        hit_count = len(snapshot.hits)
        if hit_count == 0 or hit_count > self._max_single_run_hits:
            return False
        key = (snapshot.search_run_id, snapshot.scope_key)
        now = time.monotonic()
        with self._lock:
            self._evict_expired_locked(now)
            existing = self._entries.pop(key, None)
            if existing is not None:
                self._total_hits -= len(existing.hits)
            snapshot.expires_at = now + self._ttl_seconds
            self._entries[key] = snapshot
            self._total_hits += hit_count
            self._entries.move_to_end(key, last=True)
            self._evict_for_capacity_locked()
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
        return removed_count

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self._total_hits = 0

    def stats(self) -> Dict[str, int]:
        with self._lock:
            return {"entries": len(self._entries), "total_hits": self._total_hits}


search_result_cache = SearchResultCache()
