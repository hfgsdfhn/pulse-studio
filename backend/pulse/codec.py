"""Type descriptions and value codecs shared by ELF parsing, sampling and writes.

The decoder deliberately has no dependency on pyOCD or the frontend.  A
``TypeSpec`` is a small, JSON-friendly description of a C type as it appears in
DWARF; a watch is one addressable scalar leaf inside a variable.
"""

from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field, replace
from typing import Any, Iterable


class CodecError(ValueError):
    """Raised when a value cannot be encoded for target memory."""


@dataclass(slots=True)
class TypeSpec:
    kind: str
    size: int
    signed: bool = False
    label: str = ""
    name: str | None = None
    count: int | None = None
    element: "TypeSpec | None" = None
    members: tuple["Member", ...] = ()
    enum_values: dict[str, int] | None = None
    reason: str | None = None
    is_const: bool = False

    @property
    def plottable(self) -> bool:
        return self.kind in {"int", "float", "bool", "enum"}

    @property
    def editable(self) -> bool:
        return self.kind in {"int", "float", "bool", "enum", "pointer"}

    def to_dict(self, _depth: int = 0) -> dict[str, Any]:
        """Return a bounded description for API consumers."""
        out: dict[str, Any] = {
            "kind": self.kind,
            "size": self.size,
            "label": self.label,
            "signed": self.signed,
        }
        if self.kind == "pointer" and self.element and _depth < 2:
            out["target"] = self.element.to_dict(_depth + 1)
        if self.kind == "array" and self.element and _depth < 2:
            out["count"] = self.count
            out["element"] = self.element.to_dict(_depth + 1)
        if self.kind in {"struct", "union"} and _depth < 2:
            out["members"] = [
                {
                    "name": m.name,
                    "offset": m.offset,
                    "type": m.type.to_dict(_depth + 1),
                }
                for m in self.members[:32]
            ]
        if self.enum_values:
            out["enumValues"] = dict(list(self.enum_values.items())[:64])
        if self.is_const:
            out["isConst"] = True
        if self.reason:
            out["reason"] = self.reason
        return out


@dataclass(slots=True)
class Member:
    name: str
    offset: int
    type: TypeSpec


@dataclass(slots=True)
class Watch:
    id: str
    name: str
    root: str
    path: tuple[str, ...]
    address: int
    spec: TypeSpec
    source: str = ""
    unit: str = ""
    truncated: bool = False

    @property
    def size(self) -> int:
        return self.spec.size

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "root": self.root,
            "path": list(self.path),
            "address": self.address,
            "addressHex": f"0x{self.address:08X}",
            "type": self.spec.label,
            "kind": self.spec.kind,
            "size": self.spec.size,
            "writable": self.spec.editable and not self.spec.is_const,
            "plottable": self.spec.plottable,
            "signed": self.spec.signed,
            "unit": self.unit,
            "enumValues": self.spec.enum_values or None,
            "source": self.source,
            "typeDetail": self.spec.to_dict(),
        }


def _bits(size: int) -> int:
    return max(8, size * 8)


def decode_value(spec: TypeSpec, data: bytes | bytearray, little_endian: bool = True) -> Any:
    """Decode one scalar value from a target-memory byte string."""
    if len(data) < spec.size:
        raise CodecError(f"需要 {spec.size} 字节，实际只有 {len(data)} 字节")
    order = "little" if little_endian else "big"
    raw = bytes(data[: spec.size])
    if spec.kind == "float":
        if spec.size == 4:
            value = struct.unpack(("<f" if little_endian else ">f"), raw)[0]
        elif spec.size == 8:
            value = struct.unpack(("<d" if little_endian else ">d"), raw)[0]
        else:
            raise CodecError(f"不支持的浮点长度：{spec.size}")
        if not math.isfinite(value):
            return str(value)
        return round(value, 7)
    if spec.kind == "bool":
        return bool(int.from_bytes(raw, order))
    if spec.kind in {"int", "enum", "pointer"}:
        value = int.from_bytes(raw, order, signed=spec.signed and spec.kind == "int")
        if spec.kind == "pointer":
            return value
        # JavaScript clients lose precision beyond 2**53.  Keep such values as
        # strings instead of silently rounding them.
        if abs(value) > 9_007_199_254_740_991:
            return str(value)
        return value
    if spec.kind in {"struct", "array"}:
        raise CodecError("复合类型必须通过成员变量读取")
    raise CodecError(f"暂不支持读取类型 {spec.kind}")


def _parse_int_text(text: str) -> int:
    value = text.strip().replace("_", "")
    if not value:
        raise CodecError("请输入数值")
    if value in {"true", "True", "TRUE"}:
        return 1
    if value in {"false", "False", "FALSE"}:
        return 0
    if (value.startswith("'") and value.endswith("'")) or (
        value.startswith('"') and value.endswith('"')
    ):
        inner = value[1:-1]
        if len(inner) != 1:
            raise CodecError("字符字面量只能包含一个字符")
        return ord(inner)
    try:
        return int(value, 0)
    except ValueError:
        try:
            return int(value, 10)
        except ValueError as exc:
            raise CodecError("数值格式无效，可输入 12、0x0C、0b1100 或 true/false") from exc


