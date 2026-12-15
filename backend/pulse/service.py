"""Application service: probe lifecycle, firmware symbols, sampling and writes."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from .codec import Watch
from .demo import DemoTarget
from .elf_symbols import FirmwareSymbols
from .firmware import FirmwareFile, FirmwareStore
from .probe import ProbeError, PyOcdProbe
from .sampling import EventBus


@dataclass
class FlashState:
    token: str = ""
    name: str = ""
    status: str = "idle"  # idle | running | success | error
    progress: float = 0.0
    message: str = ""
    started_at: float = 0.0
    finished_at: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "token": self.token,
            "name": self.name,
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
        }


class PulseService:
    def __init__(self, data_dir: Path) -> None:
        self.started_at = time.time()
        self.events = EventBus()
        self.store = FirmwareStore(data_dir)
        self.probe = PyOcdProbe()
        self.demo_target = DemoTarget()
        self.mode = "idle"  # idle | hardware | demo
        self.lock = threading.RLock()
        self.active_firmware: FirmwareFile | None = None
        self.symbols: FirmwareSymbols | None = None
        self.watches: list[Watch] = []
        self._watch_map: dict[str, Watch] = {}
        self.flash = FlashState()
        self.flashing = False
        self.last_read_ms = 0.0
        self._last_error = ""
        self._flash_thread: threading.Thread | None = None
        self._demo_firmware = {
            "token": "demo",
            "name": "PulseDemo_F407.elf",
            "size": 196_608,
            "sha256": "8f31c0a47e2d9b16",
            "format": "demo",
            "uploadedAt": self.started_at,
            "isElf": True,
            "watchCount": len(self.demo_target.watches),
            "variableCount": 108,
            "parseMs": 14,
            "parseError": "",
            "machine": "EM_ARM",
            "entry": "0x08000189",
            "truncated": False,
            "synthetic": True,
        }

    # ------------------------------------------------------------------ helpers
    def _log(self, level: str, message: str) -> None:
        self.events.publish("log", {"level": level, "message": message})

    def _set_watches(self, watches: Iterable[Watch]) -> None:
        items = list(watches)
        with self.lock:
            self.watches = items
            self._watch_map = {watch.id: watch for watch in items}

    def _clear_firmware(self) -> None:
        with self.lock:
            self.active_firmware = None
            self.symbols = None
            self._set_watches([])

    def _status_firmware(self) -> dict[str, Any] | None:
        if self.mode == "demo":
            data = dict(self._demo_firmware)
            data["watchCount"] = len(self.watches)
            return data
        if self.active_firmware is None:
            return None
        data = self.active_firmware.to_dict()
        return data

    def get_status(self) -> dict[str, Any]:
        target = self.probe.target_info().to_dict() if self.probe.connected else None
        if self.mode == "demo":
            target = {
                "name": "PulseDemo F407",
                "partNumber": "STM32F407VGT6",
                "vendor": "Pulse Lab",
                "state": "running",
                "frequency": 1_000_000,
                "generic": False,
            }
        firmware = self._status_firmware()
        return {
            "mode": self.mode,
            "connected": self.mode == "demo" or self.probe.connected,
            "demo": self.mode == "demo",
            "probe": self.probe.probe.to_dict() if self.probe.probe else None,
            "target": target,
            "firmware": firmware,
            "watchCount": len(self.watches),
            "flash": self.flash.to_dict(),
            "sampling": {
                "lastReadMs": round(self.last_read_ms, 2),
                "uptime": int(time.time() - self.started_at),
            },
            "serverTime": time.time(),
            "pyocd": PyOcdProbe.pyocd_available()[0],
        }

    # ----------------------------------------------------------------- discovery
    def list_probes(self) -> list[dict[str, str]]:
        if self.mode == "demo":
            return []
        return [probe.to_dict() for probe in PyOcdProbe.list_probes()]

    def list_targets(self) -> list[str]:
        return PyOcdProbe.list_targets()

    # ------------------------------------------------------------------ sessions
    def connect(
        self,
        probe_id: str | None,
        target: str | None,
        frequency: int,
    ) -> dict[str, Any]:
        with self.lock:
            if self.mode == "demo":
                self.mode = "idle"
                self._clear_firmware()
            # Always close a previous/partial session before opening a new one.
            # Otherwise a failed target probe can leave the CMSIS-DAP handle
            # open and every subsequent attempt returns "already open".
            self.probe.disconnect()
            self._clear_firmware()
            try:
                self.probe.connect(probe_id=probe_id, target=target, frequency=frequency)
            except ProbeError:
                raise
            self.mode = "hardware"
            info = self.probe.target_info()
        self._log("success", f"已连接 {info.part_number or info.name or '目标芯片'}")
        self.events.publish("session.changed", self.get_status())
        return self.get_status()

    def disconnect(self) -> dict[str, Any]:
        with self.lock:
            # Close any session even when mode is idle: a failed connect may
            # have left a partially opened probe behind.
            self.probe.disconnect()
            self.mode = "idle"
            self._clear_firmware()
        self._log("info", "已断开目标")
        self.events.publish("session.changed", self.get_status())
        return self.get_status()

    def enter_demo(self) -> dict[str, Any]:
        with self.lock:
            if self.probe.connected:
                self.probe.disconnect()
            self.mode = "demo"
            self.active_firmware = None
            self.symbols = None
            self._set_watches(self.demo_target.watches)
        self._log("info", "已进入演示模式，数据由内置电机/IMU 模型生成")
        self.events.publish("session.changed", self.get_status())
        return self.get_status()

    # ------------------------------------------------------------------ firmware
    def save_firmware(self, filename: str, content: bytes) -> dict[str, Any]:
        try:
            item = self.store.save(filename, content)
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        with self.lock:
            # Only activate automatically when there is no live target.  On a
            # connected board the new ELF describes firmware that is not
            # running yet; activating it before flashing would read the wrong
            # addresses.  The user can still choose "仅同步变量" explicitly.
            if self.mode == "idle" and item.symbols is not None:
                self.active_firmware = item
                self.symbols = item.symbols
                self._set_watches(item.symbols.watches)
                self._log(
                    "success",
                    f"已从 {item.filename} 同步 {item.watch_count} 个可观测变量",
                )
                self.events.publish("firmware.changed", {"firmware": item.to_dict()})
            elif item.parse_error:
                self._log("warning", item.parse_error)
        return item.to_dict()

    def sync_firmware(self, token: str) -> dict[str, Any]:
        item = self.store.get(token)
        if item.symbols is None:
            raise ValueError(item.parse_error or "该文件不含可用的调试信息")
        with self.lock:
            if self.flashing:
                raise ValueError("烧录进行中，完成后再同步符号")
            if self.mode == "demo":
                self.mode = "idle"
            self.active_firmware = item
            self.symbols = item.symbols
            self._set_watches(item.symbols.watches)
        self._log("success", f"符号已同步：{item.watch_count} 个可观测变量")
        self.events.publish("firmware.changed", {"firmware": item.to_dict()})
        return item.to_dict()

    def _auto_connect(self, probe_id: str | None, target: str | None, frequency: int) -> None:
        if self.probe.connected:
            return
        probes = PyOcdProbe.list_probes()
        chosen = probe_id
        if not chosen:
            if len(probes) == 1:
                chosen = probes[0].id
            elif not probes:
                raise ProbeError("未检测到调试器，无法烧录。")
            else:
                raise ProbeError("检测到多个调试器，请先选择并连接。")
        self.connect(chosen, target, frequency)

    def start_flash(
        self,
        token: str,
        *,
        chip_erase: bool = False,
        probe_id: str | None = None,
        target: str | None = None,
        frequency: int = 4_000_000,
        auto_connect: bool = True,
    ) -> dict[str, Any]:
        if token == "demo" and self.mode == "demo":
            item = FirmwareFile(
                token="demo",
                filename="PulseDemo_F407.elf",
                path="",
                size=196_608,
                sha256="8f31c0a47e2d9b16",
                format="demo",
            )
        else:
            item = self.store.get(token)
        with self.lock:
            if self.flashing:
                raise ValueError("已有烧录任务正在进行")
            self.flashing = True
            self.flash = FlashState(
                token=token,
                name=item.filename,
                status="running",
                progress=0.01,
                message="准备烧录…",
                started_at=time.time(),
            )
        self.events.publish("flash.progress", self.flash.to_dict())
        self._log("info", f"开始烧录 {item.filename}")

        def worker() -> None:
            try:
                if self.mode == "demo":
                    self._simulate_flash(item)
                    return
                if auto_connect and not self.probe.connected:
                    self._auto_connect(probe_id, target, frequency)
                if not self.probe.connected:
                    raise ProbeError("调试器未连接")
                info = self.probe.target_info()
                if info.generic:
                    raise ProbeError(
                        "当前目标被识别为通用 Cortex-M（CoreSightTarget），没有 Flash "
                        "算法，烧录不会真正写入。请断开后重新连接，并在“目标芯片”中"
                        "手动选择 stm32h723xx（或你的具体型号）再烧录。"
                    )

                def progress(fraction: float, operation: str) -> None:
                    with self.lock:
                        self.flash.progress = max(0.02, min(0.97, 0.02 + fraction * 0.95))
                        self.flash.message = _operation_label(operation)
                    self.events.publish("flash.progress", self.flash.to_dict())

                self.probe.flash(item.path, chip_erase=chip_erase, progress=progress)
                with self.lock:
                    self.flash.status = "success"
                    self.flash.progress = 1.0
                    self.flash.message = "烧录完成"
                    self.flash.finished_at = time.time()
                    if item.symbols is not None:
                        self.active_firmware = item
                        self.symbols = item.symbols
                        self._set_watches(item.symbols.watches)
                    else:
                        self.active_firmware = None
                        self.symbols = None
                        self._set_watches([])
                self.events.publish("flash.progress", self.flash.to_dict())
                self._log("success", f"{item.filename} 烧录完成，目标已运行")
                if item.symbols is not None:
                    self._log(
                        "success",
                        f"固件符号已自动同步：{item.watch_count} 个可观测变量",
                    )
                    self.events.publish(
                        "firmware.changed",
                        {"firmware": item.to_dict(), "autoSynced": True},
                    )
                else:
                    self._log(
                        "warning",
                        "烧录成功，但该文件不含调试符号。请导入同版本 ELF/AXF 以监视变量。",
                    )
                self.events.publish("session.changed", self.get_status())
            except Exception as exc:
                message = str(exc) or "烧录失败"
                with self.lock:
                    self.flash.status = "error"
                    self.flash.message = message
                    self.flash.finished_at = time.time()
                self._log("error", message)
                self.events.publish("flash.progress", self.flash.to_dict())
            finally:
                with self.lock:
                    self.flashing = False

        self._flash_thread = threading.Thread(target=worker, name="pulse-flash", daemon=True)
        self._flash_thread.start()
        return self.flash.to_dict()

    def _simulate_flash(self, item: FirmwareFile) -> None:
        steps = [
            (0.08, "擦除 Flash"),
            (0.24, "写入固件"),
            (0.62, "校验数据"),
            (0.86, "复位目标"),
        ]
        for index in range(22):
            time.sleep(0.055)
            fraction = 0.04 + (index + 1) / 22 * 0.92
            label = next((label for threshold, label in steps if fraction <= threshold), "启动固件")
            with self.lock:
                self.flash.progress = fraction
                self.flash.message = f"{label}（演示）"
            self.events.publish("flash.progress", self.flash.to_dict())
        with self.lock:
            self.flash.status = "success"
            self.flash.progress = 1.0
            self.flash.message = "演示固件已运行"
            self.flash.finished_at = time.time()
            self.mode = "demo"
            self.active_firmware = None
            self.symbols = None
            self._set_watches(self.demo_target.watches)
            self.flashing = False
        self.events.publish("flash.progress", self.flash.to_dict())
        self.events.publish("firmware.changed", {"firmware": self._status_firmware(), "autoSynced": True})
        self._log("success", "演示烧录完成，符号已自动同步")
        self.events.publish("session.changed", self.get_status())

    # ----------------------------------------------------------------- variables
    def list_variables(
        self,
        query: str = "",
        root: str = "",
        offset: int = 0,
        limit: int = 200,
    ) -> dict[str, Any]:
        with self.lock:
            watches = list(self.watches)
        needle = query.strip().lower()
        filtered = [
            watch
            for watch in watches
            if (not root or watch.root == root)
            and (not needle or needle in watch.name.lower() or needle in watch.spec.label.lower())
        ]
        roots: dict[str, int] = {}
        for watch in watches:
            roots[watch.root] = roots.get(watch.root, 0) + 1
        start = max(0, offset)
        end = start + max(1, min(limit, 1000))
        return {
            "items": [watch.to_dict() for watch in filtered[start:end]],
            "total": len(filtered),
            "all": len(watches),
            "roots": [{"name": name, "count": count} for name, count in sorted(roots.items())],
            "offset": start,
            "limit": end - start,
            "firmware": self._status_firmware(),
            "truncated": bool(self.symbols and self.symbols.truncated),
        }

    def get_watch(self, watch_id: str) -> dict[str, Any]:
        with self.lock:
            watch = self._watch_map.get(watch_id)
        if watch is None:
            raise KeyError("变量不存在，请刷新变量列表")
        data = watch.to_dict()
        data["target"] = self.get_status()["target"]
        data["mode"] = self.mode
        return data

    def read_watch_values(self, ids: Iterable[str]) -> tuple[dict[str, Any], dict[str, str]]:
        requested = list(ids)
        if self.flashing:
            raise ProbeError("烧录进行中，采样已暂停")
        if self.mode == "demo":
            values, errors = self.demo_target.read_watches(requested)
            self.last_read_ms = self.demo_target.last_read_ms
            return values, errors
        if not self.probe.connected:
            raise ProbeError("目标未连接")
        with self.lock:
            watches = [self._watch_map[watch_id] for watch_id in requested if watch_id in self._watch_map]
            missing = [watch_id for watch_id in requested if watch_id not in self._watch_map]
        values, errors = self.probe.read_watches(watches)
        self.last_read_ms = self.probe.last_read_ms
        for watch_id in missing:
            errors[watch_id] = "变量已失效，请重新同步固件"
        return values, errors

    def write_variable(self, watch_id: str, value: Any, halt: bool = True) -> dict[str, Any]:
        if self.flashing:
            raise ProbeError("烧录进行中，无法写变量")
        with self.lock:
            watch = self._watch_map.get(watch_id)
        if watch is None:
            raise KeyError("变量不存在")
        if not watch.spec.editable or watch.spec.is_const:
            raise ValueError("该变量为只读")
        if self.mode == "demo":
            actual = self.demo_target.write_watch(watch, value, halt)
        else:
            if not self.probe.connected:
                raise ProbeError("目标未连接")
            actual = self.probe.write_watch(watch, value, halt)
        self.events.publish(
            "variable.written",
            {"id": watch.id, "name": watch.name, "value": actual},
        )
        self._log("info", f"已写入 {watch.name} = {actual}")
        return {"id": watch.id, "name": watch.name, "value": actual, "type": watch.spec.label}

    # -------------------------------------------------------------------- target
    def target_control(self, action: str) -> dict[str, Any]:
        if self.mode == "demo":
            if action == "reset":
                self.demo_target = DemoTarget()
                self._set_watches(self.demo_target.watches)
            return {"ok": True, "demo": True, "state": "running" if action != "halt" else "halted"}
        if not self.probe.connected:
            raise ProbeError("目标未连接")
        if action == "halt":
            self.probe.halt()
        elif action == "resume":
            self.probe.resume()
        elif action == "reset":
            self.probe.reset(run=True)
        else:
            raise ValueError("未知操作")
        return {"ok": True, **self.probe.target_info().to_dict()}


def _operation_label(operation: str) -> str:
    mapping = {
        "erase": "擦除 Flash",
        "program": "写入固件",
        "verify": "校验数据",
        "reset": "复位目标",
    }
    for key, text in mapping.items():
        if key in operation.lower():
            return text
    return operation or "烧录中"
