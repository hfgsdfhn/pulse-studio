"""Read global variables and their addresses from an ARM ELF/DWARF file.

No code has to be added to the firmware.  The probe is used as a memory
access device: DWARF tells us where a variable lives, what its C type is and
how to interpret the bytes.  This is the same source of truth a debugger uses.
"""

from __future__ import annotations

import hashlib
import os
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterator

from elftools.dwarf.die import DIE
from elftools.elf.elffile import ELFFile

from .codec import Member, TypeSpec, Watch, flatten_watches


class ElfParseError(ValueError):
    pass


@dataclass(slots=True)
class ParsedVariable:
    name: str
    address: int
    spec: TypeSpec
    source: str = ""
    linkage_name: str = ""


@dataclass(slots=True)
class FirmwareSymbols:
    path: str
    variables: list[ParsedVariable]
    watches: list[Watch]
    little_endian: bool
    machine: str
    entry: int
    has_debug_info: bool
    truncated: bool = False
    parse_ms: int = 0
    built_at: float = field(default_factory=time.time)

    @property
    def variable_count(self) -> int:
        return len(self.variables)

    @property
    def watch_count(self) -> int:
        return len(self.watches)


_DW_ATE = {
    0x01: "address",
    0x02: "bool",
    0x03: "complex_float",
    0x04: "float",
    0x05: "signed",
    0x06: "signed_char",
    0x07: "unsigned",
    0x08: "unsigned_char",
    0x09: "imaginary_float",
    0x0A: "packed_decimal",
    0x0B: "numeric_string",
    0x0C: "edited",
    0x0D: "signed_fixed",
    0x0E: "unsigned_fixed",
    0x0F: "decimal_float",
    0x10: "UTF",
    0x11: "UCS",
    0x12: "ASCII",
}

_DW_OP_ADDR = 0x03
_DW_OP_PLUS_UCONST = 0x23
_DW_OP_ADDRX = 0xA1
_DW_OP_GNU_ADDR_INDEX = 0xFB


def _attr(die: DIE, name: str) -> Any:
    return die.attributes.get(name)


def _attr_int(die: DIE, name: str, default: int | None = None) -> int | None:
    attribute = _attr(die, name)
    if attribute is None:
        return default
    try:
        return int(attribute.value)
    except (TypeError, ValueError):
        return default


def _attr_str(die: DIE, name: str) -> str:
    attribute = _attr(die, name)
    if attribute is None:
        return ""
    value = attribute.value
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return str(value)


