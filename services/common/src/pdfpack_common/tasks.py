"""
PDFpack Reliable Redis Streams Task Queue & Worker Distribution Layer.
Replaces fire-and-forget RPUSH/BLPOP with Redis Streams (XADD / XREADGROUP / XACK / XAUTOCLAIM),
versioned envelopes, bounded retries with exponential backoff, and dead-letter stream routing.
Uses pooled Redis connections from pdfpack_common.redis_pool.
"""

from __future__ import annotations

import json
import os
import time
from typing import Optional, Dict, Any, Tuple
from uuid import UUID, uuid4
import redis

from pdfpack_common.logger import get_logger
from pdfpack_common.redis_pool import get_sync_redis

logger = get_logger("pdfpack_common.tasks")

QUEUE_NAME = "pdfpack:tasks:document_pipeline"
STREAM_NAME = "pdfpack:streams:document_pipeline"
DLQ_STREAM_NAME = "pdfpack:streams:document_pipeline:dlq"
CONSUMER_GROUP = "pdfpack_workers"
HEARTBEAT_KEY = "pdfpack:worker:fleet:heartbeat"
LEASE_KEY_PREFIX = "pdfpack:stream:lease:"
LEASE_TTL_SECONDS = 60
SCHEMA_VERSION = 1
MAX_TASK_ATTEMPTS = 3
CLAIM_MIN_IDLE_MS = 120_000  # 2 minutes before reclaiming orphaned jobs from crashed workers


def get_redis_client(redis_url: Optional[str] = None) -> Optional[redis.Redis]:
    """Returns a pooled Redis client or None if unreachable."""
    client = get_sync_redis(redis_url, socket_timeout=5.0)
    if client is None:
        return None
    try:
        client.ping()
        return client
    except Exception as e:
        logger.debug("redis_connection_unavailable", error=str(e))
        return None


