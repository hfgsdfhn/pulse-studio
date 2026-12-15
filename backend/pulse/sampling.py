"""WebSocket sampling hub and thread-safe application event bus.

Windows' asyncio Proactor timer has a ~15.6 ms floor.  A naive ``await
asyncio.sleep(1/50)`` therefore silently caps streaming at ~30 Hz.  The
sampler below owns its timing in a plain thread (which has millisecond
granularity), reads the target there, and hands snapshots to the asyncio
sender through a small queue.  The sender is free to fan out at each client's
requested rate without ever blocking the acquisition cadence.
"""

from __future__ import annotations

import asyncio
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Deque

from fastapi import WebSocket


class EventBus:
    def __init__(self, capacity: int = 300) -> None:
        self._events: Deque[dict[str, Any]] = deque(maxlen=capacity)
        self._recent: Deque[dict[str, Any]] = deque(maxlen=capacity)

    def publish(self, event: str, data: Any = None) -> None:
        payload = {
            "type": "event",
            "event": event,
            "data": data,
            "ts": time.time(),
        }
        self._events.append(payload)
        self._recent.append(payload)

    def drain(self) -> list[dict[str, Any]]:
        items = list(self._events)
        self._events.clear()
        return items

    def recent(self) -> list[dict[str, Any]]:
        return list(self._recent)


@dataclass
class _Client:
    id: str
    websocket: WebSocket
    ids: set[str] = field(default_factory=set)
    hz: float = 20.0
    paused: bool = False
    last_sent: float = 0.0
    last_error: str = ""
    last_error_at: float = 0.0


