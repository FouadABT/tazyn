"""Bridge: city API -> one crossroad's displayed aspects -> ESP32 table-top model over USB serial.

Only relays what the crossroad's TAZYN controller decided (the aspects the city run displays). The model is a
*sampled mirror* (4 Hz by default), so the bridge also protects the model's own display sequence. Whenever the
controller's current decision cannot be mirrored faithfully it commands flashing red (``F``):

- the city run is not running, or runs faster than real time (a 1x model must not show shortened yellows);
- the crossroad is decided by SUMO programs, not a TAZYN controller; its controller is lost or in
  FAULT_ALL_RED (the controller's own fault output is flashing red);
- the reported pair is unknown or conflicting, or the payload is malformed;
- the city clock stopped advancing, or jumped ahead faster than wall time (catch-up after a lag), or the API
  is unreachable;
- the next pair would skip a yellow or an all-red on the model (not a legal successor of the last pair shown).

After any fallback the model shows all red for ``HOLD_ALL_RED_S`` and then waits in all red until the
controller's display can be followed legally (a group may turn green only from all red). If the bridge stops,
the ESP32 falls back to flashing red on its own after 1 s (firmware watchdog).
"""

from __future__ import annotations

import contextlib
import logging
import math
import time
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Protocol

from .barrier import Barrier

log = logging.getLogger(__name__)

ASPECTS = frozenset("GYR")
PERMISSIVE = frozenset("GY")
FLASH = ("F", "F")
ALL_RED = ("R", "R")
STALE_S = 2.0  # city clock unchanged for this long (wall time) -> flashing red
JUMP_SLACK_S = 1.0  # city clock may run ahead of wall time by at most this much between two polls
HOLD_ALL_RED_S = 2.0  # all red after a fallback before following again (demo config all_red_ms = 2000)
_STEP = {("G", "Y"), ("Y", "R")}


class Port(Protocol):
    def write(self, data: bytes) -> object: ...
    def read_available(self) -> bytes: ...


@dataclass(frozen=True)
class Decision:
    ns: str
    ew: str
    reason: str

    @property
    def pair(self) -> tuple[str, str]:
        return (self.ns, self.ew)


def aspects_for(snapshot: Mapping[str, Any], junction_id: str) -> Decision:
    """The controller's current pair for ``junction_id`` from a ``/api/city/state`` snapshot, or flashing red."""
    status = snapshot.get("status")
    if status != "running":
        return Decision(*FLASH, f"city run is {status}")
    speed = float(snapshot.get("speed") or 0)
    if speed != 1.0:
        return Decision(*FLASH, f"city runs at x{speed:g}: the model mirrors real-time (x1) runs only")
    frame = snapshot.get("frame") or {}
    signals = {s.get("id"): s for s in frame.get("signals") or []}
    if junction_id not in signals:
        known = ", ".join(sorted(str(k) for k in signals)) or "none"
        return Decision(*FLASH, f"crossroad {junction_id} not in this run (smart crossroads: {known})")
    sig = signals[junction_id]
    ctl = sig.get("controller")
    if sig.get("controlled_by") != "tazyn" or not ctl:
        return Decision(*FLASH, "crossroad is decided by SUMO programs, not a TAZYN controller")
    if ctl.get("lost"):
        return Decision(*FLASH, "TAZYN controller lost")
    if ctl.get("state") == "FAULT_ALL_RED":
        return Decision(*FLASH, "TAZYN controller in FAULT_ALL_RED (red flash)")
    ns, ew = ctl.get("ns"), ctl.get("ew")
    if ns not in ASPECTS or ew not in ASPECTS or (ns in PERMISSIVE and ew in PERMISSIVE):
        return Decision(*FLASH, f"invalid aspect pair ns={ns} ew={ew}")
    return Decision(ns, ew, f"decided by TAZYN controller ({ctl.get('platform', '?')}, mode {ctl.get('mode', '?')})")


