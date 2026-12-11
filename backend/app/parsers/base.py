"""Abstract parser interface and parser registry for future multi-vendor extensibility."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path
from typing import List, Type

from ..models import LCMSRun


class BaseLCMSParser(ABC):
    """Base interface that all vendor LCMS parsers implement (Agilent .D, mzML, etc.)."""

    vendor_name: str = "Unknown"

    @classmethod
    @abstractmethod
    def can_parse(cls, path: Path) -> bool:
        """Return True if this parser can handle the given file or directory."""

    @classmethod
    @abstractmethod
    def parse_run(cls, path: Path, run_id: str) -> LCMSRun:
        """Parse a single injection into the unified LCMSRun structure."""


class ParserRegistry:
    """Registry allowing new formats (e.g., mzML, Thermo, Waters) to be added cleanly."""

    _parsers: List[Type[BaseLCMSParser]] = []

    @classmethod
    def register(cls, parser_cls: Type[BaseLCMSParser]) -> Type[BaseLCMSParser]:
        if parser_cls not in cls._parsers:
            cls._parsers.append(parser_cls)
        return parser_cls

    @classmethod
    def find_parser(cls, path: Path) -> Type[BaseLCMSParser]:
        for parser_cls in cls._parsers:
            if parser_cls.can_parse(path):
                return parser_cls
        raise ValueError(f"Unsupported LCMS data format: {path}")

    @classmethod
    def discover_runs(cls, root: Path) -> List[Path]:
        """Recursively discover all parseable LCMS run paths under root."""
        discovered: List[Path] = []
        if any(p.can_parse(root) for p in cls._parsers):
            return [root]
        for item in sorted(root.rglob("*")):
            # Skip macOS metadata folders or DA.M method subdirs
            if "__MACOSX" in item.parts or item.name.endswith(".M"):
                continue
            if any(p.can_parse(item) for p in cls._parsers):
                # Avoid nested runs inside already discovered runs
                if not any(parent in discovered for parent in item.parents):
                    discovered.append(item)
        return discovered
