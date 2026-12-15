"""Extra SWD targets bundled with Pulse Studio.

pyOCD 0.47 only ships a small subset of STM32 devices as built-in targets
(STM32F412 / F429 / F439 / F767 / H7 ...).  The very common STM32F405 /
F407 / F415 / F417 family normally comes from a CMSIS Device Family Pack, so
without a pack installed those chips are missing from the target list and
connect fails with "Target type ... not recognized".

All four families share the F4 flash controller, the same sector layout and
the bundled STM32F41x SVD.  The flash programming algorithm that pyOCD ships
for STM32F429 is the same ST F4 algorithm, so we can register minimal target
definitions locally.  Nothing is downloaded and no pack is required.

Registration is lazy (only when pyOCD itself is available) and idempotent.
Existing targets from pyOCD or an installed CMSIS Pack are never overwritten.
"""

from __future__ import annotations

import threading
from typing import Any

_LOCK = threading.Lock()
_registered = False

# Normalised part number -> flash size in bytes.  Only real ST part numbers
# are registered, because the flash size is part of the name (E = 512 KiB,
# G = 1 MiB); a generic "stm32f407" alias would silently pick one of them.
_STM32F4_TARGETS: dict[str, int] = {
    "stm32f405rg": 0x100000,
    "stm32f405vg": 0x100000,
    "stm32f405zg": 0x100000,
    "stm32f407ve": 0x80000,
    "stm32f407vg": 0x100000,
    "stm32f407ze": 0x80000,
    "stm32f407zg": 0x100000,
    "stm32f415rg": 0x100000,
    "stm32f415vg": 0x100000,
    "stm32f415zg": 0x100000,
    "stm32f417ve": 0x80000,
    "stm32f417vg": 0x100000,
    "stm32f417ze": 0x80000,
    "stm32f417zg": 0x100000,
}

# STM32F4 DBGMCU registers.
_DBGMCU_CR = 0xE0042004
_DBGMCU_APB1_FZ = 0xE0042008
_DBGMCU_APB2_FZ = 0xE004200C
# DBG_SLEEP | DBG_STOP | DBG_STANDBY
_DBGMCU_CR_VALUE = 0x7
# Freeze TIM2..TIM14, RTC, WWDG and IWDG while the core is halted.
_DBGMCU_APB1_FZ_VALUE = 0x1DFF
# Freeze TIM1, TIM8, TIM9, TIM10 and TIM11 while the core is halted.
_DBGMCU_APB2_FZ_VALUE = 0x70003

_SVD_NAME = "STM32F41x.svd"
_CHIP_ERASE_WEIGHT = 15.0


def _make_memory_map(flash_size: int, flash_algo: Any, FlashRegion: Any, RamRegion: Any, MemoryMap: Any) -> Any:
    # STM32F4 sector layout: 4 x 16 KiB, 1 x 64 KiB, then 128 KiB sectors.
    # The same layout is used by 512 KiB (xxE) and 1 MiB (xxG) parts.
    return MemoryMap(
        FlashRegion(
            start=0x08000000,
            length=0x10000,
            sector_size=0x4000,
            page_size=0x1000,
            is_boot_memory=True,
            erase_all_weight=_CHIP_ERASE_WEIGHT,
            algo=flash_algo,
        ),
        FlashRegion(
            start=0x08010000,
            length=0x10000,
            sector_size=0x10000,
            page_size=0x1000,
            erase_all_weight=_CHIP_ERASE_WEIGHT,
            algo=flash_algo,
        ),
        FlashRegion(
            start=0x08020000,
            length=flash_size - 0x20000,
            sector_size=0x20000,
            page_size=0x1000,
            erase_all_weight=_CHIP_ERASE_WEIGHT,
            algo=flash_algo,
        ),
        # 128 KiB main SRAM (112 KiB SRAM1 + 16 KiB SRAM2, contiguous).
        RamRegion(start=0x20000000, length=0x20000),
        # 64 KiB CCM data RAM.
        RamRegion(start=0x10000000, length=0x10000),
    )


def _make_target_class(
    part_number: str,
    flash_size: int,
    flash_algo: Any,
    CoreSightTarget: Any,
    FlashRegion: Any,
    RamRegion: Any,
    MemoryMap: Any,
    SVDFile: Any,
) -> type:
    memory_map = _make_memory_map(flash_size, flash_algo, FlashRegion, RamRegion, MemoryMap)

    class _Target(CoreSightTarget):
        VENDOR = "STMicroelectronics"
        PART_NUMBER = part_number
        MEMORY_MAP = memory_map

        def __init__(self, session: Any) -> None:
            super().__init__(session, self.MEMORY_MAP)
            self._svd_location = SVDFile.from_builtin(_SVD_NAME)

        def post_connect_hook(self) -> None:
            # Keep the debug connection alive in low-power modes and freeze
            # the watchdogs so a halted core does not reset the board.
            try:
                self.write32(_DBGMCU_CR, _DBGMCU_CR_VALUE)
                self.write32(_DBGMCU_APB1_FZ, _DBGMCU_APB1_FZ_VALUE)
                self.write32(_DBGMCU_APB2_FZ, _DBGMCU_APB2_FZ_VALUE)
            except Exception:
                # The debug freeze is a convenience; never fail a connection
                # because a register write was rejected.
                pass

    _Target.__name__ = part_number
    _Target.__qualname__ = part_number
    return _Target


def register_extra_targets() -> bool:
    """Register the bundled STM32F4 targets with pyOCD.

    Returns True when pyOCD is importable and the targets are registered (or
    were already registered), False when pyOCD is not available.
    """
    global _registered
    if _registered:
        return True
    with _LOCK:
        if _registered:
            return True
        try:
            from pyocd.coresight.coresight_target import CoreSightTarget
            from pyocd.core.memory_map import FlashRegion, MemoryMap, RamRegion
            from pyocd.debug.svd.loader import SVDFile
            from pyocd.target import TARGET
            from pyocd.target.builtin import target_STM32F429xx
        except Exception:
            return False

        flash_algo = getattr(target_STM32F429xx, "FLASH_ALGO", None)
        if not flash_algo:
            return False

        for name, flash_size in _STM32F4_TARGETS.items():
            if name in TARGET:
                continue
            try:
                TARGET[name] = _make_target_class(
                    name.upper(),
                    flash_size,
                    flash_algo,
                    CoreSightTarget,
                    FlashRegion,
                    RamRegion,
                    MemoryMap,
                    SVDFile,
                )
            except Exception:
                # A single broken definition must not hide the other targets.
                continue
        _registered = True
        return True