def legal_successor(prev: tuple[str, str], new: tuple[str, str]) -> bool:
    """Whether the model may go from ``prev`` to ``new`` in one sample without skipping yellow or all red."""
    for g in (0, 1):
        p, n = prev[g], new[g]
        if p == n or (p, n) in _STEP:
            continue
        if p == "R" and n == "G" and prev[1 - g] == "R" and new[1 - g] == "R":
            continue  # a group turns green only out of all red
        return False
    return True


@dataclass
class FrameWatch:
    """Checks that the city clock advances like wall time: not frozen, not jumping ahead (catch-up)."""

    stale_s: float = STALE_S
    jump_slack_s: float = JUMP_SLACK_S
    _t: float | None = None
    _since: float | None = None
    _prev: tuple[float, float] | None = None  # (city t_s, wall) at the previous poll

    def problem(self, frame_t: object, now: float) -> str | None:
        if not isinstance(frame_t, int | float):
            self._t = self._since = self._prev = None
            return None
        why = None
        if self._prev is not None:
            dt_city, dt_wall = frame_t - self._prev[0], now - self._prev[1]
            if dt_city < 0:
                why = "city clock went backwards (new run?)"
            elif dt_city > dt_wall + self.jump_slack_s:
                why = f"city clock jumped {dt_city:g} s in {dt_wall:.2f} s (catching up after a lag)"
        self._prev = (frame_t, now)
        if frame_t != self._t or self._since is None:
            self._t, self._since = frame_t, now
        elif now - self._since > self.stale_s:
            why = f"city clock stopped advancing for > {self.stale_s:g} s"
        return why


