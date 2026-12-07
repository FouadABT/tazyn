"""End-to-end: every repository scenario x declared strategy must satisfy its safety properties."""

import pytest

from tazyn_orchestrator import run_scenario
from tazyn_orchestrator.paths import scenarios_dir
from tazyn_sim import load_all

pytestmark = pytest.mark.needs_controller

CASES = [(s, strat) for s in load_all(scenarios_dir()) for strat in s.strategies]


@pytest.mark.parametrize(("scenario", "strategy"), CASES, ids=[f"{s.id}-{st}" for s, st in CASES])
def test_scenario_safety_properties(controller_bin, scenario, strategy):
    res = run_scenario(scenario, strategy)
    assert res.controller_platform == "host"
    assert res.safety_violations == []
    declared = set(scenario.expect_safety)
    checked = {p.name for p in res.properties}
    # every declared property must actually be evaluated (no silent skips) ...
    if strategy == "fixed-time":
        declared -= {
            "no_recommendation_from_failed_sensors",
            "fallback_on_comm_loss",
            "invalid_recommendations_rejected",
        }
    assert declared <= checked, f"declared but not evaluated: {declared - checked}"
    # ... and must pass
    failed = [f"{p.name}: {p.detail}" for p in res.properties if not p.passed]
    assert not failed, failed


def test_runs_are_reproducible(controller_bin):
    sc = next(s for s in load_all(scenarios_dir()) if s.id == "s6-invalid-recommendation")
    a, b = run_scenario(sc, "queue-weighted"), run_scenario(sc, "queue-weighted")
    assert a.metrics == b.metrics
    assert [d.to_dict() for d in a.decisions] == [d.to_dict() for d in b.decisions]
