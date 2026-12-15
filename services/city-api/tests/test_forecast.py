"""Deterministic detector fixtures. Run forecast_recording.py separately for measured SUMO results."""

import pytest

from tazyn_api.evidence import city_evidence, monitor
from tazyn_api.forecast import backtest, estimate


def samples(values):
    return [{"t_s": i * 5, "queues": {"junction:test": q}} for i, q in enumerate(values)]


@pytest.mark.parametrize(("values", "group"), [(range(25), "growing"), (range(24, -1, -1), "clearing")])
def test_linear_queue_is_scored_only_on_matching_targets(values, group):
    report = backtest(samples(values), "junction:test")
    assert report["omitted"] == {"missing_current": 0, "missing_target": 0, "insufficient_history": 4}
    scores = report["scores"][group]
    assert scores["samples"] == 9
    assert scores["trend"]["mae_vehicles"] == 0
    assert scores["unchanged"]["mae_vehicles"] == 12
    assert scores["trend"]["false_alerts"] == 0


def test_reversal_exposes_false_alert_without_future_leakage():
    rows = samples([0, 1, 2, 3, 4] + [0] * 12)
    sig = {"id": "junction:test", "queue": 4}
    assert estimate(rows, sig, 20) == estimate(rows[:5], sig, 20)
    score = backtest(rows, "junction:test")["scores"]["clearing"]
    assert score["trend"] == {"mae_vehicles": 16, "alerts": 1, "false_alerts": 1, "missed_growth": 0}
    assert score["unchanged"]["mae_vehicles"] == 4
    snap = {
        "status": "running",
        "frame": {"t_s": 80, "signals": [{"id": "junction:test", "queue": 0}], "queue_samples": rows},
    }
    check = monitor(snap)
    assert check["forecast"] is None and "less accurate" in check["forecast_reason"]


def test_unknown_and_absent_observations_not_scored_as_zero():
    rows = samples(range(25))
    rows[4]["queues"]["junction:test"] = None
    rows.pop(17)
    report = backtest(rows, "junction:test")
    assert report["missing_readings"] == 1
    assert report["omitted"]["missing_current"] == 1 and report["omitted"]["missing_target"] == 1
    assert report["scores"]["all"]["samples"] == 7
    assert report["scores"]["clearing"]["trend"]["mae_vehicles"] is None


def test_forecast_exposes_only_observed_approach_data_and_withholds_on_link_loss():
    signal = {"id": "junction:test", "queue": 5, "approaches": {"N": {"queue": 3, "rate_vph": 180}, "S": None}}
    snapshot = {"status": "running", "frame": {"signals": [signal], "t_s": 25, "queue_samples": samples(range(6))}}
    result = monitor(snapshot)["forecast"]
    assert result["approaches"]["N"] == {"queue_now": 3, "arrivals_vph": 180}
    assert result["approaches"]["S"] == {"queue_now": None, "arrivals_vph": None}
    assert result["departures_vph"] is None and "departures unavailable" in result["limits"]
    signal["controller"] = {"lost": "disconnected"}
    assert monitor(snapshot)["forecast"] is None


@pytest.mark.parametrize(
    "parking",
    [
        None,
        {},
        {"areas": None},
        {"areas": [None]},
        {"areas": [{"capacity": None}]},
        {"areas": [{"capacity": 10, "occupied": None, "heading": 2}]},
        {"areas": [{"capacity": 10, "occupied": 4}]},
    ],
)
def test_unknown_parking_stays_unknown(parking):
    snap = {
        "status": "running",
        "frame": {
            "clock": "07:00",
            "signals": [],
            "hotspots": [],
            "parking": parking,
            "stats": {"on_network": 1, "stopped": 1, "mean_speed_kmh": 0, "arrived": 0, "teleports": 0},
        },
    }
    assert any("unavailable" in msg for msg in monitor(snap)["findings"])
    notice = next(row["detail"] for row in city_evidence(snap, None) if row["specialist"] == "Parking")
    assert "unknown" in notice or "No parking readings" in notice
    assert "cannot establish access" in notice and "0 of" not in notice


def test_full_and_free_lots_are_separate_from_access():
    lots = [
        {"id": "A", "capacity": 20, "occupied": 18, "heading": 2},
        {"id": "B", "capacity": 12, "occupied": 5, "heading": 2},
    ]
    snap = {
        "status": "running",
        "frame": {
            "clock": "07:00",
            "signals": [],
            "hotspots": [],
            "parking": {"areas": lots},
            "stats": {"on_network": 1, "stopped": 1, "mean_speed_kmh": 0, "arrived": 0, "teleports": 0},
        },
    }
    assert monitor(snap)["findings"] == ["1 modeled parking area has no remaining spaces after incoming trips."]
    notice = next(row["detail"] for row in city_evidence(snap, None) if row["specialist"] == "Parking")
    assert "5 of 12" in notice and "0 of 20" in notice and "cannot establish access" in notice
