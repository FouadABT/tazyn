"""TAZYN controller wire protocol v1: codec + transports (stdlib only).

Spec: docs/architecture/EVENT_CONTRACTS.md. The C++ implementation lives in
edge/qnx-controller/src/wire.cpp; both are checked against the same golden
session (packages/event-schemas/wire/v1/golden_session.txt).
"""

from .client import ControllerClient, Response
from .codec import (
    PROTOCOL_VERSION,
    TERMINAL_VERBS,
    WireError,
    WireLine,
    format_line,
    parse_line,
)
from .transport import SubprocessTransport, TcpTransport, Transport

__all__ = [
    "PROTOCOL_VERSION",
    "TERMINAL_VERBS",
    "ControllerClient",
    "Response",
    "SubprocessTransport",
    "TcpTransport",
    "Transport",
    "WireError",
    "WireLine",
    "format_line",
    "parse_line",
]
