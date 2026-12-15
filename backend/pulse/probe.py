"""Thin, defensive wrapper around pyOCD's SWD probe API."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Iterable

from .codec import CodecError, Watch, decode_value, encode_value
from .extra_targets import register_extra_targets


class ProbeError(RuntimeError):
    pass


@dataclass(slots=True)
class ProbeInfo:
    id: str
    name: str
    vendor: str = ""
    board: str = ""
    kind: str = ""

    def to_dict(self) -> dict[str, str]:
        return {
            "id": self.id,
            "name": self.name,
            "vendor": self.vendor,
            "board": self.board,
            "kind": self.kind,
        }


@dataclass(slots=True)
class TargetInfo:
    name: str = ""
    part_number: str = ""
    vendor: str = ""
    state: str = "unknown"
    frequency: int = 0
    generic: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "partNumber": self.part_number,
            "vendor": self.vendor,
            "state": self.state,
            "frequency": self.frequency,
            "generic": self.generic,
        }


@dataclass(slots=True)
class _ReadGroup:
    start: int
    length: int
    entries: list[tuple[Watch, int]]


class PyOcdProbe:
    """Owns one pyOCD session.

    pyOCD objects are not thread-safe.  Callers must hold ``lock`` while
    performing memory or flash operations; the service layer does that.
    """

    def __init__(self) -> None:
        self._session: Any = None
        self._target: Any = None
        self._probe: ProbeInfo | None = None
        self._frequency = 0
        self._cached_state = "unknown"
        self.lock = threading.RLock()
        self.little_endian = True
        self.last_read_ms = 0.0

    # --------------------------------------------------------------- discovery
    @staticmethod
    def pyocd_available() -> tuple[bool, str]:
        try:
            import pyocd  # noqa: F401

            return True, ""
        except Exception as exc:  # pragma: no cover - depends on host install
            return False, str(exc)

    @staticmethod
    def list_probes() -> list[ProbeInfo]:
        available, error = PyOcdProbe.pyocd_available()
        if not available:
            raise ProbeError(
                "未安装 pyOCD，无法访问调试器。请先运行 pip install -r requirements.txt。"
            ) from RuntimeError(error)
        try:
            from pyocd.core.helpers import ConnectHelper

            probes = ConnectHelper.get_all_connected_probes(blocking=False)
        except Exception as exc:
            raise ProbeError(f"扫描调试器失败：{exc}") from exc
        result: list[ProbeInfo] = []
        for probe in probes:
            try:
                unique_id = str(getattr(probe, "unique_id", "") or "")
                name = (
                    getattr(probe, "product_name", None)
                    or getattr(probe, "description", None)
                    or getattr(probe, "name", None)
                    or "SWD 调试器"
                )
                vendor = getattr(probe, "vendor_name", "") or ""
                board = getattr(probe, "board_name", "") or ""
                kind = probe.__class__.__name__
                result.append(
                    ProbeInfo(
                        id=unique_id or f"{vendor}:{name}",
                        name=str(name),
                        vendor=str(vendor),
                        board=str(board),
                        kind=str(kind),
                    )
                )
            except Exception:
                continue
        return result

    @staticmethod
    def list_targets() -> list[str]:
        try:
            import pyocd.target as target_module

            # Add bundled STM32F405/407/415/417 definitions that pyOCD does
            # not ship as built-in targets (they normally need a CMSIS Pack).
            register_extra_targets()
            table = getattr(target_module, "TARGET", None)
            if table is None:
                return []
            return sorted(str(name) for name in table.keys())
        except Exception:
            return []

    # ---------------------------------------------------------------- lifetime
    @property
    def connected(self) -> bool:
        return self._session is not None and self._target is not None

    @property
    def probe(self) -> ProbeInfo | None:
        return self._probe

    def connect(
        self,
        probe_id: str | None = None,
        target: str | None = None,
        frequency: int = 4_000_000,
    ) -> TargetInfo:
        available, error = self.pyocd_available()
        if not available:
            raise ProbeError("未安装 pyOCD，无法连接调试器。") from RuntimeError(error)
        try:
            from pyocd.core.helpers import ConnectHelper
        except Exception as exc:
            raise ProbeError(f"加载 pyOCD 失败：{exc}") from exc
        register_extra_targets()

        discovered = self.list_probes()
        if probe_id:
            chosen = next((item for item in discovered if item.id == probe_id), None)
            if chosen is None:
                raise ProbeError("没有找到所选调试器，请重新插拔或刷新设备列表。")
        elif len(discovered) == 1:
            chosen = discovered[0]
        elif not discovered:
            raise ProbeError("未检测到调试器。请连接 CMSIS-DAP / J-Link / ST-Link 后重试。")
        else:
            raise ProbeError("检测到多个调试器，请选择一个再连接。")

        options = {
            "frequency": int(min(max(frequency, 100_000), 50_000_000)),
            "resume_on_disconnect": False,
            "auto_unlock": True,
            # Some wireless CMSIS-DAP probes expose both HID (v1) and WinUSB
            # (v2) interfaces.  The v2/pyusb path can assert or time out on these
            # composite devices; HID v1 is slower but reliable.
            "cmsis_dap.prefer_v1": True,
        }
        if target:
            # H723/H7 pyOCD targets run a special reset sequence for
            # ``connect_mode=halt`` that expects a controllable nRESET pin.
            # Wireless probes often do not provide one; pre-reset avoids the
            # ``is_reset_asserted()`` assertion and opens the target reliably.
            options["connect_mode"] = "pre-reset"

        # CMSIS-DAP board/target auto-identification opens the probe briefly
        # before the real session.  On composite wireless probes that temporary
        # v2/pyusb open can time out and leave the interface half-open, which
        # then causes "already open" / assertion failures.  A generic Board is
        # sufficient for Pulse Studio, so skip the association probe.
        try:
            from pyocd.probe.cmsis_dap_probe import CMSISDAPProbe

            if not getattr(CMSISDAPProbe, "_pulse_skip_board_info", False):
                CMSISDAPProbe.create_associated_board = lambda self: None
                CMSISDAPProbe._pulse_skip_board_info = True
        except Exception:
            pass

        session = None
        try:
            session = ConnectHelper.session_with_chosen_probe(
                unique_id=chosen.id,
                target_override=target or None,
                options=options,
                blocking=False,
            )
            if session is None:
                raise ProbeError("无法创建调试会话。")
            session.open()
            target_obj = session.target
            if target_obj is None:
                raise ProbeError("调试器已连接，但无法识别目标芯片。请手动选择 target。")
        except ProbeError:
            if session is not None:
                try:
                    session.close()
                except Exception:
                    pass
            raise
        except Exception as exc:
            if session is not None:
                try:
                    session.close()
                except Exception:
                    pass
            message = str(exc)
            lower = message.lower()
            if "already open" in lower or "busy" in lower or "access denied" in lower:
                raise ProbeError(
                    "调试器已被其他程序占用（常见于 Keil / OpenOCD / STM32CubeProgrammer "
                    "仍持有 CMSIS-DAP）。请先停止这些软件的调试会话，或拔插调试器后重试。"
                ) from exc
            raise ProbeError(f"连接目标失败：{message}") from exc

        self._session = session
        self._target = target_obj
        self._probe = chosen
        self._frequency = int(options["frequency"])
        self.little_endian = bool(getattr(target_obj, "is_little_endian", True))
        try:
            # ``pre-reset`` has already reset the target.  Do not call
            # reset_and_halt() here: some H7 targets assert that nRESET is
            # controllable, which wireless probes do not provide.
            target_obj.resume()
            self._cached_state = "running"
        except Exception:
            pass
        return self.target_info()

    def disconnect(self) -> None:
        with self.lock:
            session = self._session
            self._session = None
            self._target = None
            self._probe = None
            self._frequency = 0
            self._cached_state = "unknown"
            if session is not None:
                try:
                    session.close()
                except Exception:
                    pass

    def target_info(self) -> TargetInfo:
        if not self.connected:
            return TargetInfo()
        target_obj = self._target
        # get_state() performs an SWD register read.  Never issue it
        # concurrently with the sampler: if the probe lock is busy, use the
        # last known state instead of queueing another bus transaction.
        state = self._cached_state
        if self.lock.acquire(blocking=False):
            try:
                state = str(target_obj.get_state()).split(".")[-1].lower()
                self._cached_state = state
            except Exception:
                pass
            finally:
                self.lock.release()
        frequency = self._frequency
        target_name = str(getattr(target_obj, "name", "") or "")
        part_number = str(getattr(target_obj, "part_number", "") or "")
        # pyOCD falls back to a generic CoreSight target when auto-detection
        # fails.  Such a target can read memory but has no flash algorithm, so
        # programming it must not be reported as successful.
        generic = (
            part_number.lower() in {"", "coresighttarget"}
            or target_name.lower() == "cortex_m"
        )
        return TargetInfo(
            name=target_name,
            part_number=part_number,
            vendor=str(getattr(target_obj, "vendor", "") or ""),
            state=state,
            frequency=frequency,
            generic=generic,
        )

    # ---------------------------------------------------------------- memory
    def _read_block(self, address: int, length: int) -> bytes:
        raw = self._target.read_memory_block8(address, length)
        if isinstance(raw, bytes):
            return raw
        if isinstance(raw, bytearray):
            return bytes(raw)
        return bytes(raw)

    def _groups(self, watches: Iterable[Watch]) -> list[_ReadGroup]:
        ordered = sorted(watches, key=lambda watch: (watch.address, watch.size))
        groups: list[_ReadGroup] = []
        current: _ReadGroup | None = None
        for watch in ordered:
            end = watch.address + watch.size
            if (
                current is not None
                and watch.address >= current.start
                and watch.address - (current.start + current.length) <= 12
                and max(current.length, end - current.start) <= 512
            ):
                offset = watch.address - current.start
                current.entries.append((watch, offset))
                current.length = max(current.length, offset + watch.size)
            else:
                current = _ReadGroup(
                    start=watch.address,
                    length=watch.size,
                    entries=[(watch, 0)],
                )
                groups.append(current)
        return groups

    def read_watches(self, watches: Iterable[Watch]) -> tuple[dict[str, Any], dict[str, str]]:
        if not self.connected:
            raise ProbeError("调试器未连接")
        started = time.perf_counter()
        values: dict[str, Any] = {}
        errors: dict[str, str] = {}
        with self.lock:
            for group in self._groups(watches):
                try:
                    block = self._read_block(group.start, group.length)
                except Exception as exc:
                    for watch, _ in group.entries:
                        errors[watch.id] = f"读取失败：{exc}"
                    continue
                for watch, offset in group.entries:
                    try:
                        values[watch.id] = decode_value(
                            watch.spec,
                            block[offset : offset + watch.size],
                            self.little_endian,
                        )
                    except (CodecError, ValueError) as exc:
                        errors[watch.id] = str(exc)
        self.last_read_ms = (time.perf_counter() - started) * 1000
        return values, errors

    def write_watch(self, watch: Watch, value: Any, halt: bool = True) -> Any:
        if not self.connected:
            raise ProbeError("调试器未连接")
        payload = encode_value(watch.spec, value, self.little_endian)
        was_running = False
        with self.lock:
            try:
                state = self._target.get_state()
                was_running = str(state).endswith("RUNNING")
            except Exception:
                was_running = False
            try:
                if halt and was_running:
                    self._target.halt()
                self._target.write_memory_block8(watch.address, payload)
                # Read back so the UI never claims a write succeeded when the
                # target silently ignored it (e.g. write to flash).
                block = self._read_block(watch.address, watch.size)
                actual = decode_value(watch.spec, block, self.little_endian)
            except Exception as exc:
                raise ProbeError(f"写入失败：{exc}") from exc
            finally:
                if was_running and halt:
                    try:
                        self._target.resume()
                        self._cached_state = "running"
                    except Exception:
                        pass
        return actual

    # ---------------------------------------------------------------- control
    def halt(self) -> None:
        with self.lock:
            self._target.halt()
            self._cached_state = "halted"

    def resume(self) -> None:
        with self.lock:
            self._target.resume()
            self._cached_state = "running"

    def reset(self, run: bool = True) -> None:
        with self.lock:
            self._target.reset_and_halt()
            if run:
                self._target.resume()
                self._cached_state = "running"
            else:
                self._cached_state = "halted"

    # ----------------------------------------------------------------- flash
    def flash(
        self,
        path: str,
        *,
        chip_erase: bool = False,
        progress: Callable[[float, str], None] | None = None,
    ) -> None:
        if not self.connected:
            raise ProbeError("调试器未连接")
        info = self.target_info()
        if info.generic:
            raise ProbeError(
                "当前目标被识别为通用 Cortex-M（CoreSightTarget），没有 Flash 算法，"
                "烧录不会真正写入。请断开后重新连接，并在“目标芯片”中手动选择 "
                "stm32h723xx（或你的具体型号）再烧录。"
            )
        try:
            from pyocd.flash.file_programmer import FileProgrammer
        except Exception as exc:
            raise ProbeError(f"加载 pyOCD 烧录模块失败：{exc}") from exc

        last_emit = 0.0

        def on_progress(value: Any) -> None:
            nonlocal last_emit
            try:
                if hasattr(value, "progress"):
                    fraction = float(value.progress)
                else:
                    fraction = float(value)
                    if fraction > 1.5:  # older pyOCD versions pass percent
                        fraction /= 100.0
            except (TypeError, ValueError):
                fraction = 0.0
            now = time.monotonic()
            if progress and (fraction >= 1.0 or now - last_emit > 0.06):
                last_emit = now
                progress(max(0.0, min(1.0, fraction)), "烧录中")

        with self.lock:
            try:
                self._target.reset_and_halt()
                legacy = False
                try:
                    programmer = FileProgrammer(
                        self._session,
                        progress=on_progress,
                        chip_erase="chip" if chip_erase else "auto",
                        smart_flash=not chip_erase,
                    )
                except TypeError:
                    # pyOCD < 0.40 constructor used ``progress_cb`` and accepted
                    # erase options on program().
                    legacy = True
                    programmer = FileProgrammer(self._session, progress_cb=on_progress)
                if legacy:
                    programmer.program(
                        path,
                        chip_erase="chip" if chip_erase else "auto",
                        smart_flash=not chip_erase,
                    )
                else:
                    programmer.program(path)
                if progress:
                    progress(1.0, "reset")
                self._target.reset_and_halt()
                self._target.resume()
                self._cached_state = "running"
            except Exception as exc:
                raise ProbeError(f"烧录失败：{exc}") from exc
            finally:
                try:
                    if self._target.get_state() is not None and str(self._target.get_state()).endswith("HALTED"):
                        # A failed program should not leave the user's target
                        # stuck in a halted state.
                        self._target.resume()
                except Exception:
                    pass
