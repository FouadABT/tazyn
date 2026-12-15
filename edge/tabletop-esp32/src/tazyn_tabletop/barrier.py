"""Optional closure mirror for a tabletop servo. This module has no access to lamp commands."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from .node_logic import BARRIER_TIMEOUT_MS


@dataclass(frozen=True)
class Target:
    command: str = "up"
    state: str = "parked"
    edge: str = ""


@dataclass
class Barrier:
    """Track closed roads for one run, including after a trip has taken its detour."""

    edge: str | None = None
    run_id: str = ""
    target: Target = field(default_factory=Target)
    _tracked: set[str] = field(default_factory=set)
    _sent: deque[tuple[int, float]] = field(default_factory=lambda: deque(maxlen=40))

    def select(self, frame: Mapping[str, Any], junction: str) -> Target:
        rows = frame.get("closures")
        trips = frame.get("ambulances")
        if not isinstance(rows, list) or (self.edge is None and not isinstance(trips, list)):
            return Target()
        targets = set()
        if self.edge is None:
            for trip in trips:
                if not isinstance(trip, dict) or not isinstance(trip.get("id"), str):
                    return Target()
                if trip.get("target") == junction and trip.get("status") in ("driving", "dispatched"):
                    targets.add(trip["id"])
        states = {}
        matched = set()
        for row in rows:
            if not isinstance(row, dict):
                return Target()
            edge, status = row.get("edge"), row.get("status")
            if not isinstance(edge, str) or not edge or edge in states or status not in ("reported", "closed", "open"):
                return Target()
            states[edge] = status
            if status != "closed":
                continue
            if self.edge is not None:
                if edge == self.edge:
                    matched.add(edge)
            else:
                affected = row.get("affected")
                if not isinstance(affected, list) or not all(isinstance(i, str) for i in affected):
                    return Target()
                if targets.intersection(affected):
                    matched.add(edge)
        # The API keeps a row after reopening. Disappearance is incomplete evidence.
        if any(states.get(e) not in ("closed", "open") for e in self._tracked):
            return Target()
        self._tracked = matched | {e for e in self._tracked if states[e] == "closed"}
        if self._tracked:
            return Target("down", "closed", min(self._tracked))
        return Target("up", "clear", self.edge or "")

    def update(self, run_id: str, frame: Mapping[str, Any] | None, junction: str) -> Target:
        if run_id and self.run_id != run_id:
            self._tracked.clear()
            self._sent.clear()
            self.run_id = run_id
        target = self.select(frame, junction) if run_id and frame is not None else Target()
        if target != self.target:
            self._sent.clear()
            self.target = target
        return target

    def sent(self, seq: int, now: float) -> None:
        self._sent.append((seq, now))

    def report(self, fields: dict[str, str], now: float) -> dict[str, Any]:
        """Acknowledge only a recent sequence for this exact target, not just a matching position."""
        reported = fields.get("barrier")
        ack = None
        if reported == self.target.command and fields.get("link") == "ok":
            for seq, sent in reversed(self._sent):
                if str(seq) == fields.get("bseq") and 0 <= now - sent <= BARRIER_TIMEOUT_MS / 1000:
                    ack = seq
                    break
        return {
            "run_id": self.run_id,
            "command": self.target.command,
            "state": self.target.state,
            "edge": self.target.edge,
            "reported": reported if reported in ("up", "down") else "",
            "ack_seq": ack,
        }
