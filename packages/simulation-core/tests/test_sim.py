from pathlib import Path

import pytest

from tazyn_sim import IntersectionModel, ScenarioError, TrafficParams, load_all, parse_scenario

SCEN = Path(__file__).resolve().parents[3] / "simulations" / "scenarios"


def _run(seed, steps=2000, green="NS"):
    m = IntersectionModel(TrafficParams({"N": 600, "S": 300, "E": 500, "W": 200}), seed, 500)
    trace = []
    for k in range(1, steps):
        g = "NS" if (k // 60) % 2 == 0 else "EW"
        out = m.step(k * 500, {"NS": "G" if g == "NS" else "R", "EW": "G" if g == "EW" else "R"})
        trace.append((tuple(sorted(out.queues.items())), len(out.departures)))
    return trace


def test_same_seed_same_trace():
    assert _run(7) == _run(7)


def test_different_seed_differs():
    assert _run(7) != _run(8)


def test_no_discharge_on_red_or_yellow():
    m = IntersectionModel(TrafficParams({"N": 1800, "S": 1800, "E": 1800, "W": 1800}), 1, 500)
    for k in range(1, 200):
        out = m.step(k * 500, {"NS": "Y" if k % 2 else "R", "EW": "R"})
        assert out.departures == []


def test_saturation_flow_respected():
    m = IntersectionModel(TrafficParams({"N": 1800, "S": 0, "E": 0, "W": 0}), 1, 500)
    for k in range(1, 400):
        m.step(k * 500, {"NS": "R", "EW": "R"})  # build a queue
    departed = 0
    for k in range(400, 400 + 120):  # 60 s of green
        departed += len(m.step(k * 500, {"NS": "G", "EW": "R"}).departures)
    # (60 s - 2 s lost) / 2 s headway = 29 vehicles (+/-1 for step alignment)
    assert 28 <= departed <= 30


def test_all_repository_scenarios_load():
    scenarios = load_all(SCEN)
    assert {s.id for s in scenarios} >= {
        "s1-balanced",
        "s2-unequal-demand",
        "s3-sudden-congestion",
        "s4-emergency-priority",
        "s5-communication-failure",
        "s6-invalid-recommendation",
    }
    for s in scenarios:
        assert s.seed > 0 and s.duration_s > 0 and s.expect_safety


def test_scenario_validation():
    base = {
        "id": "x",
        "title": "x",
        "seed": 1,
        "duration_s": 60,
        "traffic": {"arrival_rate_vph": {"N": 1, "S": 1, "E": 1, "W": 1}},
    }
    parse_scenario(base)
    with pytest.raises(ScenarioError):
        parse_scenario({**base, "traffic": {"arrival_rate_vph": {"N": 1}}})
    with pytest.raises(ScenarioError):
        parse_scenario({**base, "events": [{"type": "teleport", "at_s": 1}]})
    with pytest.raises(ScenarioError):
        parse_scenario({**base, "events": [{"type": "invalid_recommendation", "at_s": 1, "kind": "nope"}]})
