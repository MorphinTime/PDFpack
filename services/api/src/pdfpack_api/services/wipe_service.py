"""
Shared Multi-Worker Wipe Operation Engine.

Provides durable, Redis-backed (with bounded in-memory fallback for single-process
dev/tests) wipe operation state, atomic per-scope single-flight locking, idempotency
key handling, cooperative cross-worker cancellation, heartbeat-based crash/restart
recovery, bounded per-stage deadlines, and structured correlation logging.
"""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import json
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Literal, Optional, Tuple
from uuid import UUID, uuid4

from pydantic import BaseModel, Field
import structlog

from pdfpack_api.config import settings
from pdfpack_api.errors import (
    ConflictError,
    GatewayTimeoutError,
    NotFoundError,
    ServiceUnavailableError,
    ValidationAppError,
)
from pdfpack_api.events import event_bus
from pdfpack_api.repository import repo
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_result_cache import search_result_cache
from pdfpack_api.storage import storage_vault
from pdfpack_common.redis_pool import get_sync_redis
from pdfpack_common.tasks import TaskQueue

logger = structlog.get_logger("pdfpack_api.services.wipe")

WipeStatus = Literal[
    "QUEUED",
    "RUNNING",
    "CANCELLING",
    "CANCELLED",
    "COMPLETED",
    "PARTIAL",
    "TIMED_OUT",
    "FAILED",
]

WipeStageName = Literal[
    "queued",
    "cancelling_jobs",
    "wiping_db",
    "purging_tasks",
    "purging_files",
    "purging_sessions",
    "sweeping_orphans",
    "verifying",
    "done",
]

TERMINAL_STATUSES = frozenset({"CANCELLED", "COMPLETED", "PARTIAL", "TIMED_OUT", "FAILED"})
RETRYABLE_STATUSES = frozenset({"CANCELLED", "PARTIAL", "TIMED_OUT", "FAILED"})

# Timeouts & retention (seconds)
WIPE_OPERATION_DEADLINE_S = 60.0
WIPE_LIST_DOCS_TIMEOUT_S = 5.0
WIPE_DB_TIMEOUT_S = 30.0
WIPE_PURGE_TASK_TIMEOUT_S = 5.0
WIPE_EVENT_BUS_TIMEOUT_S = 3.0
WIPE_FILES_TIMEOUT_S = 15.0
WIPE_SESSIONS_TIMEOUT_S = 5.0
WIPE_ORPHAN_SWEEP_TIMEOUT_S = 5.0
WIPE_VERIFY_TIMEOUT_S = 3.0
WIPE_HEARTBEAT_INTERVAL_S = 1.0
WIPE_HEARTBEAT_STALE_S = 15.0
WIPE_STATE_TTL_S = 86400  # 24h retention outlives retry chains
WIPE_LOCK_TTL_S = 120

_MAX_MEMORY_OPS = 256
_REDIS_OP_PREFIX = "pdfpack:wipe:op:"
_REDIS_ACTIVE_PREFIX = "pdfpack:wipe:active:"
_REDIS_IDEM_PREFIX = "pdfpack:wipe:idem:"
_REDIS_CANCEL_PREFIX = "pdfpack:wipe:cancel:"
_REDIS_HB_PREFIX = "pdfpack:wipe:hb:"


class WipeFailureItem(BaseModel):
    item: str
    reason: str


class WipeProgress(BaseModel):
    completed: int = 0
    total: int = 0
    percent: Optional[int] = None
    unit: str = "stages"


class WipeOperationState(BaseModel):
    operation_id: str
    correlation_id: str
    status: WipeStatus
    stage: WipeStageName
    message: str
    progress: WipeProgress = Field(default_factory=WipeProgress)
    created_at: str
    updated_at: str
    heartbeat_at: str
    deadline_at: str
    elapsed_ms: float = 0.0
    cancel_requested: bool = False
    retryable: bool = False
    attempt: int = 1
    retry_of: Optional[str] = None
    purged_documents: int = 0
    purged_exports: int = 0
    purged_preview_sessions: int = 0
    purged_chunk_sessions: int = 0
    purged_files: int = 0
    purged_audit_logs: int = 0
    purged_idempotency_keys: int = 0
    remaining_documents: int = 0
    remaining_exports: int = 0
    failed_items: List[WipeFailureItem] = Field(default_factory=list)
    timed_out_stages: List[str] = Field(default_factory=list)
    stage_timings_ms: Dict[str, float] = Field(default_factory=dict)
    checkpoint_status: str = "skipped"
    vacuum_status: str = "skipped"
    verified: bool = False
    partial: bool = False
    error_code: Optional[str] = None
    error_message: Optional[str] = None
    session_revoked: bool = False


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso_utc(dt: datetime) -> str:
    return dt.isoformat()


def _parse_iso(raw: str) -> datetime:
    return datetime.fromisoformat(raw.replace("Z", "+00:00"))


