"""Strict codec for wire protocol v1 lines (mirror of edge/qnx-controller/src/wire.cpp)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

PROTOCOL_VERSION = 1
MAX_LINE_BYTES = 512
MAX_VALUE_BYTES = 128
TERMINAL_VERBS = frozenset({"ACK", "STATE", "STATS", "ERR", "BYE", "HELLO"})

_VERB = re.compile(r"^[A-Z_]+$")
_KEY = re.compile(r"^[a-z_]+$")
_VALUE = re.compile(r"^[\x21-\x3c\x3e-\x7e]+$")  # printable ASCII except '=' and space


class WireError(ValueError):
    """Raised for lines that violate protocol v1."""


@dataclass(frozen=True)
class WireLine:
    verb: str
    fields: dict[str, str] = field(default_factory=dict)

    def int(self, key: str) -> int:
        try:
            return int(self.fields[key])
        except (KeyError, ValueError) as exc:
            raise WireError(f"{self.verb}: missing or non-integer field {key!r}") from exc

    def get(self, key: str, default: str | None = None) -> str | None:
        return self.fields.get(key, default)


def parse_line(text: str) -> WireLine:
    text = text.rstrip("\r\n")
    if len(text.encode()) > MAX_LINE_BYTES:
        raise WireError("LINE_TOO_LONG")
    if any(not (0x20 <= ord(c) < 0x7F) for c in text):
        raise WireError("NON_ASCII_OR_CONTROL")
    tokens = [t for t in text.split(" ") if t]
    if not tokens:
        raise WireError("EMPTY")
    verb, *rest = tokens
    if not _VERB.match(verb):
        raise WireError("BAD_VERB")
    fields: dict[str, str] = {}
    for tok in rest:
        key, sep, value = tok.partition("=")
        if not sep or not key or not value:
            raise WireError("BAD_FIELD")
        if not _KEY.match(key):
            raise WireError("BAD_KEY")
        if len(value) > MAX_VALUE_BYTES:
            raise WireError("VALUE_TOO_LONG")
        if not _VALUE.match(value):
            raise WireError("BAD_VALUE")
        if key in fields:
            raise WireError("DUPLICATE_KEY")
        fields[key] = value
    if "v" not in fields:
        raise WireError("MISSING_VERSION")
    if fields["v"] != str(PROTOCOL_VERSION):
        raise WireError("UNSUPPORTED_VERSION")
    return WireLine(verb, fields)


def format_line(verb: str, **fields: object) -> str:
    """Build an outbound line; validates it by round-tripping through the parser."""
    parts = [verb, f"v={PROTOCOL_VERSION}"]
    for k, v in fields.items():
        if v is None:
            continue
        parts.append(f"{k}={v}")
    line = " ".join(parts)
    parse_line(line)  # raises WireError if we built something invalid
    return line


def safe_token(text: str, limit: int = 120) -> str:
    """Make free text wire-safe (used for optimizer reason tokens)."""
    out = re.sub(r"[^A-Za-z0-9._:-]", "_", text)
    return out[:limit] or "-"
