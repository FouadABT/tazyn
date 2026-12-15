"""Live city run with TAZYN controllers (ADR-0012), end to end through SUMO.

Covers the safety review of ADR-0012: what SUMO displays always equals the signal-group map of the aspects the
controller decided (F13); maps loaded from disk are validated (F3); realtime controllers pin the run to 1x (F2);
every controller process is closed after the run (F7); unknown crossroads in TAZYN_CITY_QNX are refused (F11).
Uses the repository's artifacts/city cache (built on first use).
"""

from __future__ import annotations

import time
from dataclasses import replace
from typing import Any

import pytest

from tazyn_api.city import check_qnx_mapping, city_controller_factory
from tazyn_city.live import CityLive
from tazyn_orchestrator import JunctionAgent

pytestmark = pytest.mark.needs_controller
START_H = 8


def _wait(live: CityLive, timeout_s: float = 600) -> dict[str, Any]:
    t0 = time.monotonic()
    while live.status in ("preparing", "running") and time.monotonic() - t0 < timeout_s:
        time.sleep(0.2)
    return live.snapshot(lite=True)


def test_sumo_displays_exactly_what_the_controllers_decided_and_processes_are_closed():

    agents: list[JunctionAgent] = []

    def factory(jid: str, strategy: str) -> JunctionAgent:
        a = city_controller_factory(jid, strategy)
        agents.append(a)
        return a

    live = CityLive(controller_factory=factory)
    live.until_s = START_H * 3600 + 240  # four simulated minutes: startup all-red and full cycles
    live.start("taza", START_H, 1, 1e6, "tazyn", "queue-weighted")
    frames = 0
    t0 = time.monotonic()
    while live.status in ("preparing", "running") and time.monotonic() - t0 < 600:
        f = live.snapshot(lite=True)["frame"]
        if f:
            maps = live.maps  # exactly the validated maps this run displays through (review N2)
            for s in f["signals"]:
                c = s["controller"]
                assert s["controlled_by"] == "tazyn" and c["platform"] == "host"
                assert s["state"] == maps[s["id"]].state(c["ns"], c["ew"])  # displayed == decided
            frames += 1
        time.sleep(0.05)
    snap = live.snapshot(lite=True)
    assert snap["status"] == "finished", snap["error"]
    assert frames > 0
    for s in snap["frame"]["signals"]:
        mon = s["controller"]["monitor"]
        assert mon["violations"] == 0, mon["last_violation"]
        assert mon["display_checks"] >= 240
    assert len(agents) == 5
    assert all(a.controller.transport._proc.poll() is not None for a in agents)  # all 5 processes gone
    assert "host build (not QNX)" in snap["frame"]["provenance"]["signals"]
    assert "slope_deg" not in snap["frame"]["terrain"]
    full = live.snapshot()["frame"]
    assert full["terrain"]["model"] == "KraussPS"
    slopes = full["terrain"]["slope_deg"]
    assert set(slopes) == {car[0] for car in full["vehicles"]}
    assert min(slopes.values()) < -0.5 and max(slopes.values()) > 0.5
    assert "Copernicus" in full["provenance"]["terrain"]


def test_maps_loaded_from_disk_are_validated_before_use(monkeypatch):
    """F3: a stale or corrupted signal_groups.json must stop the run, not drive the display."""
    import json

    import sumolib

    import tazyn_city.live as live_mod
    from tazyn_city.config import load_city
    from tazyn_city.network import build_dir, build_network
    from tazyn_city.signal_groups import build_group_map

    cfg = load_city("taza")
    d = build_dir(cfg, live_mod.ARTIFACTS)
    net_path = d / f"{cfg.slug}.net.xml"
    if not net_path.exists():
        net_path, _ = build_network(cfg, live_mod.ARTIFACTS)
    net = sumolib.net.readNet(str(net_path), withPrograms=True)
    smart = json.loads((d / "smart_junctions.json").read_text(encoding="utf-8"))
    good = [build_group_map(net, j["id"], j["sumo_id"]) for j in smart]
    bad = [replace(good[0], links=tuple(replace(x, group="NS", green="G") for x in good[0].links)), *good[1:]]
    # Whichever path the run takes (cached file or fresh build), it receives the corrupted maps.
    monkeypatch.setattr(live_mod, "load_signal_maps", lambda _d: bad)
    monkeypatch.setattr(live_mod, "build_signal_maps", lambda *_a: bad)
    live = CityLive(controller_factory=city_controller_factory)
    live.start("taza", START_H, 1, 1e6, "tazyn", "queue-weighted")
    snap = _wait(live)
    assert snap["status"] == "error" and "failed validation" in snap["error"]
    assert "conflicting links" in snap["error"]


