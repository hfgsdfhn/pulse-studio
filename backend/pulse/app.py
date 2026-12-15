"""FastAPI application for Pulse Studio."""

from __future__ import annotations

import asyncio
import os
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .probe import ProbeError
from .sampling import StreamHub
from .service import PulseService

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if getattr(sys, "frozen", False):
    RESOURCE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
else:
    RESOURCE_ROOT = PROJECT_ROOT
FRONTEND_DIST = RESOURCE_ROOT / "frontend" / "dist"


def _data_dir() -> Path:
    env = os.environ.get("PULSE_DATA_DIR")
    if env:
        return Path(env)
    if getattr(sys, "frozen", False):
        base = os.environ.get("LOCALAPPDATA") or str(Path.home())
        return Path(base) / "PulseStudio"
    return PROJECT_ROOT / ".data"


service = PulseService(_data_dir())
hub = StreamHub(service, service.events)


def _raise_timer_resolution() -> bool:
    """Use a 1 ms Windows timer so 50–200 Hz WebSocket scheduling is accurate.

    The default asyncio Proactor timer granularity on Windows is ~15.6 ms, which
    rounds a 20 ms sleep up to ~31 ms and silently caps sampling near 30 Hz.
    """
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        if ctypes.windll.winmm.timeBeginPeriod(1) == 0:
            return True
    except Exception:
        pass
    return False


def _restore_timer_resolution(enabled: bool) -> None:
    if not enabled:
        return
    try:
        import ctypes

        ctypes.windll.winmm.timeEndPeriod(1)
    except Exception:
        pass


# Raise the timer as early as possible, before uvicorn creates its event loop.
TIMER_RAISED = _raise_timer_resolution()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await hub.start()
    service.events.publish(
        "log",
        {"level": "info", "message": "Pulse Studio 服务已就绪"},
    )
    try:
        yield
    finally:
        await hub.stop()
        if service.probe.connected:
            service.probe.disconnect()
        _restore_timer_resolution(TIMER_RAISED)


app = FastAPI(title="Pulse Studio", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    # The server binds 127.0.0.1 only.  The file:// splash page has a "null"
    # origin and must be able to poll /api/health while the server starts.
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ConnectRequest(BaseModel):
    probeId: str | None = None
    target: str | None = None
    frequency: int = Field(default=4_000_000, ge=100_000, le=50_000_000)


class FlashRequest(BaseModel):
    token: str
    chipErase: bool = False
    probeId: str | None = None
    target: str | None = None
    frequency: int = Field(default=4_000_000, ge=100_000, le=50_000_000)
    autoConnect: bool = True


class WriteRequest(BaseModel):
    id: str
    value: Any
    halt: bool = True


class ReadRequest(BaseModel):
    ids: list[str] = Field(default_factory=list)


@app.exception_handler(ProbeError)
async def _probe_error(_: Request, exc: ProbeError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"error": str(exc), "kind": "probe"})


@app.exception_handler(ValueError)
async def _value_error(_: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"error": str(exc), "kind": "value"})


@app.exception_handler(KeyError)
async def _key_error(_: Request, exc: KeyError) -> JSONResponse:
    message = exc.args[0] if exc.args else "请求的资源不存在"
    return JSONResponse(status_code=404, content={"error": str(message), "kind": "not_found"})


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "version": app.version,
        "timer1ms": TIMER_RAISED,
        "status": service.get_status(),
    }


@app.get("/api/status")
def status() -> dict[str, Any]:
    return service.get_status()


@app.get("/api/probes")
def probes() -> dict[str, Any]:
    return {
        "items": service.list_probes(),
        "pyocd": service.get_status()["pyocd"],
    }


@app.get("/api/targets")
def targets() -> dict[str, Any]:
    return {"items": service.list_targets()}


@app.post("/api/connect")
async def connect(body: ConnectRequest) -> dict[str, Any]:
    return await asyncio.to_thread(
        service.connect,
        body.probeId,
        body.target,
        body.frequency,
    )


@app.post("/api/disconnect")
async def disconnect() -> dict[str, Any]:
    return await asyncio.to_thread(service.disconnect)


@app.post("/api/demo")
async def demo() -> dict[str, Any]:
    return await asyncio.to_thread(service.enter_demo)


@app.post("/api/firmware/upload")
async def upload_firmware(request: Request, filename: str = Query(default="firmware.elf")) -> dict[str, Any]:
    content = await request.body()
    if not content:
        raise ValueError("固件文件为空")
    if len(content) > 64 * 1024 * 1024:
        raise ValueError("固件超过 64 MB 限制")
    return await asyncio.to_thread(service.save_firmware, filename, content)


@app.post("/api/firmware/{token}/sync")
async def sync_firmware(token: str) -> dict[str, Any]:
    return await asyncio.to_thread(service.sync_firmware, token)


@app.get("/api/firmware/recent")
def recent_firmware() -> dict[str, Any]:
    return {"items": service.store.list_recent()}


@app.get("/api/variables")
def variables(
    q: str = "",
    root: str = "",
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=1000),
) -> dict[str, Any]:
    return service.list_variables(query=q, root=root, offset=offset, limit=limit)


@app.get("/api/variables/{watch_id:path}")
def variable(watch_id: str) -> dict[str, Any]:
    return service.get_watch(watch_id)


@app.post("/api/read")
async def read(body: ReadRequest) -> dict[str, Any]:
    ids = body.ids[:128]
    values, errors = await asyncio.to_thread(service.read_watch_values, ids)
    return {"t": time.time(), "values": values, "errors": errors}


@app.post("/api/write")
async def write(body: WriteRequest) -> dict[str, Any]:
    return await asyncio.to_thread(service.write_variable, body.id, body.value, body.halt)


@app.post("/api/flash")
def flash(body: FlashRequest) -> dict[str, Any]:
    return service.start_flash(
        body.token,
        chip_erase=body.chipErase,
        probe_id=body.probeId,
        target=body.target,
        frequency=body.frequency,
        auto_connect=body.autoConnect,
    )


@app.post("/api/target/{action}")
async def target(action: str) -> dict[str, Any]:
    if action not in {"halt", "resume", "reset"}:
        raise ValueError("未知操作")
    return await asyncio.to_thread(service.target_control, action)


@app.get("/api/events")
def events(limit: int = Query(default=60, ge=1, le=300)) -> dict[str, Any]:
    return {"items": service.events.recent()[-limit:]}


@app.websocket("/ws")
async def websocket(ws: WebSocket) -> None:
    await ws.accept()
    client = await hub.register(ws)
    try:
        while True:
            message = await ws.receive_json()
            if isinstance(message, dict):
                await hub.handle(client, message)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        hub.unregister(client)


if FRONTEND_DIST.exists():
    assets = FRONTEND_DIST / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(FRONTEND_DIST / "index.html")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str) -> Any:
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"error": "接口不存在"})
        candidate = FRONTEND_DIST / full_path
        if candidate.is_file() and FRONTEND_DIST in candidate.resolve().parents:
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
else:

    @app.get("/", include_in_schema=False)
    def missing_frontend() -> HTMLResponse:
        return HTMLResponse(
            "<html><body style='font-family:sans-serif;padding:48px'>"
            "<h2>Pulse Studio API 已运行</h2>"
            "<p>前端尚未构建。请运行 <code>cd frontend && npm install && npm run build</code>，"
            "或使用 <code>npm run dev</code> 启动开发界面。</p>"
            "</body></html>"
        )
