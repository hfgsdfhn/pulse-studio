from __future__ import annotations

import shutil
import time
from pathlib import Path

from pulse.firmware import FirmwareStore
from pulse.service import PulseService

EXAMPLES = Path(__file__).resolve().parents[2] / "examples"


class FakeProbe:
    def __init__(self) -> None:
        self.connected = True
        self.probe = None
        self.last_read_ms = 0.0
        self.flashed: list[str] = []
        self.lock = None

    def target_info(self):
        from pulse.probe import TargetInfo

        return TargetInfo(
            name="fake",
            part_number="FAKE-F407",
            vendor="Test",
            state="running",
            frequency=4_000_000,
        )

    def flash(self, path: str, *, chip_erase: bool = False, progress=None) -> None:
        self.flashed.append(path)
        for step in range(1, 6):
            time.sleep(0.01)
            if progress:
                progress(step / 5, "program")
        if progress:
            progress(1.0, "reset")

    def read_watches(self, watches):
        return {watch.id: 0 for watch in watches}, {}

    def disconnect(self) -> None:
        self.connected = False


class GenericFakeProbe(FakeProbe):
    def target_info(self):
        info = super().target_info()
        info.generic = True
        return info


def test_generic_target_refuses_flash_and_reports_error() -> None:
    data_dir = Path(".data-generic-test")
    shutil.rmtree(data_dir, ignore_errors=True)
    try:
        service = PulseService(data_dir)
        item = service.store.save(
            "demo_firmware.elf",
            (EXAMPLES / "demo_firmware.elf").read_bytes(),
        )
        probe = GenericFakeProbe()
        service.probe = probe  # type: ignore[assignment]
        service.mode = "hardware"
        service.start_flash(item.token)
        deadline = time.monotonic() + 5
        while service.flashing and time.monotonic() < deadline:
            time.sleep(0.02)
        assert service.flash.status == "error"
        assert "通用 Cortex-M" in service.flash.message
        assert probe.flashed == []
    finally:
        shutil.rmtree(data_dir, ignore_errors=True)


def test_successful_flash_automatically_activates_symbols() -> None:
    data_dir = Path(".data-flash-test")
    shutil.rmtree(data_dir, ignore_errors=True)
    try:
        service = PulseService(data_dir)
        item = service.store.save(
            "demo_firmware.elf",
            (EXAMPLES / "demo_firmware.elf").read_bytes(),
        )
        service.probe = FakeProbe()  # type: ignore[assignment]
        service.mode = "hardware"
        service.start_flash(item.token)
        deadline = time.monotonic() + 5
        while service.flashing and time.monotonic() < deadline:
            time.sleep(0.02)
        assert service.flash.status == "success"
        assert service.active_firmware is not None
        assert service.active_firmware.token == item.token
        assert len(service.watches) == item.watch_count
        assert service.probe.flashed == [item.path]  # type: ignore[attr-defined]
    finally:
        shutil.rmtree(data_dir, ignore_errors=True)
