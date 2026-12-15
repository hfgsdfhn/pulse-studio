"""Firmware upload storage and symbol parsing."""

from __future__ import annotations

import hashlib
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .elf_symbols import ElfParseError, FirmwareSymbols, parse_elf


def _safe_name(name: str) -> str:
    base = os.path.basename(name or "firmware.elf")
    base = re.sub(r"[^A-Za-z0-9._\-\u4e00-\u9fff]+", "_", base).strip("._")
    return base[:120] or "firmware.elf"


def _detect_format(path: Path, head: bytes) -> str:
    if head.startswith(b"\x7fELF"):
        return "elf"
    if path.suffix.lower() in {".hex", ".ihex"} or head.lstrip().startswith(b":"):
        return "hex"
    if path.suffix.lower() in {".bin", ".img"}:
        return "bin"
    return "unknown"


@dataclass
class FirmwareFile:
    token: str
    filename: str
    path: str
    size: int
    sha256: str
    format: str
    uploaded_at: float = field(default_factory=time.time)
    symbols: FirmwareSymbols | None = None
    parse_error: str = ""
    parse_ms: int = 0

    @property
    def is_elf(self) -> bool:
        return self.format == "elf"

    @property
    def watch_count(self) -> int:
        return self.symbols.watch_count if self.symbols else 0

    @property
    def variable_count(self) -> int:
        return self.symbols.variable_count if self.symbols else 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "token": self.token,
            "name": self.filename,
            "size": self.size,
            "sha256": self.sha256[:16],
            "format": self.format,
            "uploadedAt": self.uploaded_at,
            "isElf": self.is_elf,
            "watchCount": self.watch_count,
            "variableCount": self.variable_count,
            "parseMs": self.parse_ms,
            "parseError": self.parse_error,
            "machine": self.symbols.machine if self.symbols else "",
            "entry": f"0x{self.symbols.entry:08X}" if self.symbols else "",
            "truncated": self.symbols.truncated if self.symbols else False,
        }


class FirmwareStore:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.upload_dir = self.data_dir / "firmware"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self._files: dict[str, FirmwareFile] = {}
        self._order: list[str] = []

    def _parse_in_place(self, item: FirmwareFile) -> None:
        if not item.is_elf:
            item.parse_error = "该格式不含调试符号。请同时导入同版本的 ELF / AXF 以监视变量。"
            return
        started = time.perf_counter()
        try:
            item.symbols = parse_elf(item.path)
            item.parse_error = ""
        except ElfParseError as exc:
            item.symbols = None
            item.parse_error = str(exc)
        except Exception as exc:
            item.symbols = None
            item.parse_error = f"解析固件失败：{exc}"
        item.parse_ms = int((time.perf_counter() - started) * 1000)

    def save(self, filename: str, content: bytes) -> FirmwareFile:
        if not content:
            raise ValueError("固件文件为空")
        safe = _safe_name(filename)
        token = uuid.uuid4().hex[:16]
        suffix = Path(safe).suffix.lower() or ".bin"
        path = self.upload_dir / f"{token}_{safe}"
        path.write_bytes(content)
        head = content[:512]
        item = FirmwareFile(
            token=token,
            filename=safe,
            path=str(path),
            size=len(content),
            sha256=hashlib.sha256(content).hexdigest(),
            format=_detect_format(path, head),
        )
        self._parse_in_place(item)
        self._files[token] = item
        self._order.append(token)
        self._prune()
        return item

    def get(self, token: str) -> FirmwareFile:
        item = self._files.get(token)
        if item is None:
            raise KeyError("固件已失效，请重新导入")
        return item

    def parse_again(self, token: str) -> FirmwareFile:
        item = self.get(token)
        self._parse_in_place(item)
        return item

    def _prune(self) -> None:
        while len(self._order) > 24:
            old_token = self._order.pop(0)
            old = self._files.pop(old_token, None)
            if old is not None:
                try:
                    Path(old.path).unlink(missing_ok=True)
                except Exception:
                    pass

    def list_recent(self) -> list[dict[str, Any]]:
        return [self._files[token].to_dict() for token in reversed(self._order[-8:]) if token in self._files]
