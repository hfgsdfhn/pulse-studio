from __future__ import annotations

from pulse.extra_targets import register_extra_targets
from pulse.probe import PyOcdProbe


def test_stm32f4_targets_are_registered_and_listed() -> None:
    assert register_extra_targets() is True
    # Idempotent: a second call must not fail or duplicate.
    assert register_extra_targets() is True

    from pyocd.target import TARGET

    expected = {
        "stm32f405rg": "STM32F405RG",
        "stm32f407ve": "STM32F407VE",
        "stm32f407vg": "STM32F407VG",
        "stm32f407ze": "STM32F407ZE",
        "stm32f407zg": "STM32F407ZG",
        "stm32f417vg": "STM32F417VG",
    }
    listed = set(PyOcdProbe.list_targets())
    for name, part in expected.items():
        assert name in TARGET
        assert part == TARGET[name].PART_NUMBER
        assert name in listed


def test_stm32f407vg_memory_map() -> None:
    register_extra_targets()
    from pyocd.target import TARGET

    memory_map = TARGET["stm32f407vg"].MEMORY_MAP
    flash = sorted(
        (region for region in memory_map.regions if region.is_flash),
        key=lambda region: region.start,
    )
    assert [(hex(r.start), hex(r.length), hex(r.sector_size)) for r in flash] == [
        ("0x8000000", "0x10000", "0x4000"),
        ("0x8010000", "0x10000", "0x10000"),
        ("0x8020000", "0xe0000", "0x20000"),
    ]
    assert sum(region.length for region in flash) == 0x100000
    assert memory_map.get_region_for_address(0x20000000).length == 0x20000
    assert memory_map.get_region_for_address(0x10000000).length == 0x10000


def test_stm32f417ze_is_512k() -> None:
    register_extra_targets()
    from pyocd.target import TARGET

    memory_map = TARGET["stm32f417ze"].MEMORY_MAP
    flash = [region for region in memory_map.regions if region.is_flash]
    assert sum(region.length for region in flash) == 0x80000


def test_existing_builtin_targets_are_not_overwritten() -> None:
    register_extra_targets()
    from pyocd.target import TARGET

    # stm32f429xg is a pyOCD built-in; our registration must leave it alone.
    cls = TARGET["stm32f429xg"]
    assert cls.__module__.startswith("pyocd.target.builtin")