class _RealtimeFake:
    """Stands in for a QNX controller (realtime clock); always shows red. No process."""

    closed = 0

    def advance(self, t_ms: int, readings: Any) -> tuple[str, str]:
        return "R", "R"

    def report(self) -> dict[str, Any]:
        return {
            "platform": "qnx", "clock": "realtime", "lost": None, "state": "INIT_ALL_RED", "mode": "FIXED_TIME",
            "ns": "R", "ew": "R", "plan_ns_ms": 0, "plan_ew_ms": 0, "strategy": "fixed-time",
            "recommendations": {}, "last_decision": None,
            "monitor": {"checks": 0, "violations": 0, "display_checks": 0, "display_violations": 0},
        }  # fmt: skip

    def close(self) -> None:
        _RealtimeFake.closed += 1


def test_realtime_controllers_pin_the_city_to_1x():
    """F2: a QNX (realtime) controller decides on wall-clock time; the run must not be sped up."""
    _RealtimeFake.closed = 0
    live = CityLive(controller_factory=lambda jid, strategy: _RealtimeFake())
    live.until_s = START_H * 3600 + 2
    live.start("taza", START_H, 1, 30.0, "tazyn", "fixed-time")
    t0 = time.monotonic()
    while not live.run_info.get("realtime") and live.status in ("preparing", "running"):
        assert time.monotonic() - t0 < 600
        time.sleep(0.1)
    assert live.speed == 1.0 and live.speed_locked
    with pytest.raises(ValueError, match="1x"):
        live.set_speed(30.0)
    snap = _wait(live)
    assert snap["status"] == "finished", snap["error"]
    assert "gateway-reported, not verified" in snap["frame"]["provenance"]["signals"]
    assert _RealtimeFake.closed == 5


def test_ambulance_gets_preemption_decided_by_the_controller_and_nothing_unsafe_is_shown():
    """E11 (c): a simulated ambulance asks the crossroad's controller for preemption on its way; the controller
    accepts, holds the ambulance's group green (STATE preempt=), and the request is cleared once it is past."""
    target = "junction:rn29-anoual"
    live = CityLive(controller_factory=city_controller_factory)
    live.until_s = START_H * 3600 + 420
    live.start("taza", START_H, 1, 40.0, "tazyn", "queue-weighted")
    t0 = time.monotonic()
    while live.status != "running":
        assert live.status == "preparing" and time.monotonic() - t0 < 600, live.error
        time.sleep(0.1)
    with pytest.raises(ValueError, match="not a smart crossroad"):
        live.command("ambulance", junction="junction:nowhere")
    live.command("ambulance", junction=target)
    live.speed = 1e6
    preempt_seen = set()
    while live.status == "running":
        f = live.snapshot(lite=True)["frame"]
        if f:
            preempt_seen |= {s["controller"]["preempt"] for s in f["signals"] if s["id"] == target}
        time.sleep(0.02)
    snap = live.snapshot(lite=True)
    assert snap["status"] == "finished", snap["error"]
    amb = snap["frame"]["ambulances"][0]
    assert amb["target"] == target and amb["status"] == "arrived", amb
    at_target = [r for r in amb["requests"] if r["junction"] == target]
    assert at_target and at_target[0]["verdict"] == "ACCEPTED" and at_target[0]["state"] == "cleared"
    assert {"NS", "EW"} & preempt_seen
    for s in snap["frame"]["signals"]:
        mon = s["controller"]["monitor"]
        assert mon["violations"] == 0, mon["last_violation"]


def test_commands_need_a_running_tazyn_city():
    live = CityLive(controller_factory=city_controller_factory)
    with pytest.raises(RuntimeError, match="running city"):
        live.command("advice", enabled=False)
    with pytest.raises(ValueError, match="unknown command"):
        live.command("reboot")


def test_command_queue_is_bounded():
    """Review E11 finding 9: the endpoints are unauthenticated, so waiting requests are capped (API: 429)."""
    from tazyn_city.live import COMMAND_QUEUE, CommandQueueFull

    live = CityLive(controller_factory=city_controller_factory)
    live.status, live.run_info = "running", {"signals": "tazyn"}  # no simulation thread: nothing drains the queue
    for _ in range(COMMAND_QUEUE):
        live.command("advice", enabled=False)
    with pytest.raises(CommandQueueFull):
        live.command("advice", enabled=True)


def test_unknown_crossroad_in_qnx_mapping_is_refused(monkeypatch):
    """F11: a typo must not silently fall back to the host build."""
    monkeypatch.setenv("TAZYN_CITY_QNX", "junction:mohamed-v-typo=10.0.0.5:7301")
    with pytest.raises(ValueError, match="does not have"):
        check_qnx_mapping("taza")
    monkeypatch.setenv("TAZYN_CITY_QNX", "junction:mohammed-v-bir-anzaren=10.0.0.5:7301")
    check_qnx_mapping("taza")