class TaskQueue:
    """Manages reliable Redis Streams task queues with acks, retries, orphan reclaim, and DLQ."""

    @classmethod
    def ensure_consumer_group(cls, redis_client: redis.Redis) -> None:
        try:
            redis_client.xgroup_create(STREAM_NAME, CONSUMER_GROUP, id="0", mkstream=True)
        except Exception as e:
            if "BUSYGROUP" not in str(e):
                logger.debug("redis_xgroup_create_info", error=str(e))

    @classmethod
    def is_worker_fleet_active(cls, redis_client: Optional[redis.Redis] = None) -> bool:
        """Returns True if at least one worker reported a heartbeat within the last 45 seconds."""
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return False
        try:
            val = client.get(HEARTBEAT_KEY)
            if val:
                return (time.time() - float(val)) < 45.0
        except Exception:
            pass
        return False

    @classmethod
    def publish_task(
        cls,
        document_id: UUID,
        pdf_path: str,
        orientation: int = 0,
        is_engineering_drawing: bool = False,
        page_orientations: Optional[Dict[int, int]] = None,
        redis_client: Optional[redis.Redis] = None,
        attempt: int = 1,
        job_id: Optional[str] = None,
    ) -> bool:
        """Publishes a versioned document pipeline task to the Redis Stream (with fallback RPUSH compatibility)."""
        client = redis_client or get_sync_redis(socket_timeout=3.0)
        if not client:
            return False
        try:
            normalized_overrides = {
                str(int(k)): int(v) % 360
                for k, v in (page_orientations or {}).items()
                if int(k) >= 1 and int(v) % 360 in (0, 90, 180, 270)
            }
            payload_dict = {
                "schema_version": SCHEMA_VERSION,
                "job_id": job_id or uuid4().hex,
                "document_id": str(document_id),
                "pdf_path": str(pdf_path),
                "orientation": int(orientation),
                "is_engineering_drawing": bool(is_engineering_drawing),
                "page_orientations": normalized_overrides,
                "attempt": int(attempt),
                "queued_at": time.time(),
            }
            cls.ensure_consumer_group(client)
            client.xadd(STREAM_NAME, {"payload": json.dumps(payload_dict)})
            logger.info(
                "task_dispatched_to_worker_stream",
                document_id=str(document_id),
                job_id=payload_dict["job_id"],
                attempt=attempt,
            )
            return True
        except Exception as e:
            logger.warning("failed_to_dispatch_task_to_queue", error=str(e))
            return False

    @classmethod
    def refresh_task_lease(cls, redis_client: redis.Redis, msg_id: str, consumer_name: str) -> None:
        """Refreshes an in-flight lease so active long-running jobs are never reclaimed by XAUTOCLAIM."""
        try:
            redis_client.setex(f"{LEASE_KEY_PREFIX}{msg_id}", LEASE_TTL_SECONDS, consumer_name)
        except Exception as e:
            logger.debug("task_lease_refresh_failed", message_id=msg_id, error=str(e))

    @classmethod
    def release_task_lease(cls, redis_client: redis.Redis, msg_id: str) -> None:
        """Releases an in-flight lease when task execution finishes."""
        try:
            redis_client.delete(f"{LEASE_KEY_PREFIX}{msg_id}")
        except Exception as e:
            logger.debug("task_lease_release_failed", message_id=msg_id, error=str(e))

    @classmethod
    def pop_stream_task(
        cls,
        redis_client: redis.Redis,
        consumer_name: str,
        block_ms: int = 2000,
    ) -> Optional[Tuple[str, Dict[str, Any]]]:
        """
        Reads one task from the Redis Stream consumer group.
        First attempts to reclaim orphaned in-flight messages from crashed workers (idle > CLAIM_MIN_IDLE_MS and no active lease).
        """
        cls.ensure_consumer_group(redis_client)
        try:
            # 1. Inspect pending entries; only reclaim messages whose worker lease has expired
            pending = redis_client.xpending_range(STREAM_NAME, CONSUMER_GROUP, "-", "+", 10)
            for entry in pending or ():
                mid = entry.get("message_id")
                idle_ms = int(entry.get("time_since_delivered", 0) or 0)
                if not mid or idle_ms < CLAIM_MIN_IDLE_MS:
                    continue
                if redis_client.exists(f"{LEASE_KEY_PREFIX}{mid}"):
                    continue
                claimed = redis_client.xclaim(
                    STREAM_NAME,
                    CONSUMER_GROUP,
                    consumer_name,
                    min_idle_time=CLAIM_MIN_IDLE_MS,
                    message_ids=[mid],
                )
                if claimed:
                    msg_id, fields = claimed[0]
                    raw = fields.get("payload", "{}")
                    data = json.loads(raw)
                    cls.refresh_task_lease(redis_client, msg_id, consumer_name)
                    logger.warning("task_reclaimed_from_crashed_worker", message_id=msg_id, document_id=data.get("document_id"))
                    return (msg_id, data)

            # 2. Read next new message
            entries = redis_client.xreadgroup(
                CONSUMER_GROUP,
                consumer_name,
                {STREAM_NAME: ">"},
                count=1,
                block=block_ms,
            )
            if entries:
                _, messages = entries[0]
                if messages:
                    msg_id, fields = messages[0]
                    raw = fields.get("payload", "{}")
                    cls.refresh_task_lease(redis_client, msg_id, consumer_name)
                    return (msg_id, json.loads(raw))
        except Exception as e:
            logger.error("error_reading_task_stream", error=str(e))
        return None

    @classmethod
    def ack_task(cls, redis_client: redis.Redis, message_id: str) -> None:
        """Acknowledges successful (or permanently failed / DLQ'd) stream message."""
        try:
            redis_client.xack(STREAM_NAME, CONSUMER_GROUP, message_id)
        except Exception as e:
            logger.warning("task_ack_failed", message_id=message_id, error=str(e))

    @classmethod
    def route_to_dlq(cls, redis_client: redis.Redis, task: Dict[str, Any], error_msg: str) -> bool:
        """Moves an exhausted or non-retryable task to the Dead-Letter Stream. Returns True on success."""
        try:
            dlq_entry = {
                **task,
                "failed_at": time.time(),
                "error": error_msg[:1000],
            }
            redis_client.xadd(DLQ_STREAM_NAME, {"payload": json.dumps(dlq_entry)})
            logger.error(
                "task_routed_to_dlq",
                document_id=task.get("document_id"),
                job_id=task.get("job_id"),
                attempts=task.get("attempt"),
                error=error_msg[:300],
            )
            return True
        except Exception as e:
            logger.error("dlq_publish_failed", error=str(e))
            return False

    @classmethod
    def count_message_deliveries(cls, redis_client: redis.Redis, message_id: str) -> int:
        """Returns the Redis Streams delivery count for a pending message (for poison-pill detection)."""
        try:
            pending = redis_client.xpending_range(
                STREAM_NAME,
                CONSUMER_GROUP,
                min=message_id,
                max=message_id,
                count=1,
            )
            if pending:
                entry = pending[0]
                if isinstance(entry, dict):
                    return int(entry.get("times_delivered", 1))
        except Exception as e:
            logger.debug("xpending_delivery_count_failed", message_id=message_id, error=str(e))
        return 1

    @classmethod
    def retry_or_dlq(
        cls,
        redis_client: redis.Redis,
        message_id: str,
        task: Dict[str, Any],
        error_msg: str,
        retryable: bool = True,
    ) -> str:
        """
        Handles failed task outcome safely:
        - Non-retryable (validation/encryption/corrupt PDF) or exhausted attempts -> DLQ + XACK.
        - Retryable -> re-enqueue with incremented attempt + backoff + XACK old msg.
        - Never ACKs the old message if re-enqueueing or DLQ publishing fails (retained for reclaim).
        Returns 'RETRIED', 'DLQ', 'RETRY_FAILED', or 'DLQ_FAILED'.
        """
        attempt = int(task.get("attempt", 1))
        if (not retryable) or attempt >= MAX_TASK_ATTEMPTS:
            if cls.route_to_dlq(redis_client, task, error_msg):
                cls.ack_task(redis_client, message_id)
                return "DLQ"
            return "DLQ_FAILED"

        backoff_seconds = min(30, 2 ** (attempt - 1))
        logger.warning(
            "task_retrying_with_backoff",
            document_id=task.get("document_id"),
            attempt=attempt + 1,
            backoff_seconds=backoff_seconds,
            error=error_msg[:200],
        )
        time.sleep(backoff_seconds)
        published = cls.publish_task(
            document_id=UUID(task["document_id"]),
            pdf_path=task["pdf_path"],
            orientation=int(task.get("orientation", 0)),
            is_engineering_drawing=bool(task.get("is_engineering_drawing", False)),
            page_orientations={
                int(k): int(v) for k, v in (task.get("page_orientations") or {}).items()
            },
            redis_client=redis_client,
            attempt=attempt + 1,
            job_id=task.get("job_id"),
        )
        if published:
            cls.ack_task(redis_client, message_id)
            return "RETRIED"
        logger.error("task_retry_publish_failed_retaining_pending", message_id=message_id, document_id=task.get("document_id"))
        return "RETRY_FAILED"

    @classmethod
    def pop_task(cls, redis_client: redis.Redis, timeout: int = 5) -> Optional[Dict[str, Any]]:
        """Legacy list pop helper kept for compatibility."""
        try:
            item = redis_client.blpop(QUEUE_NAME, timeout=timeout)
            if item:
                _, raw_data = item
                return json.loads(raw_data)
        except Exception as e:
            logger.error("error_popping_task", error=str(e))
        return None

    @classmethod
    def record_heartbeat(cls, redis_client: redis.Redis) -> None:
        try:
            redis_client.set(HEARTBEAT_KEY, str(time.time()), ex=60)
        except Exception:
            pass

    @classmethod
    def queue_metrics(cls, redis_client: Optional[redis.Redis] = None) -> Dict[str, int]:
        """Returns stream depth and DLQ count for observability without leaking internals."""
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return {"stream_length": -1, "dlq_length": -1}
        try:
            return {
                "stream_length": int(client.xlen(STREAM_NAME)),
                "dlq_length": int(client.xlen(DLQ_STREAM_NAME)),
            }
        except Exception:
            return {"stream_length": -1, "dlq_length": -1}

    @classmethod
    def cancel_document(cls, document_id: UUID, redis_client: Optional[redis.Redis] = None) -> bool:
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return False
        try:
            client.set(f"pdfpack:cancelled:{document_id}", "1", ex=3600)
            logger.info("task_cancellation_flag_set_in_redis", document_id=str(document_id))
            return True
        except Exception as e:
            logger.debug("redis_cancel_document_failed", error=str(e))
            return False

    @classmethod
    def is_cancelled(cls, document_id: UUID, redis_client: Optional[redis.Redis] = None) -> bool:
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return False
        try:
            return bool(client.exists(f"pdfpack:cancelled:{document_id}"))
        except Exception:
            return False

    @classmethod
    def uncancel_document(cls, document_id: UUID, redis_client: Optional[redis.Redis] = None) -> bool:
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return False
        try:
            client.delete(f"pdfpack:cancelled:{document_id}")
            return True
        except Exception:
            return False

    @classmethod
    def purge_document_tasks(
        cls,
        document_ids: list[str],
        redis_client: Optional[redis.Redis] = None,
        deadline_seconds: float = 5.0,
    ) -> int:
        """
        Deletes queued/DLQ Redis Stream entries for wiped documents and cleans up
        cancellation keys (using a short 30s TTL only when an active worker fleet is live).
        Stops scanning once deadline_seconds elapses so large or slow streams cannot hang wipe.
        """
        if not document_ids:
            return 0
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return 0

        target_ids = {str(did) for did in document_ids}
        removed = 0
        deadline = time.monotonic() + max(0.1, deadline_seconds)
        try:
            batch_size = 500
            for stream in (STREAM_NAME, DLQ_STREAM_NAME):
                cursor = "-"
                while True:
                    if time.monotonic() >= deadline:
                        logger.warning(
                            "redis_purge_document_tasks_deadline_exceeded",
                            stream=stream,
                            removed=removed,
                            deadline_seconds=deadline_seconds,
                        )
                        break
                    try:
                        entries = client.xrange(stream, min=cursor, max="+", count=batch_size)
                    except Exception:
                        break
                    if not entries:
                        break
                    to_delete: list[str] = []
                    for msg_id, fields in entries:
                        raw = fields.get("payload", "{}") if isinstance(fields, dict) else "{}"
                        try:
                            data = json.loads(raw)
                        except Exception:
                            continue
                        if str(data.get("document_id", "")) in target_ids:
                            to_delete.append(msg_id)
                    if to_delete:
                        removed += int(client.xdel(stream, *to_delete) or 0)
                    if len(entries) < batch_size:
                        break
                    last_id = entries[-1][0]
                    cursor = f"({last_id}"

            if time.monotonic() < deadline:
                worker_live = cls.is_worker_fleet_active(client)
                for did in target_ids:
                    if time.monotonic() >= deadline:
                        break
                    key = f"pdfpack:cancelled:{did}"
                    try:
                        if worker_live:
                            client.set(key, "1", ex=30)
                        else:
                            client.delete(key)
                    except Exception:
                        pass
        except Exception as e:
            logger.debug("redis_purge_document_tasks_failed", error=str(e))
        return removed
