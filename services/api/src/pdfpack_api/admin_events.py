"""
PDFpack Real-Time Admin Notification Event Bus (SSE + Redis Pub/Sub).
Delivers live notifications for new access requests and PIN reset requests
strictly to authenticated admin subscribers.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
import json
from typing import Any, AsyncGenerator, Awaitable, Callable, Dict, Set
from uuid import uuid4

import structlog

from pdfpack_api.config import settings
from pdfpack_common.redis_pool import get_async_redis

logger = structlog.get_logger("pdfpack_api.admin_events")

ADMIN_EVENTS_CHANNEL = "pdfpack:admin:events"
MAX_ADMIN_QUEUE_SIZE = 128
MAX_SEEN_EVENT_IDS = 500
KEEPALIVE_SECONDS = 15.0


class AdminEventBus:
    """Bounded in-process broadcaster with eventId deduplication for SSE clients."""

    def __init__(self) -> None:
        self._subscribers: Set[asyncio.Queue[str]] = set()
        self._seen_event_ids: "OrderedDict[str, None]" = OrderedDict()
        self._lock = asyncio.Lock()

    def _record_event_id_locked(self, event_id: str) -> bool:
        """Returns True if this event_id is new, False if already dispatched."""
        if event_id in self._seen_event_ids:
            return False
        self._seen_event_ids[event_id] = None
        while len(self._seen_event_ids) > MAX_SEEN_EVENT_IDS:
            self._seen_event_ids.popitem(last=False)
        return True

    async def subscribe(self) -> asyncio.Queue[str]:
        async with self._lock:
            queue: asyncio.Queue[str] = asyncio.Queue(maxsize=MAX_ADMIN_QUEUE_SIZE)
            self._subscribers.add(queue)
            return queue

    async def unsubscribe(self, queue: asyncio.Queue[str]) -> None:
        async with self._lock:
            self._subscribers.discard(queue)

    async def publish_local(self, event_type: str, data: Dict[str, Any]) -> bool:
        """Broadcasts an event to active local SSE queues once per eventId."""
        event_id = str(data.get("eventId") or f"evt_{uuid4().hex}")
        payload = {**data, "eventId": event_id, "type": event_type}
        frame = f"event: {event_type}\ndata: {json.dumps(payload)}\n\n"

        async with self._lock:
            if not self._record_event_id_locked(event_id):
                return False
            queues = list(self._subscribers)

        for q in queues:
            try:
                q.put_nowait(frame)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(frame)
                except Exception:
                    pass
        return True

    async def event_generator(
        self,
        snapshot_loader: Callable[[], Awaitable[Dict[str, Any]]],
    ) -> AsyncGenerator[str, None]:
        """Yields initial snapshot, live admin events, and periodic keepalive comments."""
        from pdfpack_api.metrics import metrics_registry

        metrics_registry.inc_sse()
        queue = await self.subscribe()
        try:
            yield ": connected\n\n"
            try:
                snapshot = await snapshot_loader()
                yield f"event: snapshot\ndata: {json.dumps(snapshot)}\n\n"
            except Exception as exc:
                logger.warning("admin_events_snapshot_failed", error=str(exc))

            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=KEEPALIVE_SECONDS)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            await self.unsubscribe(queue)
            metrics_registry.dec_sse()


admin_event_bus = AdminEventBus()


async def publish_admin_event(event_type: str, data: Dict[str, Any]) -> str:
    """
    Publishes an admin notification locally and fans out over Redis pub/sub
    so all API worker processes deliver the alert once.
    """
    event_id = str(data.get("eventId") or f"evt_{uuid4().hex}")
    payload = {
        **data,
        "eventId": event_id,
        "type": event_type,
        "createdAt": data.get("createdAt") or datetime.now(timezone.utc).isoformat(),
    }

    await admin_event_bus.publish_local(event_type, payload)

    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        try:
            client = get_async_redis(redis_url, socket_timeout=1.0)
            if client is not None:
                await client.publish(
                    ADMIN_EVENTS_CHANNEL,
                    json.dumps({"event": event_type, "data": payload}),
                )
        except Exception as exc:
            logger.debug("admin_events_redis_publish_failed", error=str(exc))

    return event_id
