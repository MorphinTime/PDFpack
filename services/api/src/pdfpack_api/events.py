"""
PDFpack Real-Time Event Bus and Server-Sent Events (SSE) Broadcaster.
Strictly implements Docs/Architecture.md Section 6.1 with event replay buffering.
"""

from __future__ import annotations

import asyncio
import json
from typing import AsyncGenerator, Dict, List, Set
from uuid import UUID


class EventBus:
    """
    Real-time event dispatcher delivering asynchronous job progress
    and page completion updates to connected SSE clients.
    Maintains per-document replay history so late-connecting clients never miss completion.
    """

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._history: Dict[str, List[str]] = {}
        self._completed: Set[str] = set()
        self._lock = asyncio.Lock()

    async def subscribe(self, document_id: str) -> asyncio.Queue:
        async with self._lock:
            if document_id not in self._subscribers:
                self._subscribers[document_id] = set()
            queue: asyncio.Queue = asyncio.Queue()
            # Replay existing buffered history for this document immediately
            if document_id in self._history:
                for past_msg in self._history[document_id]:
                    await queue.put(past_msg)
            self._subscribers[document_id].add(queue)
            return queue

    async def unsubscribe(self, document_id: str, queue: asyncio.Queue) -> None:
        async with self._lock:
            if document_id in self._subscribers:
                self._subscribers[document_id].discard(queue)
                if not self._subscribers[document_id]:
                    del self._subscribers[document_id]

    async def publish(self, document_id: str, event_type: str, data: dict) -> None:
        """Publishes an event to all active SSE subscribers for this document and records history."""
        msg = f"event: {event_type}\ndata: {json.dumps(data)}\n\n"
        async with self._lock:
            if document_id not in self._history:
                self._history[document_id] = []
            self._history[document_id].append(msg)
            if event_type in ("complete", "error"):
                self._completed.add(document_id)
            queues = list(self._subscribers.get(document_id, []))

        for q in queues:
            await q.put(msg)

    async def event_generator(self, document_id: str) -> AsyncGenerator[str, None]:
        """Async generator yielding SSE messages with replay buffer, keepalives, and clean finish."""
        from pdfpack_api.repository import repo
        from pdfpack_common.models import DocStatus

        queue = await self.subscribe(document_id)
        try:
            # Initial connection ping
            yield ": connected\n\n"

            # Check if document in repo has already reached terminal state
            try:
                doc = repo.get_document(UUID(document_id))
                if doc:
                    status_val = doc.get("status")
                    if hasattr(status_val, "value"):
                        status_val = status_val.value

                    if status_val in ("READY_FOR_SEARCH", "COMPLETED_WITH_WARNINGS", "FAILED"):
                        if document_id not in self._completed:
                            complete_data = {
                                "document_id": document_id,
                                "status": status_val,
                                "search_ready": status_val != "FAILED",
                                "warnings": doc.get("status_details", {}).get("warnings", []),
                            }
                            evt_name = "error" if status_val == "FAILED" else "complete"
                            synth_msg = f"event: {evt_name}\ndata: {json.dumps(complete_data)}\n\n"
                            await queue.put(synth_msg)
            except Exception:
                pass

            while True:
                try:
                    # 15-second wait to send keepalive comments
                    msg = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield msg
                    # Cleanly close stream after terminal event
                    if "event: complete\n" in msg or "event: error\n" in msg:
                        await asyncio.sleep(0.05)
                        break
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            await self.unsubscribe(document_id, queue)


event_bus = EventBus()

