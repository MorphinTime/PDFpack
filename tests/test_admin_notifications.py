"""Tests for real-time admin notification bus, summary endpoint, and SSE auth guards."""

from __future__ import annotations

import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from pdfpack_api.admin_events import AdminEventBus, publish_admin_event
from pdfpack_api.main import app


def test_admin_event_bus_deduplicates_event_ids():
    async def _run():
        bus = AdminEventBus()
        q = await bus.subscribe()
        try:
            first = await bus.publish_local(
                "user_request",
                {"eventId": "evt_dup_1", "userId": "u1", "name": "Jane", "email": "jane@example.com"},
            )
            second = await bus.publish_local(
                "user_request",
                {"eventId": "evt_dup_1", "userId": "u1", "name": "Jane", "email": "jane@example.com"},
            )
            assert first is True
            assert second is False
            msg = q.get_nowait()
            assert "event: user_request\n" in msg
            assert "evt_dup_1" in msg
            assert q.empty()
        finally:
            await bus.unsubscribe(q)

    asyncio.run(_run())


def test_admin_event_bus_emits_initial_snapshot_and_live_event():
    async def _run():
        bus = AdminEventBus()

        async def _snapshot():
            return {"waiting": 2, "resetRequests": 1, "totalPending": 3}

        gen = bus.event_generator(_snapshot)
        connected = await gen.__anext__()
        assert connected == ": connected\n\n"

        snapshot_frame = await gen.__anext__()
        assert snapshot_frame.startswith("event: snapshot\n")
        payload = json.loads(snapshot_frame.split("data: ", 1)[1].strip())
        assert payload == {"waiting": 2, "resetRequests": 1, "totalPending": 3}

        await bus.publish_local(
            "pin_reset_request",
            {"eventId": "evt_pin_1", "userId": "u2", "name": "Sam", "email": "sam@example.com"},
        )
        live_frame = await gen.__anext__()
        assert live_frame.startswith("event: pin_reset_request\n")
        live_payload = json.loads(live_frame.split("data: ", 1)[1].strip())
        assert live_payload["userId"] == "u2"
        assert live_payload["type"] == "pin_reset_request"
        await gen.aclose()

    asyncio.run(_run())


def test_admin_notifications_require_auth():
    client = TestClient(app)
    res_summary = client.get("/api/v1/admin/notifications/summary")
    assert res_summary.status_code in (401, 403)
    res_events = client.get("/api/v1/admin/notifications/events")
    assert res_events.status_code in (401, 403)


def test_publish_admin_event_returns_event_id_without_redis(monkeypatch):
    from pdfpack_api import admin_events

    monkeypatch.setattr(admin_events.settings, "REDIS_URL", None, raising=False)

    async def _run():
        event_id = await publish_admin_event(
            "user_request",
            {"userId": "u99", "name": "Test User", "email": "test@example.com"},
        )
        assert isinstance(event_id, str)
        assert event_id.startswith("evt_")

    asyncio.run(_run())
