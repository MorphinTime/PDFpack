"""
PDFpack Redis Task Queue & Worker Distribution Layer.
Enables asynchronous job distribution to air-gapped worker fleet containers.
"""

from __future__ import annotations

import json
import os
import time
from typing import Optional, Dict, Any
from uuid import UUID
import redis

from pdfpack_common.logger import get_logger

logger = get_logger("pdfpack_common.tasks")

QUEUE_NAME = "pdfpack:tasks:document_pipeline"
HEARTBEAT_KEY = "pdfpack:worker:fleet:heartbeat"


def get_redis_client(redis_url: Optional[str] = None) -> Optional[redis.Redis]:
    """Returns a connected Redis client or None if unreachable."""
    url = redis_url or os.getenv("REDIS_URL")
    if not url:
        return None
    try:
        client = redis.from_url(url, decode_responses=True, socket_timeout=3.0)
        client.ping()
        return client
    except Exception as e:
        logger.debug("redis_connection_unavailable", error=str(e))
        return None


class TaskQueue:
    """Manages Redis task queues for background extraction and worker distribution."""

    @classmethod
    def is_worker_fleet_active(cls, redis_client: Optional[redis.Redis] = None) -> bool:
        """Returns True if at least one worker reported a heartbeat within the last 45 seconds."""
        client = redis_client or get_redis_client()
        if not client:
            return False
        try:
            val = client.get(HEARTBEAT_KEY)
            if val:
                last_beat = float(val)
                return (time.time() - last_beat) < 45.0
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
    ) -> bool:
        """Publishes document pipeline task to Redis queue."""
        client = redis_client or get_redis_client()
        if not client:
            return False
        try:
            normalized_overrides = {
                str(int(k)): int(v) % 360
                for k, v in (page_orientations or {}).items()
                if int(k) >= 1 and int(v) % 360 in (0, 90, 180, 270)
            }
            payload = json.dumps({
                "document_id": str(document_id),
                "pdf_path": str(pdf_path),
                "orientation": int(orientation),
                "is_engineering_drawing": bool(is_engineering_drawing),
                "page_orientations": normalized_overrides,
                "queued_at": time.time(),
            })
            client.rpush(QUEUE_NAME, payload)
            logger.info("task_dispatched_to_worker_queue", document_id=str(document_id))
            return True
        except Exception as e:
            logger.warning("failed_to_dispatch_task_to_queue", error=str(e))
            return False

    @classmethod
    def pop_task(cls, redis_client: redis.Redis, timeout: int = 5) -> Optional[Dict[str, Any]]:
        """Blocks and pops the next task from the Redis task queue."""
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
        """Records active worker timestamp in Redis."""
        try:
            redis_client.set(HEARTBEAT_KEY, str(time.time()), ex=60)
        except Exception:
            pass

    @classmethod
    def cancel_document(cls, document_id: UUID, redis_client: Optional[redis.Redis] = None) -> bool:
        """Sets cancellation key in Redis to notify any active or queued workers to abort."""
        client = redis_client or get_redis_client()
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
        """Checks if document has been cancelled via Redis flag."""
        client = redis_client or get_redis_client()
        if not client:
            return False
        try:
            return bool(client.exists(f"pdfpack:cancelled:{document_id}"))
        except Exception:
            return False

    @classmethod
    def uncancel_document(cls, document_id: UUID, redis_client: Optional[redis.Redis] = None) -> bool:
        """Clears cancellation key when a new document upload or retry starts."""
        client = redis_client or get_redis_client()
        if not client:
            return False
        try:
            client.delete(f"pdfpack:cancelled:{document_id}")
            return True
        except Exception:
            return False

