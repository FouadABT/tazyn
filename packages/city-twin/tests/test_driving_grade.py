"""The displayed traffic model must match both Taza SUMO launch paths."""

from pathlib import Path

import pytest
import traci.constants as tc

from tazyn_city import network
from tazyn_city.live import _terrain_readings


def test_driving_model_uses_3d_for_taza_only(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(network, "graded_network", lambda p: p.with_suffix(".3d.xml"))
    assert network.driving_network(Path("taza.net.xml")) == [
        "-n",
        "taza.net.3d.xml",
        "--default.carfollowmodel",
        "KraussPS",
        "--slope-centered",
        "true",
    ]
    assert network.driving_network(Path("test.net.xml")) == ["-n", "test.net.xml"]


def test_grade_counts_are_percent_based_and_exclude_parked_vehicles() -> None:
    subs = {name: {tc.VAR_SLOPE: angle} for name, angle in (("p", 12), ("a", 1.72), ("b", -2), ("c", 1.71))}
    terrain = _terrain_readings([["a"], ["b"], ["c"]], subs)
    assert terrain == {
        "model": "KraussPS",
        "uphill": 1,
        "downhill": 1,
        "slope_deg": {"a": 1.72, "b": -2, "c": 1.71},
    }
    assert _terrain_readings([], {})["uphill"] == 0
