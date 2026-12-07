"""Typed client over a Transport. Holds no control logic: every decision is the controller's."""

from __future__ import annotations

from dataclasses import dataclass

from .codec import WireLine, format_line, parse_line, safe_token
from .transport import Transport


@dataclass(frozen=True)
class Response:
    events: list[WireLine]
    terminal: WireLine

    @property
    def accepted(self) -> bool:
        return self.terminal.verb == "ACK" and self.terminal.get("result") == "ACCEPTED"


class ControllerClient:
    def __init__(self, transport: Transport) -> None:
        self.transport = transport
        self.hello = parse_line(transport.hello) if transport.hello else None

    @property
    def platform(self) -> str:
        return (self.hello.get("platform") if self.hello else None) or "unknown"

    @property
    def clock(self) -> str:
        return (self.hello.get("clock") if self.hello else None) or "realtime"

    def send(self, line: str) -> Response:
        raw = self.transport.exchange(line)
        parsed = [parse_line(r) for r in raw]
        return Response(events=[p for p in parsed if p.verb == "EVT"], terminal=parsed[-1])

    # --- commands -----------------------------------------------------------
    def tick(self, now_ms: int) -> Response:
        return self.send(format_line("TICK", now=now_ms))

    def query(self) -> Response:
        return self.send(format_line("QUERY"))

    def heartbeat(self) -> Response:
        return self.send(format_line("HB"))

    def stats(self) -> Response:
        return self.send(format_line("STATS"))

    def recommend(
        self,
        *,
        rec_id: str,
        seq: int,
        issued_ms: int,
        ttl_ms: int,
        ns_ms: int,
        ew_ms: int,
        confidence_permille: int,
        reason: str,
    ) -> Response:
        return self.send(
            format_line(
                "REC",
                id=rec_id,
                seq=seq,
                issued=issued_ms,
                ttl=ttl_ms,
                ns=ns_ms,
                ew=ew_ms,
                conf=confidence_permille,
                reason=safe_token(reason),
            )
        )

    def emergency(self, *, req_id: str, group: str, issued_ms: int, ttl_ms: int) -> Response:
        return self.send(format_line("EMERG", id=req_id, group=group, issued=issued_ms, ttl=ttl_ms))

    def clear_emergency(self, req_id: str) -> Response:
        return self.send(format_line("EMERG_CLEAR", id=req_id))

    def reset(self) -> Response:
        return self.send(format_line("RESET"))

    def inject_fault(self, reason: str) -> Response:
        return self.send(format_line("FAULT", reason=safe_token(reason)))

    def close(self) -> None:
        self.transport.close()