class StreamHub:
    def __init__(self, service: Any, events: EventBus) -> None:
        self.service = service
        self.events = events
        self._clients: dict[str, _Client] = {}
        self._clients_lock = threading.RLock()
        self._send_task: asyncio.Task[Any] | None = None
        self._sampler_thread: threading.Thread | None = None
        self._running = False
        self._loop: asyncio.AbstractEventLoop | None = None
        self._queue: asyncio.Queue[tuple[float, dict[str, Any], dict[str, str]]] | None = None
        self._wake = threading.Event()

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._loop = asyncio.get_running_loop()
        self._queue = asyncio.Queue(maxsize=8)
        self._sampler_thread = threading.Thread(
            target=self._sample_loop,
            name="pulse-sampler",
            daemon=True,
        )
        self._sampler_thread.start()
        self._send_task = asyncio.create_task(self._send_loop(), name="pulse-sender")

    async def stop(self) -> None:
        self._running = False
        self._wake.set()
        thread = self._sampler_thread
        if thread is not None:
            thread.join(timeout=1.5)
            self._sampler_thread = None
        if self._send_task:
            self._send_task.cancel()
            try:
                await self._send_task
            except asyncio.CancelledError:
                pass
            self._send_task = None

    async def register(self, websocket: WebSocket) -> _Client:
        client = _Client(id=uuid.uuid4().hex[:8], websocket=websocket)
        with self._clients_lock:
            self._clients[client.id] = client
        await websocket.send_json(
            {
                "type": "hello",
                "clientId": client.id,
                "status": self.service.get_status(),
                "events": self.events.recent()[-8:],
            }
        )
        return client

    def unregister(self, client: _Client) -> None:
        with self._clients_lock:
            self._clients.pop(client.id, None)
        self._wake.set()

    async def handle(self, client: _Client, message: dict[str, Any]) -> None:
        kind = str(message.get("type", ""))
        if kind == "ping":
            await client.websocket.send_json({"type": "pong", "ts": time.time()})
            return
        if kind == "subscribe":
            ids = message.get("ids") or []
            if not isinstance(ids, list):
                ids = []
            client.ids = {str(item) for item in ids[:128]}
            try:
                hz = float(message.get("hz", 20))
            except (TypeError, ValueError):
                hz = 20.0
            client.hz = max(0.5, min(hz, 200.0))
            client.paused = bool(message.get("paused", False)) or not client.ids
            client.last_sent = 0.0
            self._wake.set()
            await client.websocket.send_json(
                {
                    "type": "subscribed",
                    "ids": sorted(client.ids),
                    "hz": client.hz,
                    "paused": client.paused,
                }
            )
            return
        if kind == "pause":
            client.paused = bool(message.get("paused", True))
            self._wake.set()
            await client.websocket.send_json({"type": "paused", "paused": client.paused})
            return
        if kind == "hello":
            await client.websocket.send_json({"type": "hello", "status": self.service.get_status()})

    # ------------------------------------------------------------------ sampler
    def _active_clients(self) -> list[_Client]:
        with self._clients_lock:
            clients = list(self._clients.values())
        return [client for client in clients if not client.paused and client.ids]

    def _sample_loop(self) -> None:
        next_tick = time.perf_counter()
        last_signature: tuple[float, frozenset[str]] | None = None
        while self._running:
            active = self._active_clients()
            if not active:
                self._wake.wait(0.2)
                self._wake.clear()
                next_tick = time.perf_counter()
                last_signature = None
                continue

            max_hz = min(max(client.hz for client in active), 200.0)
            ids: set[str] = set()
            for client in active:
                ids.update(client.ids)
            signature = (round(max_hz, 3), frozenset(ids))
            if signature != last_signature:
                last_signature = signature
                next_tick = time.perf_counter()

            try:
                values, errors = self.service.read_watch_values(ids)
            except Exception as exc:
                values, errors = {}, {watch_id: str(exc) for watch_id in ids}
            timestamp = time.time()

            loop = self._loop
            if loop is not None and self._running:
                try:
                    loop.call_soon_threadsafe(self._push_sample, timestamp, values, errors)
                except RuntimeError:
                    break

            interval = 1.0 / max_hz
            next_tick += interval
            delay = next_tick - time.perf_counter()
            if delay > 0:
                time.sleep(delay)
            else:
                # The read took longer than one period; resynchronise instead of
                # trying to catch up with a burst.
                next_tick = time.perf_counter()

    def _push_sample(
        self,
        timestamp: float,
        values: dict[str, Any],
        errors: dict[str, str],
    ) -> None:
        queue = self._queue
        if queue is None:
            return
        item = (timestamp, values, errors)
        try:
            queue.put_nowait(item)
        except asyncio.QueueFull:
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
            try:
                queue.put_nowait(item)
            except asyncio.QueueFull:
                pass

    # ------------------------------------------------------------------- sender
    async def _send_loop(self) -> None:
        last_events_sent = 0.0
        while self._running:
            item: tuple[float, dict[str, Any], dict[str, str]] | None = None
            queue = self._queue
            if queue is not None:
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=0.12)
                except asyncio.TimeoutError:
                    item = None
            else:
                await asyncio.sleep(0.2)

            with self._clients_lock:
                clients = list(self._clients.values())

            if item is not None:
                # The Windows asyncio loop wakes on ~16 ms boundaries, so
                # several sampler snapshots may be waiting at once.  Drain the
                # batch and deliver each sample according to its own timestamp;
                # otherwise a 50 Hz stream would be artificially capped near
                # 30 Hz by the event-loop tick.
                batch = [item]
                queue = self._queue
                if queue is not None:
                    while len(batch) < 32:
                        try:
                            batch.append(queue.get_nowait())
                        except asyncio.QueueEmpty:
                            break
                for timestamp, values, errors in batch:
                    now = time.monotonic()
                    for client in clients:
                        if client.paused or not client.ids:
                            continue
                        interval = 1.0 / max(client.hz, 0.5)
                        if (
                            client.last_sent
                            and timestamp - client.last_sent < interval * 0.9
                        ):
                            continue
                        client.last_sent = timestamp
                        selected = {
                            watch_id: values[watch_id]
                            for watch_id in client.ids
                            if watch_id in values
                        }
                        payload: dict[str, Any] = {
                            "type": "samples",
                            "t": timestamp,
                            "values": selected,
                        }
                        if errors:
                            selected_errors = {
                                watch_id: message
                                for watch_id, message in errors.items()
                                if watch_id in client.ids
                            }
                            if selected_errors:
                                payload["errors"] = selected_errors
                                message = "; ".join(sorted(set(selected_errors.values())))
                                if message and (
                                    message != client.last_error
                                    or now - client.last_error_at > 3.0
                                ):
                                    client.last_error = message
                                    client.last_error_at = now
                                    self.events.publish(
                                        "sampling.error", {"message": message}
                                    )
                        try:
                            await client.websocket.send_json(payload)
                        except Exception:
                            self.unregister(client)

            now = time.monotonic()
            if now - last_events_sent > 0.12:
                last_events_sent = now
                events = self.events.drain()
                if events:
                    for client in clients:
                        for event in events:
                            try:
                                await client.websocket.send_json(event)
                            except Exception:
                                self.unregister(client)
                                break
