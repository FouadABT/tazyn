"""City-twin side of the smart-signal bridge (ADR-0012).

* :class:`ApproachDetectors` are **virtual detectors**: per approach of a smart crossroad they report the
  queue (halting vehicles) and the arrival rate, like a stop-line detector or a counting camera would.
  Their data is *simulated* and labelled so.
* :class:`SignalController` is what decides a crossroad's aspects. The city twin does not implement it: the
  TAZYN controller agent does (``tazyn_orchestrator.JunctionAgent``), and the API wires them together.
  SUMO only displays the decision through the crossroad's :class:`~tazyn_city.signal_groups.SignalGroupMap`.

Must run on the thread that owns the TraCI connection.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Protocol

import traci


@dataclass(frozen=True)
class Reading:
    """One approach's detector reading. ``None`` means unknown (sensor failed)."""

    queue: int | None
    rate_vph: float | None
    confidence: float


class SignalController(Protocol):
    def advance(self, t_ms: int, readings: Mapping[str, Reading]) -> tuple[str, str]: ...
    def report(self) -> dict[str, Any]: ...
    def close(self) -> None: ...


# (junction id, optimizer strategy) -> controller for that crossroad
ControllerFactory = Callable[[str, str], SignalController]


class ApproachDetectors:
    """Virtual detectors on every approach of one crossroad."""

    def __init__(self, approaches: dict[str, list[str]], window_s: float = 120.0) -> None:
        self.approaches = approaches
        self.window_s = window_s
        self._on_edge: dict[str, set[str]] = {a: set() for a in approaches}
        self._arrivals: dict[str, deque[float]] = {a: deque() for a in approaches}
        self._t0: float | None = None

    def read(self, t: float) -> dict[str, Reading]:
        if self._t0 is None:
            self._t0 = t
        elapsed = max(t - self._t0, 1.0)
        # A rate measured over a few seconds is not trustworthy: confidence ramps with coverage, so the
        # optimizer's confidence gate keeps the controller on its fixed plan until enough data exists.
        confidence = round(0.95 * min(1.0, elapsed / self.window_s), 3)
        out: dict[str, Reading] = {}
        for a, edges in self.approaches.items():
            now: set[str] = set()
            queue = 0
            for e in edges:
                now.update(traci.edge.getLastStepVehicleIDs(e))
                queue += traci.edge.getLastStepHaltingNumber(e)
            arrivals = self._arrivals[a]
            arrivals.extend([t] * len(now - self._on_edge[a]))
            self._on_edge[a] = now
            while arrivals and arrivals[0] <= t - self.window_s:
                arrivals.popleft()
            rate = len(arrivals) * 3600.0 / min(elapsed, self.window_s)
            out[a] = Reading(queue, round(rate, 1), confidence)
        return out
