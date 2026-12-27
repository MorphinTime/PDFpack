"""
PDFpack Real-Time Event Bus and Server-Sent Events (SSE) Broadcaster.
Maintains bounded per-document replay history with TTL/LRU eviction and bounded
subscriber queues so slow clients or long uptimes can never exhaust API memory.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections import OrderedDict
from typing import AsyncGenerator, Dict, List, Set
from uuid import UUID

MAX_HISTORY_EVENTS_PER_DOC = 500
MAX_TRACKED_DOCS = 200
COMPLETED_TTL_SECONDS = 1800  # 30 minutes after completion
MAX_SUBSCRIBER_QUEUE_SIZE = 256


class EventBus:
    """Bounded real-time event dispatcher for SSE progress streaming."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._history: "OrderedDict[str, List[str]]" = OrderedDict()
        self._completed_at: Dict[str, float] = {}
        self._lock = asyncio.Lock()

    def _evict_locked(self, now: float) -> None:
        # Remove completed docs past TTL when no active subscribers remain
        expired = [
            doc_id
            for doc_id, ts in self._completed_at.items()
            if (now - ts) > COMPLETED_TTL_SECONDS and not self._subscribers.get(doc_id)
        ]
        for doc_id in expired:
            self._completed_at.pop(doc_id, None)
            self._history.pop(doc_id, None)

        # Enforce max tracked docs LRU cap
        while len(self._history) > MAX_TRACKED_DOCS:
            oldest_id, _ = next(iter(self._history.items()))
            if self._subscribers.get(oldest_id):
                # Avoid evicting actively watched stream history
                break
            self._history.pop(oldest_id, None)
            self._completed_at.pop(oldest_id, None)

    async def subscribe(self, document_id: str) -> asyncio.Queue:
        async with self._lock:
            self._evict_locked(time.monotonic())
            if document_id not in self._subscribers:
                self._subscribers[document_id] = set()
            queue: asyncio.Queue = asyncio.Queue(maxsize=MAX_SUBSCRIBER_QUEUE_SIZE)
            if document_id in self._history:
                self._history.move_to_end(document_id)
                for past_msg in self._history[document_id][-MAX_SUBSCRIBER_QUEUE_SIZE:]:
                    try:
                        queue.put_nowait(past_msg)
                    except asyncio.QueueFull:
                        break
            self._subscribers[document_id].add(queue)
            return queue

    async def unsubscribe(self, document_id: str, queue: asyncio.Queue) -> None:
        async with self._lock:
            if document_id in self._subscribers:
                self._subscribers[document_id].discard(queue)
                if not self._subscribers[document_id]:
                    del self._subscribers[document_id]

    async def purge_documents(self, document_ids: List[str]) -> None:
        """Clears SSE replay history and completion metadata for wiped documents."""
        if not document_ids:
            return
        async with self._lock:
            for doc_id in document_ids:
                self._history.pop(doc_id, None)
                self._completed_at.pop(doc_id, None)
                self._subscribers.pop(doc_id, None)

    async def publish(self, document_id: str, event_type: str, data: dict) -> None:
        """Publishes an event to active SSE subscribers and records bounded history."""
        msg = f"event: {event_type}\ndata: {json.dumps(data)}\n\n"
        now = time.monotonic()
        async with self._lock:
            buf = self._history.setdefault(document_id, [])
            buf.append(msg)
            if len(buf) > MAX_HISTORY_EVENTS_PER_DOC:
                # Retain first event (ready_for_view) + most recent events
                del buf[1 : len(buf) - MAX_HISTORY_EVENTS_PER_DOC + 1]
            self._history.move_to_end(document_id)
            if event_type in ("complete", "error"):
                self._completed_at[document_id] = now
            self._evict_locked(now)
            queues = list(self._subscribers.get(document_id, []))

        for q in queues:
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                # Drop oldest buffered frame for slow client so publisher never blocks
                try:
                    q.get_nowait()
                    q.put_nowait(msg)
                except Exception:
                    pass

    async def event_generator(self, document_id: str) -> AsyncGenerator[str, None]:
        """Async generator yielding SSE messages with replay buffer, keepalives, and clean finish."""
        from pdfpack_api.repository import repo
        from pdfpack_api.metrics import metrics_registry

        metrics_registry.inc_sse()
        queue = await self.subscribe(document_id)
        try:
            yield ": connected\n\n"

            try:
                doc = await asyncio.to_thread(repo.get_document, UUID(document_id))
                if doc:
                    status_val = doc.get("status")
                    if hasattr(status_val, "value"):
                        status_val = status_val.value

                    if status_val in ("READY_FOR_SEARCH", "COMPLETED_WITH_WARNINGS", "FAILED"):
                        if document_id not in self._completed_at:
                            complete_data = {
                                "document_id": document_id,
                                "status": status_val,
                                "search_ready": status_val != "FAILED",
                                "warnings": doc.get("status_details", {}).get("warnings", []),
                            }
                            evt_name = "error" if status_val == "FAILED" else "complete"
                            synth_msg = f"event: {evt_name}\ndata: {json.dumps(complete_data)}\n\n"
                            try:
                                queue.put_nowait(synth_msg)
                            except asyncio.QueueFull:
                                pass
            except Exception:
                pass

            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield msg
                    if "event: complete\n" in msg or "event: error\n" in msg:
                        await asyncio.sleep(0.05)
                        break
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            await self.unsubscribe(document_id, queue)
            metrics_registry.dec_sse()


event_bus = EventBus()