def _scope_hash(org_id: Optional[str], ws_id: Optional[str]) -> str:
    raw = f"{org_id or '*'}|{ws_id or '*'}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def _payload_hash(confirm: bool, phrase: str) -> str:
    canonical = json.dumps({"confirm": confirm, "phrase": phrase.strip().upper()}, sort_keys=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _hash_key(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:32]


def _sanitize_failure_items(items: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    out: List[Dict[str, str]] = []
    for entry in items[:50]:
        name = Path(str(entry.get("item") or "item")).name[:120]
        reason = str(entry.get("reason") or "IO_ERROR")[:64]
        out.append({"item": name, "reason": reason})
    return out


class WipeOperationStore:
    """
    Stores wipe operation records in Redis (shared across all Uvicorn workers and surviving
    API restarts) with a thread-safe in-memory fallback when Redis is unreachable.
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._ops: Dict[str, dict] = {}
        self._active: Dict[str, str] = {}
        self._idem: Dict[str, str] = {}
        self._cancelled: Dict[str, float] = {}
        self._heartbeats: Dict[str, float] = {}

    def _redis(self):
        redis_url = getattr(settings, "REDIS_URL", None)
        if not redis_url:
            return None
        return get_sync_redis(redis_url, socket_timeout=1.5)

    def _prune_memory_locked(self) -> None:
        if len(self._ops) <= _MAX_MEMORY_OPS:
            return
        ordered = sorted(
            self._ops.items(),
            key=lambda kv: kv[1].get("updated_at", ""),
        )
        for op_id, _ in ordered[: len(self._ops) - _MAX_MEMORY_OPS]:
            self._ops.pop(op_id, None)
            self._cancelled.pop(op_id, None)
            self._heartbeats.pop(op_id, None)

    def save(self, record: dict) -> None:
        op_id = record["operation_id"]
        client = self._redis()
        if client is not None:
            try:
                client.set(f"{_REDIS_OP_PREFIX}{op_id}", json.dumps(record), ex=WIPE_STATE_TTL_S)
                return
            except Exception as exc:
                logger.warning("wipe.store_redis_save_fallback", operation_id=op_id, error_type=type(exc).__name__)
        with self._lock:
            self._ops[op_id] = dict(record)
            self._prune_memory_locked()

    def get(self, op_id: str) -> Optional[dict]:
        client = self._redis()
        if client is not None:
            try:
                raw = client.get(f"{_REDIS_OP_PREFIX}{op_id}")
                if raw:
                    return json.loads(raw)
                return None
            except Exception as exc:
                logger.warning("wipe.store_redis_get_fallback", operation_id=op_id, error_type=type(exc).__name__)
        with self._lock:
            rec = self._ops.get(op_id)
            return dict(rec) if rec is not None else None

    def get_active(self, scope_h: str) -> Optional[str]:
        client = self._redis()
        if client is not None:
            try:
                val = client.get(f"{_REDIS_ACTIVE_PREFIX}{scope_h}")
                return str(val) if val else None
            except Exception:
                pass
        with self._lock:
            return self._active.get(scope_h)

    def claim_active(self, scope_h: str, op_id: str) -> Tuple[bool, Optional[str]]:
        """Atomically claims the single-flight scope lock. Returns (claimed, existing_op_id)."""
        client = self._redis()
        if client is not None:
            try:
                won = client.set(
                    f"{_REDIS_ACTIVE_PREFIX}{scope_h}",
                    op_id,
                    nx=True,
                    ex=WIPE_LOCK_TTL_S,
                )
                if won:
                    return (True, op_id)
                existing = client.get(f"{_REDIS_ACTIVE_PREFIX}{scope_h}")
                return (False, str(existing) if existing else None)
            except Exception as exc:
                logger.warning("wipe.store_redis_lock_fallback", error_type=type(exc).__name__)
        with self._lock:
            existing = self._active.get(scope_h)
            if existing is None:
                self._active[scope_h] = op_id
                return (True, op_id)
            return (False, existing)

    def release_active(self, scope_h: str, op_id: str) -> None:
        """Releases the scope lock only if still held by op_id (prevents stealing another lock)."""
        client = self._redis()
        if client is not None:
            try:
                key = f"{_REDIS_ACTIVE_PREFIX}{scope_h}"
                # Atomic compare-and-delete Lua script
                client.eval(
                    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
                    1,
                    key,
                    op_id,
                )
                return
            except Exception:
                pass
        with self._lock:
            if self._active.get(scope_h) == op_id:
                self._active.pop(scope_h, None)

    def get_idempotency(self, scope_h: str, idem_key_h: str) -> Optional[str]:
        client = self._redis()
        if client is not None:
            try:
                val = client.get(f"{_REDIS_IDEM_PREFIX}{scope_h}:{idem_key_h}")
                return str(val) if val else None
            except Exception:
                pass
        with self._lock:
            return self._idem.get(f"{scope_h}:{idem_key_h}")

    def claim_idempotency(self, scope_h: str, idem_key_h: str, op_id: str) -> Tuple[bool, str]:
        """Atomically maps (scope, idempotency_key) -> operation_id."""
        client = self._redis()
        if client is not None:
            try:
                key = f"{_REDIS_IDEM_PREFIX}{scope_h}:{idem_key_h}"
                won = client.set(key, op_id, nx=True, ex=WIPE_STATE_TTL_S)
                if won:
                    return (True, op_id)
                existing = client.get(key)
                return (False, str(existing) if existing else op_id)
            except Exception:
                pass
        with self._lock:
            mkey = f"{scope_h}:{idem_key_h}"
            existing = self._idem.get(mkey)
            if existing is None:
                self._idem[mkey] = op_id
                return (True, op_id)
            return (False, existing)

    def request_cancel(self, op_id: str) -> None:
        client = self._redis()
        if client is not None:
            try:
                client.set(f"{_REDIS_CANCEL_PREFIX}{op_id}", "1", ex=WIPE_STATE_TTL_S)
            except Exception:
                pass
        with self._lock:
            self._cancelled[op_id] = time.time()

    def is_cancelled(self, op_id: str) -> bool:
        with self._lock:
            if op_id in self._cancelled:
                return True
        client = self._redis()
        if client is not None:
            try:
                if client.exists(f"{_REDIS_CANCEL_PREFIX}{op_id}"):
                    with self._lock:
                        self._cancelled[op_id] = time.time()
                    return True
            except Exception:
                pass
        return False

    def clear_cancel(self, op_id: str) -> None:
        with self._lock:
            self._cancelled.pop(op_id, None)
        client = self._redis()
        if client is not None:
            try:
                client.delete(f"{_REDIS_CANCEL_PREFIX}{op_id}")
            except Exception:
                pass

    def touch_heartbeat(self, op_id: str, scope_h: str) -> None:
        ts = time.time()
        with self._lock:
            self._heartbeats[op_id] = ts
        client = self._redis()
        if client is not None:
            try:
                client.set(f"{_REDIS_HB_PREFIX}{op_id}", str(ts), ex=WIPE_LOCK_TTL_S)
                # Refresh scope lock TTL while actively alive
                if client.get(f"{_REDIS_ACTIVE_PREFIX}{scope_h}") == op_id:
                    client.expire(f"{_REDIS_ACTIVE_PREFIX}{scope_h}", WIPE_LOCK_TTL_S)
            except Exception:
                pass

    def get_heartbeat_age_s(self, record: dict) -> float:
        op_id = record["operation_id"]
        now = time.time()
        client = self._redis()
        if client is not None:
            try:
                raw = client.get(f"{_REDIS_HB_PREFIX}{op_id}")
                if raw:
                    return max(0.0, now - float(raw))
            except Exception:
                pass
        with self._lock:
            hb_local = self._heartbeats.get(op_id)
            if hb_local is not None:
                return max(0.0, now - hb_local)
        try:
            return max(0.0, (_utc_now() - _parse_iso(record["heartbeat_at"])).total_seconds())
        except Exception:
            return 0.0

    def reset_for_tests(self) -> None:
        with self._lock:
            self._ops.clear()
            self._active.clear()
            self._idem.clear()
            self._cancelled.clear()
            self._heartbeats.clear()


operation_store = WipeOperationStore()
_background_tasks: set[asyncio.Task] = set()


def _to_public_state(record: dict) -> WipeOperationState:
    public = {k: v for k, v in record.items() if not k.startswith("_")}
    return WipeOperationState(**public)


def _new_operation_record(
    *,
    operation_id: str,
    correlation_id: str,
    org_id: Optional[str],
    ws_id: Optional[str],
    is_global_scope: bool,
    attempt: int = 1,
    retry_of: Optional[str] = None,
    pending_file_paths: Optional[List[str]] = None,
    request_hash: Optional[str] = None,
    deadline_s: float = WIPE_OPERATION_DEADLINE_S,
) -> dict:
    now = _utc_now()
    deadline = now + timedelta(seconds=deadline_s)
    return {
        "operation_id": operation_id,
        "correlation_id": correlation_id,
        "status": "QUEUED",
        "stage": "queued",
        "message": "Preparing to wipe data…",
        "progress": {"completed": 0, "total": 6, "percent": 0, "unit": "stages"},
        "created_at": _iso_utc(now),
        "updated_at": _iso_utc(now),
        "heartbeat_at": _iso_utc(now),
        "deadline_at": _iso_utc(deadline),
        "elapsed_ms": 0.0,
        "cancel_requested": False,
        "retryable": False,
        "attempt": attempt,
        "retry_of": retry_of,
        "purged_documents": 0,
        "purged_exports": 0,
        "purged_preview_sessions": 0,
        "purged_chunk_sessions": 0,
        "purged_files": 0,
        "purged_audit_logs": 0,
        "purged_idempotency_keys": 0,
        "remaining_documents": 0,
        "remaining_exports": 0,
        "failed_items": [],
        "timed_out_stages": [],
        "stage_timings_ms": {},
        "checkpoint_status": "skipped",
        "vacuum_status": "skipped",
        "verified": False,
        "partial": False,
        "error_code": None,
        "error_message": None,
        "session_revoked": False,
        # Private server-only metadata (stripped in API responses)
        "_org_id": org_id,
        "_ws_id": ws_id,
        "_scope_hash": _scope_hash(org_id, ws_id),
        "_is_global_scope": is_global_scope,
        "_pending_file_paths": list(dict.fromkeys(pending_file_paths or [])),
        "_request_hash": request_hash,
    }


def _recover_if_stale(record: dict) -> dict:
    """Marks an orphaned RUNNING/QUEUED op as FAILED(WIPE_INTERRUPTED) after server restart."""
    if record["status"] in TERMINAL_STATUSES:
        return record
    age_s = operation_store.get_heartbeat_age_s(record)
    if age_s <= WIPE_HEARTBEAT_STALE_S:
        return record

    now_iso = _iso_utc(_utc_now())
    record["status"] = "FAILED"
    record["stage"] = "done"
    record["retryable"] = True
    record["verified"] = False
    record["error_code"] = "WIPE_INTERRUPTED"
    record["error_message"] = (
        "The server restarted before wipe finished. Check what remains and retry."
    )
    record["message"] = record["error_message"]
    record["updated_at"] = now_iso
    operation_store.save(record)
    operation_store.release_active(record["_scope_hash"], record["operation_id"])
    logger.warning(
        "vault.wipe.interrupted_recovered",
        operation_id=record["operation_id"],
        correlation_id=record["correlation_id"],
        heartbeat_age_s=round(age_s, 2),
        pending_files_count=len(record.get("_pending_file_paths", [])),
    )
    return record


def _assert_record_scope(record: dict, org_id: Optional[str], ws_id: Optional[str]) -> None:
    if record.get("_scope_hash") != _scope_hash(org_id, ws_id):
        raise NotFoundError("Wipe operation not found.", code="WIPE_OPERATION_NOT_FOUND")


def _call_wipe_scope_data_sync(
    org_id: Optional[str],
    ws_id: Optional[str],
    *,
    cancel_check: Callable[[], bool],
    on_progress: Callable[[str, int, int], None],
    deadline_s: float,
    operation_id: str,
    correlation_id: str,
) -> dict:
    structlog.contextvars.bind_contextvars(
        operation_id=operation_id,
        correlation_id=correlation_id,
    )
    fn = repo.wipe_scope_data
    try:
        params = inspect.signature(fn).parameters
        supports_kwargs = any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
        ) or ("cancel_check" in params and "deadline_s" in params)
    except (TypeError, ValueError):
        supports_kwargs = False

    if supports_kwargs:
        return fn(
            org_id,
            ws_id,
            cancel_check=cancel_check,
            on_progress=on_progress,
            deadline_s=deadline_s,
            allow_vacuum=True,
        )
    # Fallback for simplified test monkeypatches accepting only (org_id, workstation_id)
    return fn(org_id, ws_id)


def _count_scope_sync(org_id: Optional[str], ws_id: Optional[str]) -> dict:
    if hasattr(repo, "count_scope_records"):
        return repo.count_scope_records(org_id, ws_id)
    docs = repo.list_documents(org_id, ws_id)
    return {"documents": len(docs), "exports": 0}


def _update_record(record: dict, **fields: Any) -> None:
    record.update(fields)
    now = _utc_now()
    record["updated_at"] = _iso_utc(now)
    record["heartbeat_at"] = _iso_utc(now)
    operation_store.save(record)


def _build_remaining_summary(rem_docs: int, rem_exports: int, failed_count: int) -> str:
    parts: List[str] = []
    if rem_docs > 0:
        parts.append(f"{rem_docs} {'PDF' if rem_docs == 1 else 'PDFs'} left")
    if rem_exports > 0:
        parts.append(f"{rem_exports} {'export' if rem_exports == 1 else 'exports'} left")
    if failed_count > 0:
        parts.append(f"{failed_count} {'file' if failed_count == 1 else 'files'} could not be removed")
    return ", ".join(parts)


async def _run_wipe_pipeline(
    record: dict,
    *,
    raise_on_db_timeout: bool = False,
    operation_deadline_s: float = WIPE_OPERATION_DEADLINE_S,
    db_timeout_s: float = WIPE_DB_TIMEOUT_S,
    list_docs_timeout_s: float = WIPE_LIST_DOCS_TIMEOUT_S,
    purge_task_timeout_s: float = WIPE_PURGE_TASK_TIMEOUT_S,
    event_bus_timeout_s: float = WIPE_EVENT_BUS_TIMEOUT_S,
    files_timeout_s: float = WIPE_FILES_TIMEOUT_S,
    sessions_timeout_s: float = WIPE_SESSIONS_TIMEOUT_S,
    orphan_sweep_timeout_s: float = WIPE_ORPHAN_SWEEP_TIMEOUT_S,
    verify_timeout_s: float = WIPE_VERIFY_TIMEOUT_S,
) -> dict:
    """Executes all wipe stages with cancellation, deadlines, verification, and logging."""
    op_id = record["operation_id"]
    corr_id = record["correlation_id"]
    org_id = record["_org_id"]
    ws_id = record["_ws_id"]
    scope_h = record["_scope_hash"]
    is_global_scope = bool(record["_is_global_scope"])
    timings_ms: Dict[str, float] = record.setdefault("stage_timings_ms", {})
    timed_out_stages: List[str] = record.setdefault("timed_out_stages", [])
    failed_items: List[Dict[str, str]] = []
    pending_files: List[str] = list(dict.fromkeys(record.get("_pending_file_paths", [])))

    total_t0 = time.perf_counter()
    deadline_mono = time.monotonic() + operation_deadline_s

    structlog.contextvars.bind_contextvars(
        operation_id=op_id,
        correlation_id=corr_id,
    )

    def _is_cancelled() -> bool:
        return operation_store.is_cancelled(op_id)

    def _is_timed_out() -> bool:
        return time.monotonic() >= deadline_mono

    def _remaining_budget(cap: float) -> float:
        return max(0.05, min(cap, deadline_mono - time.monotonic()))

    stop_hb = asyncio.Event()

    async def _heartbeat_loop() -> None:
        while not stop_hb.is_set():
            operation_store.touch_heartbeat(op_id, scope_h)
            try:
                await asyncio.wait_for(stop_hb.wait(), timeout=WIPE_HEARTBEAT_INTERVAL_S)
            except asyncio.TimeoutError:
                continue

    hb_task = asyncio.create_task(_heartbeat_loop())

    def _save_stage_progress(stage: WipeStageName, msg: str, completed: int, total: int, unit: str = "stages") -> None:
        pct = None
        if total > 0:
            pct = max(0, min(99, int(round((completed / total) * 100))))
        record["elapsed_ms"] = round((time.perf_counter() - total_t0) * 1000.0, 2)
        record["cancel_requested"] = _is_cancelled()
        if record["cancel_requested"] and record["status"] not in TERMINAL_STATUSES:
            record["status"] = "CANCELLING"
        _update_record(
            record,
            stage=stage,
            message=msg,
            progress={"completed": completed, "total": total, "percent": pct, "unit": unit},
            stage_timings_ms=timings_ms,
            timed_out_stages=timed_out_stages,
        )

    async def _run_optional_stage(
        name: str,
        coro: Awaitable[Any],
        timeout_s: float,
        default: Any = None,
    ) -> Any:
        t0 = time.perf_counter()
        try:
            return await asyncio.wait_for(coro, timeout=_remaining_budget(timeout_s))
        except asyncio.TimeoutError:
            elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
            timed_out_stages.append(name)
            logger.warning(
                "vault.wipe.stage_timeout",
                stage=name,
                timeout_s=timeout_s,
                duration_ms=elapsed,
            )
            return default
        except Exception as exc:
            logger.warning(
                "vault.wipe.stage_error",
                stage=name,
                error_type=type(exc).__name__,
                error=str(exc),
            )
            failed_items.append({"item": name, "reason": "STAGE_ERROR"})
            return default
        finally:
            timings_ms[name] = round((time.perf_counter() - t0) * 1000.0, 2)

    try:
        record["status"] = "RUNNING"
        _save_stage_progress("cancelling_jobs", "Stopping active jobs…", 0, 6, "stages")
        logger.info(
            "vault.wipe.started",
            operation_id=op_id,
            correlation_id=corr_id,
            attempt=record["attempt"],
            retry_of=record.get("retry_of"),
            scope_hash=scope_h,
            pending_files_count=len(pending_files),
        )

        # 1. List and cancel known in-flight pipelines before erasing DB records
        existing_docs = await _run_optional_stage(
            "list_documents",
            asyncio.to_thread(repo.list_documents, org_id, ws_id),
            list_docs_timeout_s,
            default=[],
        )
        t_cancel = time.perf_counter()
        for doc in existing_docs:
            doc_id = doc.get("id")
            if not doc_id:
                continue
            try:
                DocumentService.cancel_pipeline(UUID(str(doc_id)))
            except Exception:
                pass
        timings_ms["cancel_pipelines"] = round((time.perf_counter() - t_cancel) * 1000.0, 2)
        logger.info(
            "vault.wipe.stage_completed",
            stage="cancelling_jobs",
            doc_count=len(existing_docs),
            duration_ms=timings_ms["cancel_pipelines"],
        )

        # Check cancel before mutating database
        if _is_cancelled():
            counts = await _run_optional_stage(
                "verify_cancel",
                asyncio.to_thread(_count_scope_sync, org_id, ws_id),
                verify_timeout_s,
                default={"documents": len(existing_docs), "exports": 0},
            )
            rem_docs = int(counts["documents"])
            rem_exps = int(counts["exports"])
            summary = _build_remaining_summary(rem_docs, rem_exps, len(pending_files))
            msg = f"Wipe cancelled before deleting records. {summary}." if summary else "Wipe cancelled."
            _update_record(
                record,
                status="CANCELLED",
                stage="done",
                message=msg,
                cancel_requested=True,
                retryable=True,
                remaining_documents=rem_docs,
                remaining_exports=rem_exps,
                elapsed_ms=round((time.perf_counter() - total_t0) * 1000.0, 2),
                error_code="WIPE_CANCELLED",
                error_message=msg,
            )
            logger.info(
                "vault.wipe.cancelled",
                stage="cancelling_jobs",
                elapsed_ms=record["elapsed_ms"],
                remaining_documents=rem_docs,
                remaining_exports=rem_exps,
            )
            return record

        # 2. Erase all DB records for this scope (bounded + cooperatively cancellable)
        _save_stage_progress("wiping_db", "Removing database records…", 1, 6, "stages")
        t_db = time.perf_counter()
        db_budget_s = _remaining_budget(db_timeout_s)
        loop = asyncio.get_running_loop()
        last_progress_push = [0.0]

        def _on_db_progress(stage_name: str, completed: int, total: int) -> None:
            now_m = time.monotonic()
            if completed < total and (now_m - last_progress_push[0]) < 0.15:
                return
            last_progress_push[0] = now_m

            def _push() -> None:
                if total > 0:
                    ratio = completed / total
                    pct = max(10, min(55, 10 + int(round(ratio * 45))))
                    record["progress"] = {
                        "completed": completed,
                        "total": total,
                        "percent": pct,
                        "unit": "steps",
                    }
                    record["message"] = f"Removing database records ({completed}/{total})…"
                    record["elapsed_ms"] = round((time.perf_counter() - total_t0) * 1000.0, 2)
                    operation_store.save(record)

            loop.call_soon_threadsafe(_push)

        is_coro_wipe = inspect.iscoroutinefunction(repo.wipe_scope_data)
        try:
            wipe_params = inspect.signature(repo.wipe_scope_data).parameters
            wipe_supports_kwargs = any(
                p.kind == inspect.Parameter.VAR_KEYWORD for p in wipe_params.values()
            ) or ("cancel_check" in wipe_params and "deadline_s" in wipe_params)
        except (TypeError, ValueError):
            wipe_supports_kwargs = False

        db_coro = (
            repo.wipe_scope_data(org_id, ws_id)
            if is_coro_wipe
            else asyncio.to_thread(
                _call_wipe_scope_data_sync,
                org_id,
                ws_id,
                cancel_check=_is_cancelled,
                on_progress=_on_db_progress,
                deadline_s=db_budget_s,
                operation_id=op_id,
                correlation_id=corr_id,
            )
        )
        wait_timeout_s = db_budget_s + (1.5 if wipe_supports_kwargs else 0.0)

        try:
            wipe_result = await asyncio.wait_for(db_coro, timeout=wait_timeout_s)
        except asyncio.TimeoutError:
            elapsed = round((time.perf_counter() - t_db) * 1000.0, 2)
            timings_ms["wipe_scope_data"] = elapsed
            timed_out_stages.append("wipe_scope_data")
            logger.warning(
                "vault.wipe.timeout",
                stage="wipe_scope_data",
                timeout_s=db_budget_s,
                duration_ms=elapsed,
            )
            if raise_on_db_timeout:
                raise GatewayTimeoutError(
                    "Wipe timed out while clearing stored records. Please try again.",
                    code="WIPE_TIMEOUT",
                    details={"operation_id": op_id, "correlation_id": corr_id, "stage": "wipe_scope_data"},
                )
            msg = "Wipe timed out while clearing database records. Check what remains and retry."
            _update_record(
                record,
                status="TIMED_OUT",
                stage="done",
                message=msg,
                retryable=True,
                elapsed_ms=round((time.perf_counter() - total_t0) * 1000.0, 2),
                error_code="WIPE_TIMEOUT",
                error_message=msg,
                stage_timings_ms=timings_ms,
                timed_out_stages=timed_out_stages,
            )
            return record
        except sqlite3.OperationalError as db_err:
            elapsed = round((time.perf_counter() - t_db) * 1000.0, 2)
            timings_ms["wipe_scope_data"] = elapsed
            msg_low = str(db_err).lower()
            is_lock = "locked" in msg_low or "busy" in msg_low
            code = "DATABASE_LOCKED" if is_lock else "DB_WRITE_ERROR"
            user_msg = (
                "The database is busy with another task. Wait a moment and retry wipe."
                if is_lock
                else "Could not clear database records. Please retry wipe."
            )
            logger.error(
                "vault.wipe.error",
                stage="wipe_scope_data",
                error_code=code,
                error_type=type(db_err).__name__,
                duration_ms=elapsed,
            )
            if raise_on_db_timeout:
                raise ServiceUnavailableError(
                    user_msg,
                    code=code,
                    details={"operation_id": op_id, "correlation_id": corr_id},
                )
            _update_record(
                record,
                status="FAILED",
                stage="done",
                message=user_msg,
                retryable=True,
                elapsed_ms=round((time.perf_counter() - total_t0) * 1000.0, 2),
                error_code=code,
                error_message=user_msg,
                stage_timings_ms=timings_ms,
            )
            return record
        finally:
            if "wipe_scope_data" not in timings_ms:
                timings_ms["wipe_scope_data"] = round((time.perf_counter() - t_db) * 1000.0, 2)

        wiped_doc_ids: List[str] = list(wipe_result.get("doc_ids") or [])
        search_result_cache.invalidate_scope(org_id, ws_id)

        # Persist newly discovered unreferenced file paths immediately so crash/retry never drops them
        discovered_files = list(
            dict.fromkeys(
                list(wipe_result.get("unreferenced_storage_paths") or [])
                + list(wipe_result.get("export_file_paths") or [])
            )
        )
        pending_files = list(dict.fromkeys(pending_files + discovered_files))
        record["_pending_file_paths"] = list(pending_files)
        record["purged_documents"] = int(wipe_result.get("purged_documents") or 0)
        record["purged_exports"] = int(wipe_result.get("purged_exports") or 0)
        record["purged_audit_logs"] = int(wipe_result.get("purged_audit_logs") or 0)
        record["purged_idempotency_keys"] = int(wipe_result.get("purged_idempotency_keys") or 0)
        record["checkpoint_status"] = str(wipe_result.get("checkpoint_status") or "skipped")
        record["vacuum_status"] = str(wipe_result.get("vacuum_status") or "skipped")
        operation_store.save(record)

        # Handle cooperative DB cancel or timeout
        if wipe_result.get("cancelled") or wipe_result.get("timed_out"):
            rem_docs = int(wipe_result.get("remaining_scope_documents") or 0)
            rem_exps = int(wipe_result.get("remaining_scope_exports") or 0)
            summary = _build_remaining_summary(rem_docs, rem_exps, len(pending_files))
            is_to = bool(wipe_result.get("timed_out"))
            if is_to and raise_on_db_timeout:
                timed_out_stages.append("wipe_scope_data")
                raise GatewayTimeoutError(
                    "Wipe timed out while clearing stored records. Please try again.",
                    code="WIPE_TIMEOUT",
                    details={"operation_id": op_id, "correlation_id": corr_id, "stage": "wipe_scope_data"},
                )
            status_val: WipeStatus = "TIMED_OUT" if is_to else "CANCELLED"
            err_code = "WIPE_TIMEOUT" if is_to else "WIPE_CANCELLED"
            msg = (
                f"Wipe timed out while clearing database records. {summary}."
                if is_to
                else f"Wipe cancelled. {summary}."
            ) if summary else ("Wipe timed out." if is_to else "Wipe cancelled.")
            if is_to:
                timed_out_stages.append("wipe_scope_data")
            _update_record(
                record,
                status=status_val,
                stage="done",
                message=msg,
                cancel_requested=_is_cancelled(),
                retryable=True,
                remaining_documents=rem_docs,
                remaining_exports=rem_exps,
                elapsed_ms=round((time.perf_counter() - total_t0) * 1000.0, 2),
                error_code=err_code,
                error_message=msg,
                stage_timings_ms=timings_ms,
                timed_out_stages=timed_out_stages,
            )
            logger.info(
                "vault.wipe.cancelled" if not is_to else "vault.wipe.timeout",
                stage="wiping_db",
                elapsed_ms=record["elapsed_ms"],
                remaining_documents=rem_docs,
                remaining_exports=rem_exps,
            )
            return record

        # Cancel any DB-only docs that weren't in RAM cache
        for did in wiped_doc_ids:
            try:
                DocumentService.cancel_pipeline(UUID(did))
            except Exception:
                pass

        logger.info(
            "vault.wipe.stage_completed",
            stage="wiping_db",
            purged_documents=record["purged_documents"],
            purged_exports=record["purged_exports"],
            purged_audit_logs=record["purged_audit_logs"],
            purged_idempotency_keys=record["purged_idempotency_keys"],
            pending_files=len(pending_files),
            checkpoint_status=record["checkpoint_status"],
            vacuum_status=record["vacuum_status"],
            duration_ms=timings_ms["wipe_scope_data"],
        )

        # 3. Purge Redis stream/DLQ tasks and SSE replay history in parallel
        _save_stage_progress("purging_tasks", "Clearing queued background jobs…", 2, 6, "stages")
        t_tasks = time.perf_counter()
        await asyncio.gather(
            _run_optional_stage(
                "purge_redis_tasks",
                asyncio.to_thread(
                    TaskQueue.purge_document_tasks,
                    wiped_doc_ids,
                    None,
                    _remaining_budget(purge_task_timeout_s),
                ),
                purge_task_timeout_s,
                default=0,
            ),
            _run_optional_stage(
                "purge_event_bus",
                event_bus.purge_documents(wiped_doc_ids),
                event_bus_timeout_s,
                default=None,
            ),
        )
        timings_ms["purge_tasks"] = round((time.perf_counter() - t_tasks) * 1000.0, 2)

        # 4. Securely unlink discovered files with per-file progress and failure tracking
        file_paths = [Path(p) for p in pending_files]
        _save_stage_progress(
            "purging_files",
            f"Deleting files (0/{len(file_paths)})…" if file_paths else "Checking stored files…",
            3,
            6,
            "files" if file_paths else "stages",
        )
        t_files = time.perf_counter()

        last_file_push = [0.0]

        def _on_file_progress(done_cnt: int, total_cnt: int) -> None:
            now_m = time.monotonic()
            if done_cnt < total_cnt and (now_m - last_file_push[0]) < 0.2:
                return
            last_file_push[0] = now_m

            def _push() -> None:
                if total_cnt > 0:
                    pct = max(55, min(80, 55 + int(round((done_cnt / total_cnt) * 25))))
                    record["progress"] = {
                        "completed": done_cnt,
                        "total": total_cnt,
                        "percent": pct,
                        "unit": "files",
                    }
                    record["message"] = f"Deleting files ({done_cnt}/{total_cnt})…"
                    record["elapsed_ms"] = round((time.perf_counter() - total_t0) * 1000.0, 2)
                    operation_store.save(record)

            loop.call_soon_threadsafe(_push)

        if file_paths and not _is_cancelled() and not _is_timed_out():
            files_deadline = time.monotonic() + _remaining_budget(files_timeout_s)
            files_res = await _run_optional_stage(
                "purge_files",
                asyncio.to_thread(
                    storage_vault.secure_unlink_many_detailed,
                    file_paths,
                    cancel_check=_is_cancelled,
                    on_progress=_on_file_progress,
                    deadline_monotonic=files_deadline,
                ),
                files_timeout_s + 1.0,
                default={
                    "purged": 0,
                    "failed": [{"item": "vault_files", "reason": "STAGE_TIMEOUT"}],
                    "pending_paths": list(pending_files),
                    "cancelled": False,
                    "timed_out": True,
                },
            )
            record["purged_files"] += int(files_res.get("purged") or 0)
            failed_items.extend(_sanitize_failure_items(files_res.get("failed") or []))
            record["_pending_file_paths"] = list(files_res.get("pending_paths") or [])
            if files_res.get("timed_out") and "purge_files" not in timed_out_stages:
                timed_out_stages.append("purge_files")
        timings_ms["purge_files"] = round((time.perf_counter() - t_files) * 1000.0, 2)

        # 5. Purge preview & chunk sessions in parallel
        _save_stage_progress("purging_sessions", "Clearing temporary previews and uploads…", 4, 6, "stages")
        t_sess = time.perf_counter()
        if not _is_cancelled() and not _is_timed_out():
            sess_deadline = time.monotonic() + _remaining_budget(sessions_timeout_s)
            preview_res, chunk_res = await asyncio.gather(
                _run_optional_stage(
                    "purge_preview_sessions",
                    asyncio.to_thread(
                        storage_vault.purge_preview_sessions_detailed,
                        org_id,
                        ws_id,
                        is_global_scope,
                        cancel_check=_is_cancelled,
                        deadline_monotonic=sess_deadline,
                    ),
                    sessions_timeout_s + 1.0,
                    default={"purged": 0, "failed": [], "cancelled": False, "timed_out": True},
                ),
                _run_optional_stage(
                    "purge_chunk_sessions",
                    asyncio.to_thread(
                        storage_vault.purge_chunk_sessions_detailed,
                        org_id,
                        ws_id,
                        is_global_scope,
                        cancel_check=_is_cancelled,
                        deadline_monotonic=sess_deadline,
                    ),
                    sessions_timeout_s + 1.0,
                    default={"purged": 0, "failed": [], "cancelled": False, "timed_out": True},
                ),
            )
            record["purged_preview_sessions"] += int(preview_res.get("purged") or 0)
            record["purged_chunk_sessions"] += int(chunk_res.get("purged") or 0)
            failed_items.extend(_sanitize_failure_items(preview_res.get("failed") or []))
            failed_items.extend(_sanitize_failure_items(chunk_res.get("failed") or []))
        timings_ms["purge_gather"] = round((time.perf_counter() - t_sess) * 1000.0, 2)

        # 6. Sweep leftover orphaned vault artifacts when global DB is empty
        if (
            int(wipe_result.get("remaining_documents") or 0) == 0
            and int(wipe_result.get("remaining_exports") or 0) == 0
            and not _is_cancelled()
            and not _is_timed_out()
        ):
            _save_stage_progress("sweeping_orphans", "Cleaning leftover temporary files…", 5, 6, "stages")
            orphan_deadline = time.monotonic() + _remaining_budget(orphan_sweep_timeout_s)
            orphan_res = await _run_optional_stage(
                "purge_orphaned_artifacts",
                asyncio.to_thread(
                    storage_vault.purge_orphaned_vault_artifacts_detailed,
                    is_global_scope,
                    cancel_check=_is_cancelled,
                    deadline_monotonic=orphan_deadline,
                ),
                orphan_sweep_timeout_s + 1.0,
                default={"purged": 0, "failed": [], "cancelled": False, "timed_out": True},
            )
            record["purged_files"] += int(orphan_res.get("purged") or 0)
            failed_items.extend(_sanitize_failure_items(orphan_res.get("failed") or []))

        # 7. Verify remaining DB records in scope (never assume success)
        _save_stage_progress("verifying", "Checking that nothing remains…", 5, 6, "stages")
        verify_counts = await _run_optional_stage(
            "verify_scope",
            asyncio.to_thread(_count_scope_sync, org_id, ws_id),
            verify_timeout_s,
            default=None,
        )
        if verify_counts is None:
            rem_docs = int(wipe_result.get("remaining_scope_documents") or 0)
            rem_exps = int(wipe_result.get("remaining_scope_exports") or 0)
            if "verify_scope" not in timed_out_stages:
                failed_items.append({"item": "verify_scope", "reason": "VERIFICATION_FAILED"})
        else:
            rem_docs = int(verify_counts["documents"])
            rem_exps = int(verify_counts["exports"])
        total_ms = round((time.perf_counter() - total_t0) * 1000.0, 2)
        timings_ms["total"] = total_ms

        cancel_hit = _is_cancelled()
        has_file_failures = len(failed_items) > 0
        has_timeouts = len(timed_out_stages) > 0
        has_remaining_records = rem_docs > 0 or rem_exps > 0
        has_pending_files = len(record.get("_pending_file_paths", [])) > 0

        if cancel_hit and (has_remaining_records or has_pending_files):
            summary = _build_remaining_summary(rem_docs, rem_exps, len(record.get("_pending_file_paths", [])))
            msg = f"Wipe cancelled. {summary}."
            final_status: WipeStatus = "CANCELLED"
            err_code: Optional[str] = "WIPE_CANCELLED"
            err_msg: Optional[str] = msg
            verified = False
            partial = True
            retryable = True
        elif has_file_failures or has_timeouts or has_remaining_records or has_pending_files:
            summary = _build_remaining_summary(
                rem_docs,
                rem_exps,
                len(record.get("_pending_file_paths", [])) or len(failed_items),
            )
            if has_timeouts and not has_file_failures and not has_remaining_records:
                msg = f"Wipe finished with a slow cleanup step ({', '.join(timed_out_stages)}). Retry to confirm cleanup."
            elif summary:
                msg = f"Wipe partially completed: {summary}. Retry to finish."
            else:
                msg = "Wipe partially completed. Some cleanup steps did not finish. Retry to finish."
            final_status = "PARTIAL"
            err_code = "WIPE_PARTIAL"
            err_msg = msg
            verified = False
            partial = True
            retryable = True
        else:
            msg = "All session data removed and verified."
            final_status = "COMPLETED"
            err_code = None
            err_msg = None
            verified = True
            partial = False
            retryable = False

        _update_record(
            record,
            status=final_status,
            stage="done",
            message=msg,
            progress={"completed": 6, "total": 6, "percent": 100 if verified else 90, "unit": "stages"},
            elapsed_ms=total_ms,
            cancel_requested=cancel_hit,
            retryable=retryable,
            remaining_documents=rem_docs,
            remaining_exports=rem_exps,
            failed_items=failed_items,
            timed_out_stages=timed_out_stages,
            stage_timings_ms=timings_ms,
            verified=verified,
            partial=partial,
            error_code=err_code,
            error_message=err_msg,
        )

        event_name = (
            "vault.wipe.completed"
            if final_status == "COMPLETED"
            else ("vault.wipe.cancelled" if final_status == "CANCELLED" else "vault.wipe.partial_failure")
        )
        logger.info(
            event_name,
            operation_id=op_id,
            correlation_id=corr_id,
            attempt=record["attempt"],
            status=final_status,
            purged_documents=record["purged_documents"],
            purged_exports=record["purged_exports"],
            purged_files=record["purged_files"],
            purged_preview_sessions=record["purged_preview_sessions"],
            purged_chunk_sessions=record["purged_chunk_sessions"],
            purged_audit_logs=record["purged_audit_logs"],
            purged_idempotency_keys=record["purged_idempotency_keys"],
            remaining_documents=rem_docs,
            remaining_exports=rem_exps,
            failed_items_count=len(failed_items),
            timed_out_stages=timed_out_stages,
            checkpoint_status=record["checkpoint_status"],
            vacuum_status=record["vacuum_status"],
            verified=verified,
            stage_timings_ms=timings_ms,
            total_ms=total_ms,
        )
        return record
    except (GatewayTimeoutError, ServiceUnavailableError):
        raise
    except Exception as exc:
        total_ms = round((time.perf_counter() - total_t0) * 1000.0, 2)
        timings_ms["total"] = total_ms
        logger.error(
            "vault.wipe.error",
            operation_id=op_id,
            correlation_id=corr_id,
            stage=record.get("stage"),
            error_type=type(exc).__name__,
            duration_ms=total_ms,
        )
        msg = "Wipe stopped due to an unexpected server error. Check what remains and retry."
        _update_record(
            record,
            status="FAILED",
            stage="done",
            message=msg,
            retryable=True,
            elapsed_ms=total_ms,
            error_code="WIPE_ERROR",
            error_message=msg,
            stage_timings_ms=timings_ms,
        )
        return record
    finally:
        stop_hb.set()
        try:
            await hb_task
        except Exception:
            pass
        operation_store.release_active(scope_h, op_id)


def _spawn_background_wipe(record: dict) -> None:
    task = asyncio.create_task(_run_wipe_pipeline(record))
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


async def start_wipe_operation(
    *,
    org_id: Optional[str],
    ws_id: Optional[str],
    is_global_scope: bool,
    confirm: bool,
    confirmation_phrase: str,
    idempotency_key: Optional[str] = None,
    correlation_id: Optional[str] = None,
    retry_of: Optional[str] = None,
) -> Tuple[WipeOperationState, bool]:
    """
    Starts a new async wipe operation (or replays an existing idempotent one).
    Returns (state, is_replay_completed).
    """
    if not confirm:
        raise ValidationAppError("Set confirm=true to wipe all data.", code="CONFIRM_REQUIRED")
    if confirmation_phrase.strip().upper() != "WIPE":
        raise ValidationAppError('Type "WIPE" to confirm permanent deletion.', code="CONFIRMATION_MISMATCH")

    scope_h = _scope_hash(org_id, ws_id)
    req_hash = _payload_hash(confirm, confirmation_phrase)
    corr_id = (correlation_id or "").strip()[:64] or f"wipe_{uuid4().hex[:16]}"

    # 1. Check idempotency key first (replay or reject payload mismatch)
    if idempotency_key:
        idem_h = _hash_key(idempotency_key.strip())
        existing_id = operation_store.get_idempotency(scope_h, idem_h)
        if existing_id:
            existing = operation_store.get(existing_id)
            if existing is not None:
                existing = _recover_if_stale(existing)
                if existing.get("_request_hash") and existing.get("_request_hash") != req_hash:
                    raise ValidationAppError(
                        "Idempotency key was reused with a different request payload.",
                        code="IDEMPOTENCY_KEY_REUSED",
                    )
                logger.info(
                    "vault.wipe.idempotent_replay",
                    operation_id=existing["operation_id"],
                    correlation_id=existing["correlation_id"],
                    status=existing["status"],
                )
                return (_to_public_state(existing), existing["status"] == "COMPLETED")

    # 2. Recover any stale active lock from a crashed/restarted worker
    active_id = operation_store.get_active(scope_h)
    if active_id:
        active_rec = operation_store.get(active_id)
        if active_rec is None:
            operation_store.release_active(scope_h, active_id)
        else:
            active_rec = _recover_if_stale(active_rec)
            if active_rec["status"] in TERMINAL_STATUSES:
                operation_store.release_active(scope_h, active_id)
            else:
                raise ConflictError(
                    "A wipe is already running for this session.",
                    code="WIPE_IN_PROGRESS",
                    details={"operation_id": active_rec["operation_id"], "correlation_id": active_rec["correlation_id"]},
                )

    # 3. Carry forward pending files and attempt number if retrying
    pending_paths: List[str] = []
    attempt = 1
    if retry_of:
        prev = operation_store.get(retry_of)
        if prev is not None:
            _assert_record_scope(prev, org_id, ws_id)
            prev = _recover_if_stale(prev)
            pending_paths = list(prev.get("_pending_file_paths") or [])
            attempt = int(prev.get("attempt") or 1) + 1
            corr_id = prev.get("correlation_id") or corr_id

    op_id = f"wipeop_{uuid4().hex[:20]}"
    claimed, holder_id = operation_store.claim_active(scope_h, op_id)
    if not claimed:
        holder = operation_store.get(holder_id) if holder_id else None
        if holder is not None:
            holder = _recover_if_stale(holder)
        raise ConflictError(
            "A wipe is already running for this session.",
            code="WIPE_IN_PROGRESS",
            details={
                "operation_id": holder_id,
                "correlation_id": holder.get("correlation_id") if holder else None,
            },
        )

    if idempotency_key:
        idem_h = _hash_key(idempotency_key.strip())
        won_idem, existing_id = operation_store.claim_idempotency(scope_h, idem_h, op_id)
        if not won_idem:
            operation_store.release_active(scope_h, op_id)
            existing = operation_store.get(existing_id)
            if existing is not None:
                return (_to_public_state(existing), existing["status"] == "COMPLETED")

    record = _new_operation_record(
        operation_id=op_id,
        correlation_id=corr_id,
        org_id=org_id,
        ws_id=ws_id,
        is_global_scope=is_global_scope,
        attempt=attempt,
        retry_of=retry_of,
        pending_file_paths=pending_paths,
        request_hash=req_hash,
    )
    try:
        operation_store.save(record)
        operation_store.touch_heartbeat(op_id, scope_h)

        if retry_of:
            logger.info(
                "vault.wipe.retry_started",
                operation_id=op_id,
                correlation_id=corr_id,
                retry_of=retry_of,
                attempt=attempt,
                pending_files_count=len(pending_paths),
            )

        _spawn_background_wipe(record)
    except Exception:
        operation_store.release_active(scope_h, op_id)
        raise
    return (_to_public_state(record), False)


def get_wipe_operation(
    operation_id: str,
    *,
    org_id: Optional[str],
    ws_id: Optional[str],
) -> WipeOperationState:
    record = operation_store.get(operation_id)
    if record is None:
        raise NotFoundError("Wipe operation not found.", code="WIPE_OPERATION_NOT_FOUND")
    _assert_record_scope(record, org_id, ws_id)
    record = _recover_if_stale(record)
    return _to_public_state(record)


def get_active_wipe_operation(
    *,
    org_id: Optional[str],
    ws_id: Optional[str],
) -> Optional[WipeOperationState]:
    scope_h = _scope_hash(org_id, ws_id)
    active_id = operation_store.get_active(scope_h)
    if not active_id:
        return None
    record = operation_store.get(active_id)
    if record is None:
        operation_store.release_active(scope_h, active_id)
        return None
    record = _recover_if_stale(record)
    if record["status"] in TERMINAL_STATUSES:
        return None
    return _to_public_state(record)


def cancel_wipe_operation(
    operation_id: str,
    *,
    org_id: Optional[str],
    ws_id: Optional[str],
) -> WipeOperationState:
    record = operation_store.get(operation_id)
    if record is None:
        raise NotFoundError("Wipe operation not found.", code="WIPE_OPERATION_NOT_FOUND")
    _assert_record_scope(record, org_id, ws_id)
    record = _recover_if_stale(record)
    if record["status"] in TERMINAL_STATUSES:
        return _to_public_state(record)

    operation_store.request_cancel(operation_id)
    _update_record(
        record,
        cancel_requested=True,
        status="CANCELLING",
        message="Stopping wipe…",
    )
    logger.info(
        "vault.wipe.cancel_requested",
        operation_id=operation_id,
        correlation_id=record["correlation_id"],
        stage=record["stage"],
    )
    return _to_public_state(record)


async def retry_wipe_operation(
    operation_id: str,
    *,
    org_id: Optional[str],
    ws_id: Optional[str],
    is_global_scope: bool,
    idempotency_key: Optional[str] = None,
) -> WipeOperationState:
    prev = operation_store.get(operation_id)
    if prev is None:
        raise NotFoundError("Wipe operation not found.", code="WIPE_OPERATION_NOT_FOUND")
    _assert_record_scope(prev, org_id, ws_id)
    prev = _recover_if_stale(prev)
    if prev["status"] == "COMPLETED":
        return _to_public_state(prev)
    if prev["status"] not in RETRYABLE_STATUSES:
        raise ConflictError(
            "Wipe is still running. Wait for it to finish or cancel it first.",
            code="WIPE_IN_PROGRESS",
            details={"operation_id": prev["operation_id"], "correlation_id": prev["correlation_id"]},
        )

    state, _ = await start_wipe_operation(
        org_id=org_id,
        ws_id=ws_id,
        is_global_scope=is_global_scope,
        confirm=True,
        confirmation_phrase="WIPE",
        idempotency_key=idempotency_key,
        correlation_id=prev.get("correlation_id"),
        retry_of=operation_id,
    )
    return state


async def run_wipe_sync(
    *,
    org_id: Optional[str],
    ws_id: Optional[str],
    is_global_scope: bool,
    correlation_id: Optional[str] = None,
    db_timeout_s: float = WIPE_DB_TIMEOUT_S,
    list_docs_timeout_s: float = WIPE_LIST_DOCS_TIMEOUT_S,
    purge_task_timeout_s: float = WIPE_PURGE_TASK_TIMEOUT_S,
    event_bus_timeout_s: float = WIPE_EVENT_BUS_TIMEOUT_S,
    files_timeout_s: float = WIPE_FILES_TIMEOUT_S,
    sessions_timeout_s: float = WIPE_SESSIONS_TIMEOUT_S,
    orphan_sweep_timeout_s: float = WIPE_ORPHAN_SWEEP_TIMEOUT_S,
    verify_timeout_s: float = WIPE_VERIFY_TIMEOUT_S,
) -> dict:
    """Runs wipe synchronously for the legacy POST /api/v1/vault/wipe endpoint."""
    scope_h = _scope_hash(org_id, ws_id)
    op_id = f"wipeop_{uuid4().hex[:20]}"
    corr_id = (correlation_id or "").strip()[:64] or f"wipe_{uuid4().hex[:16]}"
    claimed, holder_id = operation_store.claim_active(scope_h, op_id)
    if not claimed:
        holder = operation_store.get(holder_id) if holder_id else None
        if holder is not None:
            holder = _recover_if_stale(holder)
            if holder["status"] in TERMINAL_STATUSES:
                operation_store.release_active(scope_h, str(holder_id))
                claimed, holder_id = operation_store.claim_active(scope_h, op_id)
        if not claimed:
            raise ConflictError(
                "A wipe is already running for this session.",
                code="WIPE_IN_PROGRESS",
                details={"operation_id": holder_id},
            )

    record = _new_operation_record(
        operation_id=op_id,
        correlation_id=corr_id,
        org_id=org_id,
        ws_id=ws_id,
        is_global_scope=is_global_scope,
    )
    operation_store.save(record)
    return await _run_wipe_pipeline(
        record,
        raise_on_db_timeout=True,
        operation_deadline_s=max(WIPE_OPERATION_DEADLINE_S, db_timeout_s + 30.0),
        db_timeout_s=db_timeout_s,
        list_docs_timeout_s=list_docs_timeout_s,
        purge_task_timeout_s=purge_task_timeout_s,
        event_bus_timeout_s=event_bus_timeout_s,
        files_timeout_s=files_timeout_s,
        sessions_timeout_s=sessions_timeout_s,
        orphan_sweep_timeout_s=orphan_sweep_timeout_s,
        verify_timeout_s=verify_timeout_s,
    )