@dataclass
class Bridge:
    fetch: Callable[[], Mapping[str, Any]]
    port: Port
    junction_id: str
    clock: Callable[[], float] = time.monotonic
    wall_ms: Callable[[], int] = field(default=lambda: int(time.time() * 1000))
    record: Callable[[dict[str, Any]], None] | None = None  # optional log of every command sent
    watch: FrameWatch = field(default_factory=FrameWatch)
    hold_s: float = HOLD_ALL_RED_S
    seq: int = 0
    node_status: str = ""
    node_errors: deque[str] = field(default_factory=lambda: deque(maxlen=50))
    _shown: tuple[str, str] | None = None  # last pair the model is following; None = flashing / re-syncing
    _hold_until: float | None = None
    _rx: bytes = b""
    barrier: Barrier | None = None
    _run_id: str = ""
    _frame: Mapping[str, Any] | None = None
    _platform: str = ""
    _received: float | None = None

    def decide(self) -> Decision:
        """The controller's current decision, or flashing red if it cannot be mirrored (never raises)."""
        self._run_id, self._frame, self._platform = "", None, ""
        try:
            snap = self.fetch()
            frame = snap.get("frame") or {}
            if isinstance(snap.get("run_id"), str):
                self._run_id = snap["run_id"]
            if snap.get("status") == "running":
                why = self.watch.problem(frame.get("t_s"), self.clock())
                if why:
                    return Decision(*FLASH, why)
            d = aspects_for(snap, self.junction_id)
            if d.pair != FLASH:
                self._frame = frame
                signal = next(s for s in frame["signals"] if s.get("id") == self.junction_id)
                self._platform = signal["controller"].get("platform", "")
            return d
        except Exception as exc:  # API down or malformed payload: never keep showing an old decision
            return Decision(*FLASH, f"city API unreachable or malformed: {exc}")

    def follow(self, d: Decision) -> Decision:
        """Apply the model's own sequence rules to the controller's decision; return what to show."""
        if d.pair == FLASH:
            self._shown, self._hold_until = None, None
            return d
        now = self.clock()
        if self._shown is None:
            if self._hold_until is None:
                self._hold_until = now + self.hold_s
            if now < self._hold_until:
                return Decision(*ALL_RED, f"all red while re-syncing (controller: {d.ns}{d.ew})")
            self._shown = ALL_RED
        if legal_successor(self._shown, d.pair):
            self._shown = d.pair
            return d
        if self._shown == ALL_RED:
            return Decision(*ALL_RED, f"all red until the controller's display can be followed ({d.ns}{d.ew})")
        bad = f"{self._shown[0]}{self._shown[1]} -> {d.ns}{d.ew}"
        self._shown, self._hold_until = None, None
        return Decision(*FLASH, f"model would skip a yellow or all red ({bad}); sampled too slowly?")

    def send(self, d: Decision) -> None:
        self.seq = max(self.seq + 1, self.wall_ms())  # strictly increasing, also across bridge restarts
        self.port.write(f"A {self.seq} {d.ns} {d.ew}\n".encode("ascii"))
        now = self.clock()
        t = self._frame.get("t_s") if self._frame else None
        fresh = d.pair != FLASH and isinstance(t, int | float) and not isinstance(t, bool) and math.isfinite(t)
        if self.barrier is not None:
            prev = self.barrier.target
            target = self.barrier.update(self._run_id, self._frame if fresh else None, self.junction_id)
            self.port.write(f"B {self.seq} {target.command}\n".encode("ascii"))
            self.barrier.sent(self.seq, now)
            if target != prev:
                log.info("model barrier requested %s (%s, edge %s)", target.command, target.state, target.edge or "-")
        if self.record is not None:
            row = {
                "kind": "command",
                "seq": self.seq,
                "mono": now,
                "ns": d.ns,
                "ew": d.ew,
                "reason": d.reason,
                "junction": self.junction_id,
                "run_id": self._run_id,
                "city_t_s": t if fresh else None,
                "platform": self._platform,
            }
            if self.barrier is not None:
                row.update(barrier=target.command, barrier_state=target.state, edge=target.edge)
            self.record(row)

    def step(self) -> Decision:
        d = self.follow(self.decide())
        self.send(d)
        self.poll_node()
        return d

    def poll_node(self) -> None:
        self._rx += self.port.read_available()
        *lines, rest = self._rx.split(b"\n")
        self._rx = rest[-256:]
        for raw in lines:
            line = raw.decode("ascii", "replace").strip()
            if line.startswith("S "):
                self.node_status = line
                self._received = self.clock()
                if self.record is not None:
                    self.record(
                        {
                            "kind": "node",
                            "mono": self._received,
                            "junction": self.junction_id,
                            "run_id": self._run_id,
                            "platform": self._platform,
                            "status": line,
                            "barrier": self.barrier_report(),
                        }
                    )
            elif line.startswith("E "):
                self.node_errors.append(line[2:])
                log.warning("table-top node refused a command: %s", line[2:])

    def barrier_report(self) -> dict[str, Any] | None:
        if self.barrier is None:
            return None
        fields = dict(kv.split("=", 1) for kv in self.node_status.split()[1:] if "=" in kv)
        return self.barrier.report(fields, self.clock())

    def take_status(self) -> str:
        """Post at most one heartbeat per serial sample, even when the city still polls normally."""
        received, self._received = self._received, None
        return self.node_status if received is not None and self.clock() - received <= 1.0 else ""

    def resync(self) -> None:
        """Forget what the model shows (e.g. the node was unplugged and rebooted): next commands re-sync through
        all red, exactly as after a fallback."""
        self._shown, self._hold_until, self._rx = None, None, b""
        self._received, self.node_status = None, ""
        if self.barrier is not None:
            self.barrier.update("", None, self.junction_id)

    def close(self) -> None:
        with contextlib.suppress(Exception):  # best effort; the node's watchdog flashes red anyway
            self.send(Decision(*FLASH, "bridge stopped"))


class SerialPort:
    """USB serial to the ESP32 (pyserial). Opens with DTR/RTS released so the board is not held in reset."""

    def __init__(self, name: str, baud: int = 115200) -> None:
        import serial  # imported here so the pure logic and its tests do not need pyserial

        s = serial.Serial()
        s.port, s.baudrate, s.timeout, s.write_timeout = name, baud, 0, 1
        s.dtr, s.rts = False, False
        s.open()
        self._s = s

    def write(self, data: bytes) -> object:
        return self._s.write(data)

    def read_available(self) -> bytes:
        n = self._s.in_waiting
        return self._s.read(n) if n else b""

    def close(self) -> None:
        with contextlib.suppress(Exception):  # the cable may already be gone
            self._s.close()
