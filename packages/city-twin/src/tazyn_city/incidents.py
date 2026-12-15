"""Run-scoped observations and routing for simulated ambulances. No controller commands."""

from __future__ import annotations

import heapq
from collections import deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import pairwise
from typing import Any

import sumolib

# A day at one sample per five simulated seconds. Live frames carry only the latest window.
MAX_EVENTS = 40_000
MAX_SAMPLES = 18_000
PROPOSAL_TTL_S = 120.0


@dataclass
class History:
    run_id: str
    events: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=MAX_EVENTS))
    samples: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=MAX_SAMPLES))
    seq: int = 0
    _seen: dict[str, tuple[Any, ...]] = field(default_factory=dict)

    def append(self, t: float, kind: str, detail: str, **data: Any) -> None:
        self.seq += 1
        self.events.append(
            {
                "id": f"event:{self.run_id.removeprefix('run:')}-{self.seq}",
                "run_id": self.run_id,
                "t_s": t,
                "observed_at": datetime.now(UTC).isoformat(),
                "kind": kind,
                "detail": detail,
                **data,
            }
        )

    def observe(self, t: float, signals: list[dict[str, Any]]) -> None:
        if not self.samples or t - self.samples[-1]["t_s"] >= 5:
            self.samples.append({"t_s": t, "queues": {s["id"]: s["queue"] for s in signals}})
        for s in signals:
            c = s["controller"]
            if not c:
                continue
            jid = s["id"]
            mon = c["monitor"]
            now = (c["state"], c["mode"], c.get("preempt"), mon["violations"], mon.get("failsafe_cuts"))
            if self._seen.get(jid) == now:
                continue
            self._seen[jid] = now
            self.append(
                t,
                "signal",
                f"{c['state']} · {c['mode']} · {mon['violations']} monitor violations",
                junction=jid,
                platform=c["platform"],
                state=c["state"],
                mode=c["mode"],
                queue=s["queue"],
                preempt=c.get("preempt"),
                violations=mon["violations"],
                failsafe_cuts=mon.get("failsafe_cuts"),
                controller_ms=c.get("controller_ms"),
            )


@dataclass
class Detour:
    """An opaque id binds one server-generated path to a run, trip, revision and road conditions."""

    id: str
    run_id: str
    ambulance_id: str
    route_version: int
    closure_revision: int
    path: tuple[str, ...]
    original: tuple[str, ...]
    turn_edge: str
    expires_s: float
    status: str = "pending"
    reason: str = "Confirmed closure on the current route. Times exclude queues, junctions and signal delays."
    actor: str | None = None


class Roads:
    """Directed graph with SUMO emergency-vehicle turn restrictions and explicit closed edges."""

    def __init__(self, net: sumolib.net.Net) -> None:
        self.net = net
        self.edges = {e.getID(): e for e in net.getEdges() if not e.getFunction()}
        self.closed: set[str] = set()
        self.revision = 0
        self.reports: dict[str, dict[str, Any]] = {}
        self._turns: dict[str, tuple[str, ...]] = {}

    def shape(self, path: tuple[str, ...]) -> list[float]:
        return [round(v, 1) for edge in path for p in self.edges[edge].getShape() for v in p]

    def street(self, edge: str) -> str:
        return self.edges[edge].getName() or edge

    def cost(self, path: tuple[str, ...], pos: float = 0.0) -> tuple[int, int]:
        distance = duration = 0.0
        for i, edge in enumerate(path):
            road = self.edges[edge]
            length = max(0, road.getLength() - (pos if i == 0 else 0))
            distance += length
            duration += length / max(road.getSpeed(), 0.1)
        return round(distance), round(duration)

    def update(self, edge: str, status: str, t: float) -> None:
        if edge not in self.edges or status not in ("closed", "reported", "open"):
            raise ValueError("unknown road or closure status")
        if edge in self.closed and status == "reported":
            raise ValueError("reopen a confirmed closure explicitly")
        if (status == "closed") != (edge in self.closed):
            self.revision += 1
            if status == "closed":
                self.closed.add(edge)
            else:
                self.closed.remove(edge)
        self.reports[edge] = {
            "edge": edge,
            "street": self.street(edge),
            "status": status,
            "t_s": t,
            "shape": self.shape((edge,)),
        }

    def turns(self, edge: str) -> tuple[str, ...]:
        if edge not in self._turns:
            self._turns[edge] = tuple(
                sorted(e.getID() for e in self.edges[edge].getAllowedOutgoing("emergency") if e.getID() in self.edges)
            )
        return self._turns[edge]

    def valid(self, path: tuple[str, ...]) -> bool:
        return bool(path) and self.closed.isdisjoint(path) and all(b in self.turns(a) for a, b in pairwise(path))

    def _find(self, source: str, destination: str, avoid: tuple[str, str] | None = None) -> tuple[str, ...]:
        """Least free-flow travel time. A legal reversal carries a fixed 30 s preference penalty."""
        if {source, destination} & self.closed:
            return ()
        costs = {source: 0.0}
        queue = [(0.0, source)]
        prev: dict[str, str] = {}
        while queue:
            cost, edge = heapq.heappop(queue)
            if cost != costs[edge]:
                continue
            if edge == destination:
                path = [edge]
                while path[-1] in prev:
                    path.append(prev[path[-1]])
                return tuple(reversed(path))
            for nxt in self.turns(edge):
                if nxt in self.closed or avoid == (edge, nxt):
                    continue
                road = self.edges[nxt]
                reverse = road.getToNode() == self.edges[edge].getFromNode()
                new = cost + road.getLength() / max(road.getSpeed(), 0.1) + (30.0 if reverse else 0.0)
                if new < costs.get(nxt, float("inf")):
                    costs[nxt], prev[nxt] = new, edge
                    heapq.heappush(queue, (new, nxt))
        return ()

    def alternatives(self, route: tuple[str, ...]) -> list[tuple[tuple[str, ...], str]]:
        """Try a second route without the first detour's branching turn. Never relax closures."""
        options: list[tuple[tuple[str, ...], str]] = []
        avoid = None
        for _ in range(2):
            path = self._find(route[0], route[-1], avoid)
            if not path or path == route:
                break
            turn = next((i - 1 for i, (a, b) in enumerate(zip(path, route, strict=False)) if a != b), None)
            if turn is None or turn < 0:
                break
            options.append((path, path[turn]))
            avoid = path[turn], path[turn + 1]
        return options
