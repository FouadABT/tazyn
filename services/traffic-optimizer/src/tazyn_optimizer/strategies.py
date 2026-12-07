"""Signal-timing strategies. ADVISORY ONLY.

A strategy turns observations into an optional timing *proposal*. It never
actuates anything: the controller validates every proposal against its own
configuration and may reject it. Strategies also respect the bounds they know
about (defense in depth), but correctness of the signal never depends on that.

Implemented (MVP):
* ``fixed-time``     — proposes nothing; the controller runs its fixed plan.
* ``queue-weighted`` — explainable demand-to-discharge rule (below).

Extension points (not implemented): model-predictive control, reinforcement
learning, multi-intersection coordination. They must implement ``Strategy``.
"""

from __future__ import annotations

import math
from abc import ABC, abstractmethod
from dataclasses import dataclass, field

GROUP_APPROACHES = {"NS": ("N", "S"), "EW": ("E", "W")}


@dataclass(frozen=True)
class Bounds:
    """Controller limits as known to the optimizer (read from the same config file)."""

    min_green_ms: int = 7000
    max_green_ms: int = 60000
    yellow_ms: int = 3500
    all_red_ms: int = 2000
    max_green_step_ms: int = 15000
    max_cycle_ms: int = 150000
    min_confidence_permille: int = 600

    @classmethod
    def from_conf(cls, text: str) -> Bounds:
        kv: dict[str, str] = {}
        for raw in text.splitlines():
            line = raw.split("#", 1)[0].strip()
            if "=" in line:
                k, v = (s.strip() for s in line.split("=", 1))
                kv[k] = v
        fields = {f for f in cls.__dataclass_fields__}
        return cls(**{k: int(v) for k, v in kv.items() if k in fields})

    @property
    def clearance_ms(self) -> int:
        return 2 * (self.yellow_ms + self.all_red_ms)


@dataclass(frozen=True)
class ApproachObservation:
    approach: str
    queue: int | None
    rate_vph: float | None
    confidence: float
    age_ms: int


@dataclass(frozen=True)
class Proposal:
    green_ns_ms: int
    green_ew_ms: int
    confidence: float
    reason: str


@dataclass(frozen=True)
class Withheld:
    reason: str


@dataclass
class Context:
    current_plan_ns_ms: int
    current_plan_ew_ms: int
    bounds: Bounds
    saturation_headway_s: float = 2.0
    startup_lost_time_s: float = 2.0
    max_observation_age_ms: int = 3000
    notes: list[str] = field(default_factory=list)


class Strategy(ABC):
    name: str = "abstract"
    sends_recommendations: bool = True

    @abstractmethod
    def propose(self, obs: dict[str, ApproachObservation], ctx: Context) -> Proposal | Withheld: ...


class FixedTimeStrategy(Strategy):
    """Baseline: never proposes; the controller keeps its configured fixed plan."""

    name = "fixed-time"
    sends_recommendations = False

    def propose(self, obs: dict[str, ApproachObservation], ctx: Context) -> Proposal | Withheld:
        return Withheld("fixed_time_baseline")


class QueueWeightedStrategy(Strategy):
    """Demand-to-discharge green allocation.

    For each signal group g, with approaches a in g:

        demand_a  = queue_a + safety_factor * rate_a * C / 3600        [vehicles]
        need_g    = startup_lost + headway * max_a(demand_a)           [seconds]
        green_g   = clamp(need_g, min_green, max_green)

    where C is the current planned cycle length. Then each green is moved at
    most ``max_green_step_ms`` away from the current plan, the cycle is kept
    under ``max_cycle_ms``, and values are rounded to 1 s.

    Data-quality gate: if any approach is unknown, stale or below the
    confidence floor, the strategy WITHHOLDS (sends nothing). The controller's
    watchdog then falls back to the fixed plan — loss of trustworthy input
    never produces a proposal.
    """

    name = "queue-weighted"

    def __init__(self, safety_factor: float = 1.15) -> None:
        self.safety_factor = safety_factor

    def propose(self, obs: dict[str, ApproachObservation], ctx: Context) -> Proposal | Withheld:
        b = ctx.bounds
        floor = b.min_confidence_permille / 1000.0
        for a in ("N", "S", "E", "W"):
            o = obs.get(a)
            if o is None or o.queue is None or o.rate_vph is None:
                return Withheld(f"withheld:no_data:{a}")
            if o.age_ms > ctx.max_observation_age_ms:
                return Withheld(f"withheld:stale:{a}:{o.age_ms}ms")
            if o.confidence < floor:
                return Withheld(f"withheld:low_confidence:{a}:{o.confidence:.2f}")

        cycle_s = (ctx.current_plan_ns_ms + ctx.current_plan_ew_ms + b.clearance_ms) / 1000.0
        need_ms: dict[str, int] = {}
        explain: list[str] = []
        for g, apps in GROUP_APPROACHES.items():
            demand = max(
                obs[a].queue + self.safety_factor * obs[a].rate_vph * cycle_s / 3600.0  # type: ignore[operator]
                for a in apps
            )
            need_s = ctx.startup_lost_time_s + ctx.saturation_headway_s * demand
            need_ms[g] = int(min(max(need_s * 1000, b.min_green_ms), b.max_green_ms))
            q = max(obs[a].queue for a in apps)  # type: ignore[type-var]
            explain.append(f"{g}:q{q}:d{demand:.1f}:need{need_s:.0f}s")

        cur = {"NS": ctx.current_plan_ns_ms, "EW": ctx.current_plan_ew_ms}
        green: dict[str, int] = {}
        for g in ("NS", "EW"):
            lo = max(b.min_green_ms, cur[g] - b.max_green_step_ms)
            hi = min(b.max_green_ms, cur[g] + b.max_green_step_ms)
            green[g] = int(round(min(max(need_ms[g], lo), hi) / 1000.0) * 1000)
            green[g] = min(max(green[g], lo), hi)

        # Keep the cycle within bounds by trimming the larger green.
        over = green["NS"] + green["EW"] + b.clearance_ms - b.max_cycle_ms
        if over > 0:
            big = "NS" if green["NS"] >= green["EW"] else "EW"
            green[big] = max(b.min_green_ms, green[big] - math.ceil(over / 1000.0) * 1000)
            explain.append("cycle_trimmed")

        conf = min(o.confidence for o in obs.values())
        return Proposal(green["NS"], green["EW"], conf, "qw|" + "|".join(explain))


def make_strategy(name: str) -> Strategy:
    if name == FixedTimeStrategy.name:
        return FixedTimeStrategy()
    if name == QueueWeightedStrategy.name:
        return QueueWeightedStrategy()
    raise ValueError(f"unknown strategy {name!r}; available: fixed-time, queue-weighted")
