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
    def pop_stream_task(
        cls,
        redis_client: redis.Redis,
        consumer_name: str,
        block_ms: int = 2000,
    ) -> Optional[Tuple[str, Dict[str, Any]]]:
        """
        Reads one task from the Redis Stream consumer group.
        First attempts to reclaim orphaned in-flight messages from crashed workers via XAUTOCLAIM.
        """
        cls.ensure_consumer_group(redis_client)
        try:
            # 1. Reclaim orphaned messages left pending > CLAIM_MIN_IDLE_MS
            reclaimed = redis_client.xautoclaim(
                STREAM_NAME,
                CONSUMER_GROUP,
                consumer_name,
                min_idle_time=CLAIM_MIN_IDLE_MS,
                start_id="0-0",
                count=1,
            )
            if reclaimed and len(reclaimed) >= 2 and reclaimed[1]:
                msg_id, fields = reclaimed[1][0]
                raw = fields.get("payload", "{}")
                data = json.loads(raw)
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
    def route_to_dlq(cls, redis_client: redis.Redis, task: Dict[str, Any], error_msg: str) -> None:
        """Moves an exhausted or non-retryable task to the Dead-Letter Stream."""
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
        except Exception as e:
            logger.error("dlq_publish_failed", error=str(e))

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
        Handles failed task outcome:
        - Non-retryable (validation/encryption/corrupt PDF) or exhausted attempts -> DLQ + XACK.
        - Retryable -> re-enqueue with incremented attempt + exponential backoff delay + XACK old msg.
        Returns 'RETRIED' or 'DLQ'.
        """
        attempt = int(task.get("attempt", 1))
        if (not retryable) or attempt >= MAX_TASK_ATTEMPTS:
            cls.route_to_dlq(redis_client, task, error_msg)
            cls.ack_task(redis_client, message_id)
            return "DLQ"

        backoff_seconds = min(30, 2 ** (attempt - 1))
        logger.warning(
            "task_retrying_with_backoff",
            document_id=task.get("document_id"),
            attempt=attempt + 1,
            backoff_seconds=backoff_seconds,
            error=error_msg[:200],
        )
        time.sleep(backoff_seconds)
        cls.publish_task(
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
        cls.ack_task(redis_client, message_id)
        return "RETRIED"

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
    ) -> int:
        """
        Deletes queued/DLQ Redis Stream entries for wiped documents and cleans up
        cancellation keys (using a short 30s TTL only when an active worker fleet is live).
        """
        if not document_ids:
            return 0
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if not client:
            return 0

        target_ids = {str(did) for did in document_ids}
        removed = 0
        try:
            for stream in (STREAM_NAME, DLQ_STREAM_NAME):
                try:
                    entries = client.xrange(stream, min="-", max="+", count=2000)
                except Exception:
                    continue
                to_delete: list[str] = []
                for msg_id, fields in entries or []:
                    raw = fields.get("payload", "{}") if isinstance(fields, dict) else "{}"
                    try:
                        data = json.loads(raw)
                    except Exception:
                        continue
                    if str(data.get("document_id", "")) in target_ids:
                        to_delete.append(msg_id)
                if to_delete:
                    removed += int(client.xdel(stream, *to_delete) or 0)

            worker_live = cls.is_worker_fleet_active(client)
            for did in target_ids:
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
