"""Parser package exposing ParserRegistry and registered vendor parsers."""

from .base import BaseLCMSParser, ParserRegistry
from .agilent import AgilentChemStationParser  # noqa: F401 - registers Agilent parser

__all__ = ["BaseLCMSParser", "ParserRegistry", "AgilentChemStationParser"]