def encode_value(spec: TypeSpec, value: Any, little_endian: bool = True) -> bytes:
    """Encode a frontend value into little/big-endian target bytes."""
    order = "little" if little_endian else "big"
    if spec.kind == "float":
        try:
            number = float(str(value).strip())
        except (TypeError, ValueError) as exc:
            raise CodecError("请输入有效的浮点数") from exc
        if spec.size == 4:
            if not math.isfinite(number) or abs(number) > 3.4028235e38:
                raise CodecError("数值超出 float 范围")
            return struct.pack("<f" if little_endian else ">f", number)
        if spec.size == 8:
            return struct.pack("<d" if little_endian else ">d", number)
        raise CodecError(f"不支持的浮点长度：{spec.size}")
    if spec.kind == "bool":
        if isinstance(value, str):
            number = _parse_int_text(value)
        else:
            number = int(value)
        if number not in (0, 1):
            raise CodecError("bool 只能写入 0 / 1 / true / false")
        return bytes([number]) + bytes(max(0, spec.size - 1))
    if spec.kind == "enum":
        if isinstance(value, str) and spec.enum_values:
            needle = value.strip()
            for name, enum_value in spec.enum_values.items():
                if name == needle:
                    return _pack_int(enum_value, spec.size, False, little_endian)
            # Allow "NAME (1)" / "1" style input.
            value = needle
        number = _parse_int_text(str(value)) if isinstance(value, str) else int(value)
        return _pack_int(number, spec.size, False, little_endian)
    if spec.kind in {"int", "pointer"}:
        number = _parse_int_text(value) if isinstance(value, str) else int(value)
        return _pack_int(number, spec.size, spec.signed and spec.kind == "int", little_endian)
    raise CodecError(f"类型 {spec.label} 不支持直接写入，请选择其成员变量")


def _pack_int(value: int, size: int, signed: bool, little_endian: bool) -> bytes:
    bits = _bits(size)
    if signed:
        low, high = -(1 << (bits - 1)), (1 << (bits - 1)) - 1
    else:
        low, high = 0, (1 << bits) - 1
    if value < low or value > high:
        raise CodecError(f"数值 {value} 超出范围 [{low}, {high}]")
    return int(value).to_bytes(size, "little" if little_endian else "big", signed=signed)


def _leaf(spec: TypeSpec) -> TypeSpec:
    while spec.kind in {"array"} and spec.element is not None:
        spec = spec.element
    return spec


def flatten_watches(
    root_name: str,
    address: int,
    spec: TypeSpec,
    *,
    source: str = "",
    max_array_items: int = 32,
    max_total: int = 8000,
    id_factory: Any = None,
) -> list[Watch]:
    """Flatten a variable into scalar leaves suitable for streaming.

    Arrays are capped so a 4 KiB ADC buffer cannot freeze the UI; structs are
    expanded recursively.  Every leaf gets a stable id based on its root name,
    path, address and byte size.
    """
    watches: list[Watch] = []
    truncated = False

    def walk(parts: tuple[str, ...], addr: int, current: TypeSpec, depth: int = 0) -> None:
        nonlocal truncated
        if len(watches) >= max_total:
            truncated = True
            return
        if current.kind in {"int", "float", "bool", "enum", "pointer"}:
            if not current.editable:
                truncated = True
                return
            display = root_name + "".join(
                f"[{p}]" if p.isdigit() else f".{p}" for p in parts
            )
            if id_factory:
                wid = id_factory(root_name, parts, addr, current.size)
            else:
                wid = f"{root_name}:{'.'.join(parts)}:{addr:x}:{current.size}"
            watches.append(
                Watch(
                    id=wid,
                    name=display,
                    root=root_name,
                    path=parts,
                    address=addr,
                    spec=current,
                    source=source,
                )
            )
            return
        if depth > 12:
            truncated = True
            return
        if current.kind == "array" and current.element is not None:
            count = current.count or 0
            take = min(count, max_array_items)
            if take < count:
                truncated = True
            for index in range(take):
                walk(parts + (str(index),), addr + index * current.element.size, current.element, depth + 1)
            return
        if current.kind in {"struct", "union"}:
            for member in current.members:
                if member.type.kind in {"array", "struct", "union"}:
                    walk(parts + (member.name,), addr + member.offset, member.type, depth + 1)
                else:
                    walk(parts + (member.name,), addr + member.offset, member.type, depth + 1)
            return
        truncated = True

    walk((), address, spec)
    if truncated:
        for watch in watches:
            watch.truncated = True
    return watches


def leaf_kind(spec: TypeSpec) -> str:
    return _leaf(spec).kind


def coerce_number(value: Any) -> float | None:
    """Best-effort conversion used by the chart backend for demo data."""
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)) and math.isfinite(float(value)):
        return float(value)
    return None
