"""A deterministic simulated Cortex-M target.

It makes the whole application explorable without hardware and is also used by
the UI smoke tests.  Values are generated from smooth analytic signals so the
charts look like a real motor/IMU telemetry stream.
"""

from __future__ import annotations

import math
import threading
import time
from dataclasses import replace
from typing import Any, Iterable

from .codec import CodecError, TypeSpec, Watch, decode_value, encode_value


def _float(label: str = "float") -> TypeSpec:
    return TypeSpec("float", 4, label=label)


def _uint16(label: str = "uint16_t") -> TypeSpec:
    return TypeSpec("int", 2, signed=False, label=label)


def _uint32(label: str = "uint32_t") -> TypeSpec:
    return TypeSpec("int", 4, signed=False, label=label)


def _bool() -> TypeSpec:
    return TypeSpec("bool", 1, label="bool")


def _mode() -> TypeSpec:
    return TypeSpec(
        "enum",
        4,
        signed=False,
        label="enum control_mode",
        enum_values={"IDLE": 0, "TRACK": 1, "BRAKE": 2, "FAULT": 3},
    )


def _readonly(spec: TypeSpec) -> TypeSpec:
    return replace(spec, is_const=True)


class DemoTarget:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self._watch_count = 0
        self.watches = self._build_watches()
        self._by_id = {watch.id: watch for watch in self.watches}
        self._overrides: dict[str, Any] = {}
        self._started = time.monotonic()
        self._last_tick = self._started
        self._rpm = 1180.0
        self._temperature = 37.4
        self._last_read_ms = 0.0

    # -------------------------------------------------------------- definitions
    def _watch(
        self,
        root: str,
        name: str,
        spec: TypeSpec,
        unit: str,
        *,
        writable: bool = False,
    ) -> Watch:
        address = 0x2000_0000 + self._watch_count * 0x10
        self._watch_count += 1
        final_spec = spec if writable else _readonly(spec)
        return Watch(
            id=f"demo:{root}.{name}",
            name=f"{root}.{name}",
            root=root,
            path=(name,),
            address=address,
            spec=final_spec,
            source="PulseDemo.elf",
            unit=unit,
        )

    def _build_watches(self) -> list[Watch]:
        return [
            self._watch("motor", "speed_rpm", _float(), "rpm"),
            self._watch("motor", "current_a", _float(), "A"),
            self._watch("motor", "torque_nm", _float(), "N·m"),
            self._watch("motor", "temperature_c", _float(), "°C"),
            self._watch("motor", "output_w", _float(), "W"),
            self._watch("control", "target_rpm", _float(), "rpm", writable=True),
            self._watch("control", "enabled", _bool(), "", writable=True),
            self._watch("control", "mode", _mode(), "", writable=True),
            self._watch("pid", "kp", _float(), "", writable=True),
            self._watch("pid", "ki", _float(), "", writable=True),
            self._watch("pid", "kd", _float(), "", writable=True),
            self._watch("imu", "roll_deg", _float(), "°"),
            self._watch("imu", "pitch_deg", _float(), "°"),
            self._watch("imu", "yaw_deg", _float(), "°"),
            self._watch("power", "vin_v", _float(), "V"),
            self._watch("power", "ibus_a", _float(), "A"),
            self._watch("power", "watt", _float(), "W"),
            self._watch("sensor", "adc_raw", _uint16(), "LSB"),
            self._watch("loop", "cycle_us", _uint32(), "µs"),
            self._watch("loop", "rate_hz", _float(), "Hz"),
        ]

    # ------------------------------------------------------------------- values
    def _effective_float(self, key: str, default: float) -> float:
        value = self._overrides.get(key, default)
        try:
            return float(value)
        except (TypeError, ValueError):
            return default

    def _enabled(self) -> bool:
        value = self._overrides.get("control.enabled", True)
        if isinstance(value, str):
            return value.strip().lower() in {"1", "true", "on", "yes"}
        return bool(value)

    def _mode_value(self) -> int:
        value = self._overrides.get("control.mode", 1)
        if isinstance(value, str):
            names = {"IDLE": 0, "TRACK": 1, "BRAKE": 2, "FAULT": 3}
            return names.get(value.strip().upper(), 1)
        try:
            return int(value)
        except (TypeError, ValueError):
            return 1

    def _snapshot(self) -> dict[str, Any]:
        now = time.monotonic()
        dt = min(max(now - self._last_tick, 0.0), 0.25)
        self._last_tick = now
        t = now - self._started

        target = self._effective_float("control.target_rpm", 1450.0)
        if not self._enabled() or self._mode_value() == 0:
            target = 0.0
        if self._mode_value() == 2:
            target *= 0.35
        # First-order response gives the line a natural, non-synthetic feel.
        alpha = 1.0 - math.exp(-dt / 0.55) if dt > 0 else 0.02
        self._rpm += (target - self._rpm) * alpha
        rpm = self._rpm + 7.5 * math.sin(t * 23.0) + 3.2 * math.sin(t * 61.0)
        current = 1.55 + (rpm / 1450.0) * 1.9 + 0.16 * math.sin(t * 7.4 + 0.9)
        torque = current * 0.72 + 0.06 * math.sin(t * 31.0)
        temperature_target = 36.5 + current * 5.8
        self._temperature += (temperature_target - self._temperature) * min(dt * 0.12 + 0.0005, 0.2)
        vin = 24.03 + 0.035 * math.sin(t * 0.51) + 0.012 * math.sin(t * 13.0)
        ibus = current * 0.86
        cycle = 184.0 + 9.0 * math.sin(t * 0.37) + 3.0 * math.sin(t * 17.0)
        return {
            "motor.speed_rpm": round(rpm, 3),
            "motor.current_a": round(current, 4),
            "motor.torque_nm": round(torque, 4),
            "motor.temperature_c": round(self._temperature, 3),
            "motor.output_w": round(vin * ibus * 0.93, 3),
            "control.target_rpm": round(target, 3),
            "control.enabled": self._enabled(),
            "control.mode": self._mode_value(),
            "pid.kp": round(self._effective_float("pid.kp", 0.84), 4),
            "pid.ki": round(self._effective_float("pid.ki", 0.012), 5),
            "pid.kd": round(self._effective_float("pid.kd", 0.0036), 5),
            "imu.roll_deg": round(8.6 * math.sin(t * 0.43) + 0.6 * math.sin(t * 5.2), 3),
            "imu.pitch_deg": round(4.2 * math.sin(t * 0.29 + 1.1) + 0.4 * math.sin(t * 4.7), 3),
            "imu.yaw_deg": round(37.0 + 0.9 * math.sin(t * 0.055), 3),
            "power.vin_v": round(vin, 4),
            "power.ibus_a": round(ibus, 4),
            "power.watt": round(vin * ibus, 3),
            "sensor.adc_raw": int(2048 + 620 * math.sin(t * 0.8) + 35 * math.sin(t * 19.0)),
            "loop.cycle_us": int(round(cycle)),
            "loop.rate_hz": round(1_000_000.0 / cycle, 2),
        }

    def read_watches(self, ids: Iterable[str]) -> tuple[dict[str, Any], dict[str, str]]:
        started = time.perf_counter()
        requested = list(ids)
        with self.lock:
            snapshot = self._snapshot()
            values: dict[str, Any] = {}
            errors: dict[str, str] = {}
            for watch_id in requested:
                watch = self._by_id.get(watch_id)
                if watch is None:
                    errors[watch_id] = "演示变量不存在"
                    continue
                key = f"{watch.root}.{watch.path[-1]}"
                if key not in snapshot:
                    errors[watch_id] = "演示变量暂不可用"
                    continue
                values[watch_id] = snapshot[key]
        self._last_read_ms = (time.perf_counter() - started) * 1000
        return values, errors

    def read_all(self) -> dict[str, Any]:
        values, _ = self.read_watches([watch.id for watch in self.watches])
        return values

    @property
    def last_read_ms(self) -> float:
        return self._last_read_ms

    def write_watch(self, watch: Watch, value: Any, halt: bool = True) -> Any:
        with self.lock:
            if not watch.spec.editable or watch.spec.is_const:
                raise CodecError("该演示变量为只读")
            payload = encode_value(watch.spec, value, True)
            canonical = decode_value(watch.spec, payload, True)
            key = f"{watch.root}.{watch.path[-1]}"
            if watch.id == "demo:control.target_rpm":
                canonical = max(0.0, min(8000.0, float(canonical)))
            self._overrides[key] = canonical
            return canonical