def _uleb(data: bytes, offset: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while offset < len(data):
        byte = data[offset]
        offset += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            break
        shift += 7
    return result, offset


def _sleb(data: bytes, offset: int) -> tuple[int, int]:
    result = 0
    shift = 0
    byte = 0
    while offset < len(data):
        byte = data[offset]
        offset += 1
        result |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            break
    if byte & 0x40:
        result -= 1 << shift
    return result, offset


def _source_name(cu: Any) -> str:
    top = cu.get_top_DIE()
    name = _attr_str(top, "DW_AT_name")
    return os.path.basename(name) if name else ""


class ElfSymbolReader:
    def __init__(self, path: str | Path) -> None:
        self.path = str(path)
        self._stream = open(self.path, "rb")
        self._elf = ELFFile(self._stream)
        self.little_endian = bool(self._elf.little_endian)
        self.machine = str(self._elf["e_machine"])
        self.entry = int(self._elf["e_entry"])
        self._dwarf = self._elf.get_dwarf_info()
        self._type_cache: dict[int, TypeSpec] = {}
        self._resolving: set[int] = set()
        self._symbols: dict[str, tuple[int, int]] = {}
        self._load_symbols()
        self.variables: list[ParsedVariable] = []
        self._seen: set[tuple[str, int]] = set()

    def close(self) -> None:
        try:
            self._stream.close()
        except Exception:
            pass

    def __enter__(self) -> "ElfSymbolReader":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    # ------------------------------------------------------------------ symbols
    def _load_symbols(self) -> None:
        symtab = self._elf.get_section_by_name(".symtab")
        if symtab is None:
            return
        for symbol in symtab.iter_symbols():
            name = symbol.name
            if not name:
                continue
            info = symbol["st_info"]
            if info["type"] not in ("STT_OBJECT", "STT_NOTYPE"):
                continue
            shndx = symbol["st_shndx"]
            if shndx == "SHN_UNDEF" or shndx == "SHN_ABS":
                continue
            try:
                address = int(symbol["st_value"])
                size = int(symbol["st_size"])
            except (TypeError, ValueError):
                continue
            if address:
                self._symbols[name] = (address, size)

    # ------------------------------------------------------------------- types
    def _type_die(self, die: DIE) -> DIE | None:
        if "DW_AT_type" not in die.attributes:
            return None
        try:
            return die.get_DIE_from_attribute("DW_AT_type")
        except Exception:
            return None

    def _size_of(self, die: DIE) -> int:
        value = _attr_int(die, "DW_AT_byte_size")
        if value is not None:
            return max(0, value)
        # Some CUs omit byte_size on pointers; fall back to CU address size.
        cu = getattr(die, "cu", None)
        if cu is not None:
            return int(cu.header.get("address_size", 4))
        return 4

    def _unsupported(self, label: str, reason: str, size: int = 0) -> TypeSpec:
        return TypeSpec(kind="unsupported", size=size, label=label, reason=reason)

    def resolve_type(self, die: DIE) -> TypeSpec:
        offset = int(getattr(die, "offset", id(die)))
        cached = self._type_cache.get(offset)
        if cached is not None:
            return cached
        if offset in self._resolving:
            return self._unsupported("recursive", "递归类型")
        self._resolving.add(offset)
        try:
            spec = self._resolve_type_inner(die)
            self._type_cache[offset] = spec
            return spec
        finally:
            self._resolving.discard(offset)

    def _resolve_type_inner(self, die: DIE) -> TypeSpec:
        tag = die.tag
        name = _attr_str(die, "DW_AT_name")
        size = self._size_of(die)

        if tag == "DW_TAG_base_type":
            encoding = _attr_int(die, "DW_AT_encoding", 0) or 0
            kind_name = _DW_ATE.get(encoding, "unknown")
            if kind_name in {"float", "decimal_float", "complex_float"}:
                if size in (4, 8, 16):
                    return TypeSpec("float", size, label=name or f"float{size * 8}")
                return self._unsupported(name or "float", "未知浮点宽度", size)
            signed = kind_name in {"signed", "signed_char", "signed_fixed"}
            if kind_name == "bool":
                return TypeSpec("bool", max(1, size), label=name or "bool")
            if kind_name == "address":
                return TypeSpec("pointer", max(1, size), label=name or "void *")
            if kind_name in {"unsigned", "unsigned_char", "unsigned_fixed", "signed", "signed_char", "signed_fixed"}:
                bits = max(8, size * 8)
                label = name
                if not label or label in {"char", "signed char", "unsigned char"}:
                    label = ("int" if signed else "uint") + f"{bits}_t"
                return TypeSpec("int", max(1, size), signed=signed, label=label)
            if kind_name == "UTF":
                return TypeSpec("int", max(1, size), signed=False, label=name or "char32_t")
            return self._unsupported(name or kind_name, f"未支持的基础类型 {kind_name}", size)

        if tag in {"DW_TAG_pointer_type", "DW_TAG_reference_type", "DW_TAG_rvalue_reference_type"}:
            # Do not expand pointer targets: this keeps recursive structures
            # finite and a pointer's value is just an address anyway.
            target_die = self._type_die(die)
            target_label = ""
            if target_die is not None:
                target_label = _attr_str(target_die, "DW_AT_name")
            label = (target_label + " *") if target_label else "void *"
            return TypeSpec("pointer", max(1, size), label=label, element=None)

        if tag == "DW_TAG_typedef":
            inner_die = self._type_die(die)
            if inner_die is None:
                return self._unsupported(name or "typedef", "typedef 缺少目标类型", size)
            inner = self.resolve_type(inner_die)
            alias = name or inner.label
            return TypeSpec(
                inner.kind,
                inner.size or size,
                signed=inner.signed,
                label=alias,
                name=alias,
                count=inner.count,
                element=inner.element,
                members=inner.members,
                enum_values=inner.enum_values,
                reason=inner.reason,
                is_const=inner.is_const,
            )

        if tag in {"DW_TAG_const_type", "DW_TAG_volatile_type", "DW_TAG_restrict_type", "DW_TAG_atomic_type"}:
            inner_die = self._type_die(die)
            if inner_die is None:
                return self._unsupported(name or tag, "限定类型缺少目标类型", size)
            inner = self.resolve_type(inner_die)
            if tag == "DW_TAG_const_type":
                inner = TypeSpec(
                    inner.kind,
                    inner.size,
                    signed=inner.signed,
                    label=inner.label,
                    name=inner.name,
                    count=inner.count,
                    element=inner.element,
                    members=inner.members,
                    enum_values=inner.enum_values,
                    reason=inner.reason,
                    is_const=True,
                )
            return inner

        if tag == "DW_TAG_array_type":
            element_die = self._type_die(die)
            if element_die is None:
                return self._unsupported(name or "array", "数组缺少元素类型", size)
            element = self.resolve_type(element_die)
            count = 0
            for child in die.iter_children():
                if child.tag == "DW_TAG_subrange_type":
                    upper = _attr_int(child, "DW_AT_upper_bound")
                    count_attr = _attr_int(child, "DW_AT_count")
                    if count_attr is not None:
                        count = max(0, count_attr)
                    elif upper is not None:
                        count = max(0, upper + 1)
                    else:
                        count = 0
                    break
            if count == 0:
                return self._unsupported(name or "array", "无法确定数组长度（可能为柔性数组）", size)
            total = element.size * count if element.size else size
            return TypeSpec(
                "array",
                total,
                label=f"{element.label}[{count}]",
                name=name or None,
                count=count,
                element=element,
            )

        if tag in {"DW_TAG_structure_type", "DW_TAG_union_type", "DW_TAG_class_type"}:
            kind = "union" if tag == "DW_TAG_union_type" else "struct"
            members: list[Member] = []
            computed = 0
            for child in die.iter_children():
                if child.tag != "DW_TAG_member":
                    continue
                member_name = _attr_str(child, "DW_AT_name") or "<anonymous>"
                if "DW_AT_bit_size" in child.attributes or "DW_AT_bit_offset" in child.attributes:
                    continue
                member_die = self._type_die(child)
                if member_die is None:
                    continue
                member_type = self.resolve_type(member_die)
                if member_type.kind == "unsupported":
                    continue
                offset = self._member_offset(child)
                if offset is None:
                    continue
                members.append(Member(member_name, offset, member_type))
                computed = max(computed, offset + member_type.size if kind == "struct" else member_type.size)
            if not members:
                return self._unsupported(name or kind, "没有可读取的成员", size)
            total = size or computed
            label = f"{kind} {name}" if name else kind
            return TypeSpec(kind, total, label=label, name=name or None, members=tuple(members))

        if tag == "DW_TAG_enumeration_type":
            base_die = self._type_die(die)
            base = self.resolve_type(base_die) if base_die is not None else TypeSpec("int", size or 4, signed=False, label="int")
            values: dict[str, int] = {}
            for child in die.iter_children():
                if child.tag == "DW_TAG_enumerator":
                    child_name = _attr_str(child, "DW_AT_name")
                    value = _attr_int(child, "DW_AT_const_value")
                    if child_name and value is not None:
                        values[child_name] = value
            return TypeSpec(
                "enum",
                base.size or size or 4,
                signed=base.signed,
                label=f"enum {name}" if name else "enum",
                name=name or None,
                enum_values=values or None,
            )

        if tag in {"DW_TAG_unspecified_type", "DW_TAG_subroutine_type"}:
            return self._unsupported(name or tag, "不可作为数据变量读取", size)

        # Qualifier-like or vendor DIEs: transparently unwrap if possible.
        inner_die = self._type_die(die)
        if inner_die is not None:
            return self.resolve_type(inner_die)
        return self._unsupported(name or tag, f"未支持的 DWARF 类型 {tag}", size)

    def _member_offset(self, die: DIE) -> int | None:
        attribute = _attr(die, "DW_AT_data_member_location")
        if attribute is None:
            return 0
        value = attribute.value
        if isinstance(value, int):
            return value
        if isinstance(value, bytes):
            if not value:
                return 0
            if value[0] == _DW_OP_PLUS_UCONST:
                parsed, _ = _uleb(value, 1)
                return parsed
            if value[0] in (0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17):
                # DW_OP_const* followed by a literal.
                literal_sizes = {0x10: 1, 0x11: 1, 0x12: 2, 0x13: 2, 0x14: 4, 0x15: 4, 0x16: 8, 0x17: 8}
                size = literal_sizes[value[0]]
                if len(value) >= 1 + size:
                    return int.from_bytes(value[1 : 1 + size], "little")
            try:
                return int.from_bytes(value, "little")
            except ValueError:
                return None
        return None

    # --------------------------------------------------------------- locations
    def _address_from_expression(self, expr: bytes, cu: Any) -> int | None:
        """Evaluate a DWARF location expression that yields a constant address.

        Only expressions that compute a value without dereferencing memory or
        reading registers are accepted; anything else means the variable has no
        fixed address and must be skipped.

        Keil/armclang encode many globals as
        ``DW_OP_addr <section base> DW_OP_plus_uconst <offset>``.  Returning
        just the base address made several variables share one wrong address
        (e.g. every variable in .bss pointing at the section start), so the
        arithmetic after DW_OP_addr has to be evaluated.
        """
        if not expr:
            return None
        stack: list[int] = []
        offset = 0
        try:
            while offset < len(expr):
                opcode = expr[offset]
                offset += 1
                if opcode == _DW_OP_ADDR:
                    size = int(cu.header.get("address_size", 4))
                    if offset + size > len(expr):
                        return None
                    stack.append(int.from_bytes(expr[offset : offset + size], "little"))
                    offset += size
                elif opcode in {0x08, 0x0A, 0x0C, 0x0E}:
                    # DW_OP_const1u/2u/4u/8u
                    size = 1 << ((opcode - 0x08) // 2)
                    if offset + size > len(expr):
                        return None
                    stack.append(int.from_bytes(expr[offset : offset + size], "little"))
                    offset += size
                elif opcode in {0x09, 0x0B, 0x0D, 0x0F}:
                    # DW_OP_const1s/2s/4s/8s
                    size = 1 << ((opcode - 0x09) // 2)
                    if offset + size > len(expr):
                        return None
                    stack.append(
                        int.from_bytes(expr[offset : offset + size], "little", signed=True)
                    )
                    offset += size
                elif opcode == 0x10:  # DW_OP_constu
                    value, offset = _uleb(expr, offset)
                    stack.append(value)
                elif opcode == 0x11:  # DW_OP_consts
                    value, offset = _sleb(expr, offset)
                    stack.append(value)
                elif 0x30 <= opcode <= 0x4F:  # DW_OP_lit0..DW_OP_lit31
                    stack.append(opcode - 0x30)
                elif opcode in {_DW_OP_ADDRX, _DW_OP_GNU_ADDR_INDEX}:
                    index, offset = _uleb(expr, offset)
                    getter = getattr(self._dwarf, "get_addr", None)
                    if getter is None:
                        return None
                    try:
                        stack.append(int(getter(cu, index)))
                    except Exception:
                        return None
                elif opcode == _DW_OP_PLUS_UCONST:
                    if not stack:
                        return None
                    value, offset = _uleb(expr, offset)
                    stack[-1] += value
                elif opcode == 0x22:  # DW_OP_plus
                    if len(stack) < 2:
                        return None
                    right = stack.pop()
                    stack[-1] += right
                elif opcode == 0x1C:  # DW_OP_minus
                    if len(stack) < 2:
                        return None
                    right = stack.pop()
                    stack[-1] -= right
                elif opcode == 0x96:  # DW_OP_nop
                    continue
                else:
                    # register, deref, stack_value, call, ...: not a fixed address
                    return None
        except (IndexError, ValueError):
            return None
        if len(stack) != 1:
            return None
        return stack[0]

    def _location_address(self, die: DIE, cu: Any) -> int | None:
        attribute = _attr(die, "DW_AT_location")
        if attribute is None:
            return None
        form = str(getattr(attribute, "form", ""))
        value = attribute.value
        if form == "DW_FORM_exprloc":
            return self._address_from_expression(bytes(value), cu)
        if isinstance(value, bytes) and value:
            # pyelftools exposes exprloc values as bytes for older DWARF too.
            return self._address_from_expression(value, cu)
        return None

    # ------------------------------------------------------------------ scan
    def _scan_scope(self, scope: DIE, cu: Any, source: str) -> None:
        for child in scope.iter_children():
            if child.tag == "DW_TAG_variable":
                self._collect_variable(child, cu, source)
            elif child.tag in {"DW_TAG_namespace"}:
                self._scan_scope(child, cu, source)
            elif child.tag in {"DW_TAG_structure_type", "DW_TAG_class_type"}:
                # C++ static members are variables nested in the type.
                self._scan_scope(child, cu, source)

    def _collect_variable(self, die: DIE, cu: Any, source: str) -> None:
        if "DW_AT_declaration" in die.attributes and _attr_int(die, "DW_AT_declaration", 0):
            return
        name = _attr_str(die, "DW_AT_name")
        linkage_name = _attr_str(die, "DW_AT_linkage_name") or _attr_str(die, "DW_AT_MIPS_linkage_name")
        if not name and "DW_AT_specification" in die.attributes:
            try:
                spec = die.get_DIE_from_attribute("DW_AT_specification")
                name = _attr_str(spec, "DW_AT_name")
                linkage_name = linkage_name or _attr_str(spec, "DW_AT_linkage_name")
            except Exception:
                pass
        if not name:
            return
        if "DW_AT_const_value" in die.attributes:
            return
        type_die = self._type_die(die)
        if type_die is None:
            return
        spec = self.resolve_type(type_die)
        if spec.kind == "unsupported" or spec.size <= 0:
            return

        address = self._location_address(die, cu)
        if not address:
            symbol = self._symbols.get(linkage_name or name)
            if symbol:
                address = symbol[0]
        if not address:
            return
        key = (name, address)
        if key in self._seen:
            return
        self._seen.add(key)
        self.variables.append(
            ParsedVariable(
                name=name,
                address=int(address),
                spec=spec,
                source=source,
                linkage_name=linkage_name,
            )
        )

    def read(self, *, max_variables: int = 20000, max_array_items: int = 64) -> FirmwareSymbols:
        started = time.perf_counter()
        has_debug = self._dwarf is not None
        if self._dwarf is not None:
            for cu in self._dwarf.iter_CUs():
                try:
                    source = _source_name(cu)
                    self._scan_scope(cu.get_top_DIE(), cu, source)
                except Exception:
                    # A malformed CU must not prevent the rest of the firmware
                    # from being usable.
                    continue
                if len(self.variables) >= max_variables:
                    break
        if not self.variables:
            if not has_debug:
                raise ElfParseError(
                    "ELF 中没有 DWARF 调试信息。请使用带 -g 的构建（Keil: Debug 配置 / GCC: -gdwarf-4 -g3），"
                    "或改用 GDB/Keil 生成的 .axf/.elf。"
                )
            raise ElfParseError(
                "未找到可读取的全局变量。请确认编译时保留了调试信息，且变量未被完全优化掉。"
            )

        watches: list[Watch] = []
        truncated = False
        for variable in self.variables:
            if len(watches) >= 7900:
                truncated = True
                break

            def make_id(root: str, parts: tuple[str, ...], address: int, size: int) -> str:
                raw = f"{root}|{'.'.join(parts)}|{address:x}|{size}".encode()
                return "w_" + hashlib.sha1(raw).hexdigest()[:12]

            created = flatten_watches(
                variable.name,
                variable.address,
                variable.spec,
                source=variable.source,
                max_array_items=max_array_items,
                max_total=8000 - len(watches),
                id_factory=make_id,
            )
            if created and created[0].truncated:
                truncated = True
            watches.extend(created)
        if not watches:
            raise ElfParseError("固件中有变量，但没有可读取的标量成员。")
        return FirmwareSymbols(
            path=self.path,
            variables=self.variables,
            watches=watches,
            little_endian=self.little_endian,
            machine=self.machine,
            entry=self.entry,
            has_debug_info=has_debug,
            truncated=truncated,
            parse_ms=int((time.perf_counter() - started) * 1000),
        )


def parse_elf(path: str | Path, *, max_array_items: int = 64) -> FirmwareSymbols:
    """Parse an ELF file and return all watchable scalar leaves."""
    try:
        with ElfSymbolReader(path) as reader:
            return reader.read(max_array_items=max_array_items)
    except ElfParseError:
        raise
    except Exception as exc:
        raise ElfParseError(f"解析 ELF 失败：{exc}") from exc
