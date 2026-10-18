"""
PDFpack Real-Time Event Bus and Server-Sent Events (SSE) Broadcaster.
Strictly implements Docs/Architecture.md Section 6.1.
"""

from __future__ import annotations

import asyncio
import json
from typing import AsyncGenerator, Dict, Set
from uuid import UUID


class EventBus:
    """
    Real-time event dispatcher delivering asynchronous job progress
    and page completion updates to connected SSE clients.
    """

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._lock = asyncio.Lock()

    async def subscribe(self, document_id: str) -> asyncio.Queue:
        async with self._lock:
            if document_id not in self._subscribers:
                self._subscribers[document_id] = set()
            queue: asyncio.Queue = asyncio.Queue()
            self._subscribers[document_id].add(queue)
            return queue

    async def unsubscribe(self, document_id: str, queue: asyncio.Queue) -> None:
        async with self._lock:
            if document_id in self._subscribers:
                self._subscribers[document_id].discard(queue)
                if not self._subscribers[document_id]:
                    del self._subscribers[document_id]

    async def publish(self, document_id: str, event_type: str, data: dict) -> None:
        """Publishes an event to all active SSE subscribers for this document."""
        msg = f"event: {event_type}\ndata: {json.dumps(data)}\n\n"
        async with self._lock:
            queues = list(self._subscribers.get(document_id, []))

        for q in queues:
            await q.put(msg)

    async def event_generator(self, document_id: str) -> AsyncGenerator[str, None]:
        """Async generator yielding SSE messages."""
        queue = await self.subscribe(document_id)
        try:
            # Send initial connection ping
            yield ": connected\n\n"
            while True:
                msg = await queue.get()
                yield msg
        finally:
            await self.unsubscribe(document_id, queue)


event_bus = EventBus()
