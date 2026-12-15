from __future__ import annotations

import struct
from pathlib import Path
from types import SimpleNamespace

from pulse.elf_symbols import ElfSymbolReader, parse_elf
from pulse.codec import decode_value

EXAMPLES = Path(__file__).resolve().parents[2] / "examples"
ELF = EXAMPLES / "demo_firmware.elf"


def test_example_firmware_has_global_variables() -> None:
    parsed = parse_elf(ELF)
    names = {variable.name for variable in parsed.variables}
    assert {"imu", "motor", "control_mode", "temperature_c", "loop_count"} <= names
    assert parsed.little_endian is True
    assert parsed.machine == "EM_ARM"
    assert parsed.entry == 0x08000001
    assert parsed.variable_count == 8
    assert parsed.watch_count >= 20


def test_struct_members_and_enum_are_resolved() -> None:
    parsed = parse_elf(ELF)
    by_name = {watch.name: watch for watch in parsed.watches}
    assert by_name["motor.speed_rpm"].address == 0x2000_0010
    assert by_name["motor.speed_rpm"].spec.size == 4
    assert by_name["motor.adc_raw[7]"].address >= by_name["motor.adc_raw[0]"].address
    mode = by_name["control_mode"]
    assert mode.spec.kind == "enum"
    assert mode.spec.enum_values is not None
    assert mode.spec.enum_values["MODE_TRACK"] == 1
    assert by_name["enabled"].spec.kind == "int"
    assert by_name["enabled"].spec.size == 1


def test_debug_values_can_be_decoded() -> None:
    # Mirrors the struct initializer in examples/demo_firmware.c.  This proves
    # the parsed addresses/types line up with the bytes a probe would return.
    parsed = parse_elf(ELF)
    by_name = {watch.name: watch for watch in parsed.watches}
    imu_roll = by_name["imu.roll_deg"]
    assert decode_value(imu_roll.spec, struct.pack("<f", 1.25)) == 1.25
    motor_target = by_name["motor.target_rpm"]
    assert decode_value(motor_target.spec, struct.pack("<f", 1450.0)) == 1450.0


def _fake_reader(get_addr=None):
    dwarf = SimpleNamespace(get_addr=get_addr) if get_addr else None
    return SimpleNamespace(_dwarf=dwarf)


def _expr(*parts: bytes | int) -> bytes:
    out = b""
    for part in parts:
        out += bytes([part]) if isinstance(part, int) else part
    return out


CU = SimpleNamespace(header={"address_size": 4})


def test_location_expression_addr_plus_uconst_is_evaluated() -> None:
    # Keil/armclang emits  DW_OP_addr <base> DW_OP_plus_uconst <offset>.
    # Returning only <base> made several globals share the same address.
    reader = ElfSymbolReader.__new__(ElfSymbolReader)
    base = 0x20000118
    expr = _expr(0x03, base.to_bytes(4, "little"), 0x23, 0x18)  # + 24
    assert reader._address_from_expression(expr, CU) == 0x20000130
    expr = _expr(0x03, base.to_bytes(4, "little"), 0x23, 0xAC, 0x02)  # + 300
    assert reader._address_from_expression(expr, CU) == base + 300


def test_location_expression_handles_plain_addr() -> None:
    reader = ElfSymbolReader.__new__(ElfSymbolReader)
    expr = _expr(0x03, (0x2000000C).to_bytes(4, "little"))
    assert reader._address_from_expression(expr, CU) == 0x2000000C


def test_location_expression_rejects_non_static_locations() -> None:
    reader = ElfSymbolReader.__new__(ElfSymbolReader)
    base = (0x20000118).to_bytes(4, "little")
    # DW_OP_addr ... DW_OP_deref_size 1 ... DW_OP_stack_value: the value is
    # computed, not an address, so it must not be used as a watch address.
    deref = _expr(0x03, base, 0x94, 0x01, 0x31, 0x1E, 0x30, 0x22, 0x9F)
    assert reader._address_from_expression(deref, CU) is None
    stack_value = _expr(0x03, base, 0x9F)
    assert reader._address_from_expression(stack_value, CU) is None
    register = _expr(0x50)  # DW_OP_reg0
    assert reader._address_from_expression(register, CU) is None
