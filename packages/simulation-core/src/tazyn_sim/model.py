"""Deterministic single-intersection traffic model (internal simulator).

Model (deliberately simple and fully documented — NOT validated against field data):

* Four approaches (N, S, E, W), one lane each. N/S are served by signal group NS,
  E/W by signal group EW.
* Arrivals: Bernoulli trial per step with p = rate_vph * dt / 3600, using one
  independent ``random.Random`` stream per approach, seeded from (seed, approach).
* Point queue ("store-and-forward"): vehicles join a FIFO at the stop line on arrival.
* Discharge only on GREEN, after a start-up lost time, at one vehicle per
  saturation headway. No discharge on YELLOW or RED (conservative).
* Delay = departure time - arrival time (stop-line delay only; no travel time,
  no acceleration dynamics, no turning conflicts, no pedestrians).
* A vehicle "stops" if it is not discharged in the step in which it arrived.

The SUMO adapter (future) will replace this model behind the same interface;
see docs/decisions/ADR-0005-simulation-engine.md.
"""

from __future__ import annotations

import random
from collections import deque
from dataclasses import dataclass, field

from .scenario import APPROACHES, TrafficParams

GROUP_OF = {"N": "NS", "S": "NS", "E": "EW", "W": "EW"}


@dataclass
class Vehicle:
    vid: int
    approach: str
    arrived_ms: int


@dataclass
class Departure:
    vid: int
    approach: str
    arrived_ms: int
    departed_ms: int

    @property
    def delay_s(self) -> float:
        return (self.departed_ms - self.arrived_ms) / 1000.0


@dataclass
class ApproachState:
    name: str
    rate_vph: float
    rng: random.Random
    queue: deque[Vehicle] = field(default_factory=deque)
    capacity: float = 0.0
    arrivals_total: int = 0
    departures_total: int = 0
    stops_total: int = 0
    arrival_log: deque[int] = field(default_factory=deque)  # arrival times for detector window


@dataclass(frozen=True)
class StepOutput:
    t_ms: int
    arrivals: dict[str, int]
    departures: list[Departure]
    queues: dict[str, int]


class IntersectionModel:
    def __init__(self, traffic: TrafficParams, seed: int, step_ms: int) -> None:
        self.params = traffic
        self.step_ms = step_ms
        self._next_vid = 1
        self.approaches: dict[str, ApproachState] = {
            a: ApproachState(name=a, rate_vph=traffic.arrival_rate_vph[a], rng=random.Random(f"{seed}:{a}"))  # noqa: S311 - simulation RNG, not crypto
            for a in APPROACHES
        }
        self._green_since: dict[str, int | None] = {"NS": None, "EW": None}

    def set_rate(self, approach: str, rate_vph: float) -> None:
        self.approaches[approach].rate_vph = float(rate_vph)

    def step(self, t_ms: int, aspects: dict[str, str]) -> StepOutput:
        """Advance one step ending at ``t_ms`` using the aspects shown during the step."""
        dt_s = self.step_ms / 1000.0
        arrivals: dict[str, int] = {}
        departures: list[Departure] = []

        # 1) arrivals (always draw exactly one random number per approach per step,
        #    so demand changes never shift the random stream of other approaches)
        for a, st in self.approaches.items():
            draw = st.rng.random()
            p = min(1.0, st.rate_vph * dt_s / 3600.0)
            n = 1 if draw < p else 0
            if n:
                st.queue.append(Vehicle(self._next_vid, a, t_ms))
                self._next_vid += 1
                st.arrivals_total += 1
                st.arrival_log.append(t_ms)
            arrivals[a] = n
            window_ms = int(self.params.detector_window_s * 1000)
            while st.arrival_log and st.arrival_log[0] <= t_ms - window_ms:
                st.arrival_log.popleft()

        # 2) green tracking per signal group
        for g in ("NS", "EW"):
            if aspects.get(g) == "G":
                if self._green_since[g] is None:
                    self._green_since[g] = t_ms - self.step_ms
            else:
                self._green_since[g] = None

        # 3) discharge
        for a, st in self.approaches.items():
            g = GROUP_OF[a]
            since = self._green_since[g]
            if since is None:
                st.capacity = 0.0
                continue
            if (t_ms - since) / 1000.0 <= self.params.startup_lost_time_s:
                continue
            st.capacity = min(st.capacity + dt_s / self.params.saturation_headway_s, 1.0 + 1e-9)
            while st.capacity >= 1.0 - 1e-9 and st.queue:
                v = st.queue.popleft()
                st.capacity -= 1.0
                st.departures_total += 1
                if v.arrived_ms < t_ms:
                    st.stops_total += 1
                departures.append(Departure(v.vid, a, v.arrived_ms, t_ms))
            if not st.queue:
                st.capacity = min(st.capacity, 1.0)

        return StepOutput(
            t_ms=t_ms,
            arrivals=arrivals,
            departures=departures,
            queues={a: len(st.queue) for a, st in self.approaches.items()},
        )

    def detector_rate_vph(self, approach: str, t_ms: int) -> float:
        st = self.approaches[approach]
        window_s = min(self.params.detector_window_s, max(t_ms / 1000.0, self.step_ms / 1000.0))
        return len(st.arrival_log) * 3600.0 / window_s

    def waiting(self, t_ms: int) -> list[float]:
        """Current waits (s) of vehicles still queued — reported as 'unserved' at run end."""
        return [(t_ms - v.arrived_ms) / 1000.0 for st in self.approaches.values() for v in st.queue]
