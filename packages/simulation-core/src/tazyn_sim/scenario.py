"""Scenario definitions (TOML, parsed with the stdlib ``tomllib``).

A scenario fully determines a run: seed, duration, arrivals, injected events
and the controller configuration file. Same file + same code => same result.
"""

from __future__ import annotations

import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

APPROACHES = ("N", "S", "E", "W")
EVENT_TYPES = frozenset(
    {
        "demand_change",
        "optimizer_offline",
        "sensor_failure",
        "invalid_recommendation",
        "emergency",
    }
)
INVALID_KINDS = frozenset(
    {
        "green_too_short",
        "green_too_long",
        "expired",
        "replay",
        "future_timestamp",
        "low_confidence",
        "step_too_large",
        "bad_version",
    }
)


class ScenarioError(ValueError):
    pass


@dataclass(frozen=True)
class TrafficParams:
    arrival_rate_vph: dict[str, float]
    saturation_headway_s: float = 2.0
    startup_lost_time_s: float = 2.0
    detector_window_s: float = 120.0


@dataclass(frozen=True)
class ScenarioEvent:
    type: str
    at_s: float
    params: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Scenario:
    id: str
    title: str
    description: str
    seed: int
    duration_s: float
    step_ms: int
    controller_config: str
    baseline: str
    strategies: tuple[str, ...]
    traffic: TrafficParams
    events: tuple[ScenarioEvent, ...]
    expect_safety: tuple[str, ...]
    expect_metrics: tuple[str, ...]
    source_path: str = ""

    @property
    def steps(self) -> int:
        return int(self.duration_s * 1000) // self.step_ms


def _require(d: dict[str, Any], key: str, typ: type | tuple[type, ...], ctx: str) -> Any:
    if key not in d:
        raise ScenarioError(f"{ctx}: missing '{key}'")
    if not isinstance(d[key], typ):
        raise ScenarioError(f"{ctx}: '{key}' has wrong type")
    return d[key]


def parse_scenario(data: dict[str, Any], source: str = "<memory>") -> Scenario:
    ctx = source
    tr = _require(data, "traffic", dict, ctx)
    rates = _require(tr, "arrival_rate_vph", dict, f"{ctx}.traffic")
    if set(rates) != set(APPROACHES):
        raise ScenarioError(f"{ctx}: arrival_rate_vph must define exactly {APPROACHES}")
    for a, r in rates.items():
        if not isinstance(r, int | float) or not 0 <= r <= 1800:
            raise ScenarioError(f"{ctx}: arrival rate for {a} must be within 0..1800 veh/h (single lane)")
    traffic = TrafficParams(
        arrival_rate_vph={a: float(rates[a]) for a in APPROACHES},
        saturation_headway_s=float(tr.get("saturation_headway_s", 2.0)),
        startup_lost_time_s=float(tr.get("startup_lost_time_s", 2.0)),
        detector_window_s=float(tr.get("detector_window_s", 120.0)),
    )
    if not 1.0 <= traffic.saturation_headway_s <= 4.0:
        raise ScenarioError(f"{ctx}: saturation_headway_s outside 1..4 s")

    duration = float(_require(data, "duration_s", int | float, ctx))
    events = []
    for i, ev in enumerate(data.get("events", [])):
        ectx = f"{ctx}.events[{i}]"
        etype = _require(ev, "type", str, ectx)
        if etype not in EVENT_TYPES:
            raise ScenarioError(f"{ectx}: unknown event type {etype!r}")
        at_s = float(ev.get("at_s", ev.get("start_s", 0)))
        if not 0 <= at_s <= duration:
            raise ScenarioError(f"{ectx}: time outside scenario duration")
        if etype == "invalid_recommendation" and ev.get("kind") not in INVALID_KINDS:
            raise ScenarioError(f"{ectx}: kind must be one of {sorted(INVALID_KINDS)}")
        if etype in ("demand_change", "sensor_failure") and ev.get("approach") not in APPROACHES:
            raise ScenarioError(f"{ectx}: approach must be one of {APPROACHES}")
        if etype == "emergency" and ev.get("group") not in ("NS", "EW"):
            raise ScenarioError(f"{ectx}: group must be NS or EW")
        params = {k: v for k, v in ev.items() if k not in ("type", "at_s")}
        events.append(ScenarioEvent(type=etype, at_s=at_s, params=params))
    events.sort(key=lambda e: (e.at_s, e.type))

    expect = data.get("expect", {})
    step_ms = int(data.get("step_ms", 500))
    if step_ms not in (100, 250, 500, 1000):
        raise ScenarioError(f"{ctx}: step_ms must be one of 100, 250, 500, 1000")
    return Scenario(
        id=_require(data, "id", str, ctx),
        title=_require(data, "title", str, ctx),
        description=str(data.get("description", "")).strip(),
        seed=int(_require(data, "seed", int, ctx)),
        duration_s=duration,
        step_ms=step_ms,
        controller_config=str(data.get("controller_config", "edge/qnx-controller/config/demo_intersection.conf")),
        baseline=str(data.get("baseline", "fixed-time")),
        strategies=tuple(data.get("strategies", ["fixed-time", "queue-weighted"])),
        traffic=traffic,
        events=tuple(events),
        expect_safety=tuple(expect.get("safety", [])),
        expect_metrics=tuple(expect.get("metrics", [])),
        source_path=source,
    )


def load_scenario(path: str | Path) -> Scenario:
    p = Path(path)
    with p.open("rb") as f:
        return parse_scenario(tomllib.load(f), source=str(p))


def load_all(directory: str | Path) -> list[Scenario]:
    return [load_scenario(p) for p in sorted(Path(directory).glob("*.toml"))]
