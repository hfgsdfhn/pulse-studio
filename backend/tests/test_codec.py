from __future__ import annotations

import math

import pytest

from pulse.codec import (
    CodecError,
    Member,
    TypeSpec,
    decode_value,
    encode_value,
    flatten_watches,
)


def test_float_roundtrip() -> None:
    spec = TypeSpec("float", 4, label="float")
    payload = encode_value(spec, "12.5")
    assert decode_value(spec, payload) == 12.5
    assert payload == pytest.approx(b"\x00\x00HA")


def test_signed_and_unsigned_ranges() -> None:
    signed = TypeSpec("int", 2, signed=True, label="int16_t")
    unsigned = TypeSpec("int", 2, signed=False, label="uint16_t")
    assert decode_value(signed, encode_value(signed, -1234)) == -1234
    assert decode_value(unsigned, encode_value(unsigned, 0xFFFF)) == 65535
    with pytest.raises(CodecError):
        encode_value(unsigned, -1)
    with pytest.raises(CodecError):
        encode_value(signed, 32768)


def test_bool_and_enum() -> None:
    boolean = TypeSpec("bool", 1, label="bool")
    assert decode_value(boolean, encode_value(boolean, "true")) is True
    mode = TypeSpec(
        "enum",
        4,
        signed=False,
        label="enum mode",
        enum_values={"IDLE": 0, "TRACK": 1},
    )
    assert decode_value(mode, encode_value(mode, "TRACK")) == 1
    assert decode_value(mode, encode_value(mode, 0)) == 0


def test_struct_and_array_flatten() -> None:
    imu = TypeSpec(
        "struct",
        12,
        label="imu_t",
        members=(
            Member("roll", 0, TypeSpec("float", 4, label="float")),
            Member("pitch", 4, TypeSpec("float", 4, label="float")),
            Member("yaw", 8, TypeSpec("float", 4, label="float")),
        ),
    )
    buffer = TypeSpec(
        "array",
        8,
        label="uint16_t[4]",
        count=4,
        element=TypeSpec("int", 2, signed=False, label="uint16_t"),
    )
    watches = flatten_watches("imu", 0x2000_0000, imu)
    assert [watch.name for watch in watches] == [
        "imu.roll",
        "imu.pitch",
        "imu.yaw",
    ]
    assert watches[1].address == 0x2000_0004
    array_watches = flatten_watches("adc", 0x2000_0100, buffer)
    assert [watch.name for watch in array_watches] == [
        "adc[0]",
        "adc[1]",
        "adc[2]",
        "adc[3]",
    ]
    assert array_watches[3].address == 0x2000_0106


def test_array_cap_marks_truncation() -> None:
    buffer = TypeSpec(
        "array",
        4096,
        label="uint8_t[4096]",
        count=4096,
        element=TypeSpec("int", 1, signed=False, label="uint8_t"),
    )
    watches = flatten_watches("buffer", 0x2000_0000, buffer, max_array_items=8)
    assert len(watches) == 8
    assert all(watch.truncated for watch in watches)
