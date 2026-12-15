"""Device hub: every crossroad has a signal slot and a camera slot; devices display or count, never decide."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tazyn_api.devices import SEEN_S, CameraObservation, DeviceHub, DeviceReport, TooFast
from tazyn_tabletop.bridge import HOLD_ALL_RED_S
from tazyn_tabletop.node_logic import BARRIER_TIMEOUT_MS, WATCHDOG_MS, Logic

J = [
    {"id": "junction:a", "name": "A x B", "x": 100.0, "y": 200.0},
    {"id": "junction:c", "name": "C", "x": 900.0, "y": 0.0},
]


class World:
    def __init__(self) -> None:
        self.t = 0.0
        self.ns, self.ew, self.status, self.speed = "G", "R", "running", 1.0
        self.vehicles: list[list[Any]] = []

    def clock(self) -> float:
        return self.t

    def snapshot(self, lite: bool = False) -> dict[str, Any]:
        frame: dict[str, Any] = {
            "t_s": int(self.t),
            "clock": "08:00:00",
            "signals": [
                {
                    "id": "junction:a",
                    "controlled_by": "tazyn",
                    "controller": {
                        "platform": "host",
                        "mode": "ADAPTIVE",
                        "state": "X",
                        "lost": False,
                        "ns": self.ns,
                        "ew": self.ew,
                    },
                }
            ],
        }
        if not lite:
            frame["vehicles"] = self.vehicles
        return {"status": self.status, "speed": self.speed, "frame": frame}


@pytest.fixture
def world():
    return World()


@pytest.fixture
def hub(world):
    return DeviceHub(world.snapshot, lambda: J, clock=world.clock)


def sig(hub, i=0):
    return hub.state()["signals"][i]


def advance(world, hub, seconds, step=0.25):
    for _ in range(int(seconds / step)):
        world.t += step
        hub.tick()


def test_every_crossroad_has_a_signal_and_a_camera_slot_not_connected_by_default(hub):
    s = hub.state()
    assert [d["id"] for d in s["signals"]] == ["signal:a", "signal:c"]
    assert [d["id"] for d in s["cameras"]] == ["camera:a", "camera:c"]
    assert s["summary"]["signals_connected"] == 0 and s["summary"]["signals_total"] == 2
    assert s["summary"]["cameras_connected"] == 0 and s["summary"]["cameras_total"] == 2
    assert all(d["mode"] == "none" and not d["connected"] for d in s["signals"] + s["cameras"])


def test_simulated_signal_device_follows_the_controller_through_all_red(world, hub):
    hub.simulate("signal:a", True)
    hub._stop.set()  # drive ticks by hand
    advance(world, hub, 1.0)
    assert sig(hub)["connected"] and sig(hub)["shown"] == "RR"  # re-sync hold
    advance(world, hub, HOLD_ALL_RED_S)
    assert sig(hub)["shown"] == "GR" and sig(hub)["hardware"] == "simulated"
    world.ns = "Y"
    advance(world, hub, 0.5)
    assert sig(hub)["shown"] == "YR"


def test_cut_link_shows_not_connected_and_the_node_flashes_red_by_itself(world, hub):
    hub.simulate("signal:a", True)
    hub._stop.set()
    advance(world, hub, HOLD_ALL_RED_S + 1)
    assert sig(hub)["shown"] == "GR"
    hub.simulate("signal:a", True, link_cut=True)
    advance(world, hub, WATCHDOG_MS / 1000 + 0.5)
    d = sig(hub)
    assert not d["connected"] and d["shown"] == "FF" and d["link"] == "lost"
    hub.simulate("signal:a", True, link_cut=False)
    advance(world, hub, 0.5)
    assert sig(hub)["connected"] and sig(hub)["shown"] == "RR"  # back through all red, never straight to green


def test_simulated_device_on_a_crossroad_without_tazyn_controller_flashes(world, hub):
    hub.simulate("signal:c", True)  # junction:c is not in the frame
    hub._stop.set()
    advance(world, hub, 1.0)
    assert sig(hub, 1)["shown"] == "FF" and sig(hub, 1)["commanded"] == "FF"


def test_http_pull_device_gets_protocol_lines_that_a_node_accepts(world, hub):
    node = Logic()
    for _ in range(int((HOLD_ALL_RED_S + 1) / 0.25)):
        world.t += 0.25
        out = hub.command("signal:a", "raspberry-pi", node.last_seq)
        assert node.handle(out["line"], int(world.t * 1000)) is None  # never refused
    assert node.shown == ("G", "R")
    d = sig(hub)
    assert d["connected"] and d["hardware"] == "raspberry-pi" and d["transport"] == "http-pull"
    world.t += SEEN_S + 1
    assert not sig(hub)["connected"]  # stopped polling


def test_usb_bridge_report_marks_the_device_connected_until_it_goes_quiet(world, hub):
    hub.report("signal:a", DeviceReport(hardware="esp32", transport="usb-serial", shown="GR", link="ok", errors=0))
    d = sig(hub)
    assert d["connected"] and d["hardware"] == "esp32" and d["shown"] == "GR"
    world.t += SEEN_S + 0.5
    assert not sig(hub)["connected"] and sig(hub)["mode"] == "external"


def test_usb_barrier_telemetry_matches_a_fresh_run_and_is_display_only(world):
    frame = world.snapshot()
    frame["run_id"] = "run:1"
    frame["frame"]["signals"][0]["controller"]["platform"] = "qnx"
    hub = DeviceHub(lambda **_: frame, lambda: J, clock=world.clock)
    barrier = {
        "run_id": "run:1",
        "command": "down",
        "state": "closed",
        "edge": "104390873",
        "reported": "down",
        "ack_seq": 150,
    }
    hub.report("signal:a", DeviceReport.model_validate({"transport": "usb-serial", "link": "ok", "barrier": barrier}))
    assert sig(hub)["barrier"] == barrier
    assert sig(hub)["controller_platform"] == "qnx"
    assert "barrier" not in sig(hub, 1)
    assert sig(hub)["commanded"] == ""
    frame["run_id"] = "run:2"
    assert "barrier" not in sig(hub)
    frame["run_id"] = "run:1"
    frame["frame"]["signals"][0]["controller"]["lost"] = True
    assert "controller_platform" not in sig(hub)
    world.t += BARRIER_TIMEOUT_MS / 1000 + 0.2
    assert sig(hub)["connected"] and "barrier" not in sig(hub)


def test_usb_reports_cannot_claim_unmatched_acknowledgements_or_override_the_source():
    barrier = {
        "run_id": "run:1",
        "command": "down",
        "state": "closed",
        "edge": "104390873",
        "reported": "down",
        "ack_seq": 150,
    }
    request = {"transport": "usb-serial", "link": "ok", "barrier": barrier}
    for changes in (
        {"transport": "http-pull"},
        {"controller_platform": "qnx"},
        {"link": "lost"},
        {"barrier": {**barrier, "state": "parked"}},
        {"barrier": {**barrier, "reported": "up"}},
        {"barrier": {**barrier, "ack_seq": -5}},
    ):
        with pytest.raises(ValueError):
            DeviceReport.model_validate({**request, **changes})


def test_simulated_camera_counts_vehicles_near_its_crossroad(world, hub):
    world.vehicles = [
        ["v1", 110.0, 205.0, 30.0, 90.0, "c", -1],
        ["v2", 95.0, 190.0, 0.0, 0.0, "b", -1],
        ["far", 500.0, 500.0, 40.0, 0.0, "c", -1],
    ]
    hub.simulate("camera:a", True)
    cam = hub.state()["cameras"][0]
    assert cam["connected"] and cam["observation"]["source"] == "simulated"
    assert cam["observation"]["counts"]["car"] == 1 and cam["observation"]["counts"]["bus"] == 1
    assert cam["observation"]["total"] == 2 and cam["observation"]["stopped"] == 1
    assert len(cam["detections"]) == 2


def test_live_camera_observation_is_counts_only_and_expires(world, hub):
    hub.observe(
        "camera:a", CameraObservation(counts={"car": 4, "truck": 1}, stopped=2, confidence=0.8, hardware="raspberry-pi")
    )
    cam = hub.state()["cameras"][0]
    assert cam["connected"] and cam["observation"] == {
        "counts": {"car": 4, "truck": 1},
        "total": 5,
        "stopped": 2,
        "confidence": 0.8,
        "source": "reported",
    }
    world.t += 10
    assert not hub.state()["cameras"][0]["connected"]


def test_wrong_kind_or_unknown_device_is_rejected(hub):
    with pytest.raises(KeyError):
        hub.command("camera:a", "pc")
    with pytest.raises(KeyError):
        hub.observe("signal:a", CameraObservation())
    with pytest.raises(KeyError):
        hub.simulate("signal:nowhere", True)


def test_routes_validate_input(monkeypatch):
    from tazyn_api import app as app_module

    monkeypatch.setattr(app_module, "smart_junctions", lambda: J)
    with TestClient(app_module.app) as c:
        assert c.get("/api/devices").json()["summary"]["signals_total"] == 2
        assert c.post("/api/devices/signal:nowhere/simulate", json={"on": True}).status_code == 404
        assert c.post("/api/devices/camera:a/observation", json={"counts": {"car": 1}, "image": "x"}).status_code == 422
        assert c.post("/api/devices/camera:a/observation", json={"counts": {"tank": 1}}).status_code == 422
        assert c.post("/api/devices/signal:a/report", json={"shown": "GG; drop"}).status_code == 422
        assert c.post("/api/devices/signal:a/command", json={"hardware": "toaster"}).status_code == 422
        assert c.get("/api/devices/signal:a/command").status_code == 405  # state-changing: POST only
        r = c.post("/api/devices/signal:a/command", json={"hardware": "pc"})
        assert r.status_code == 200 and r.headers["cache-control"] == "no-store" and r.json()["line"].startswith("A ")
        assert c.post("/api/devices/signal:a/simulate", json={"on": True}).status_code == 409  # external connected
        assert c.post("/api/devices/camera:c/simulate", json={"on": True}).status_code == 200
        assert c.post("/api/devices/signal:c/simulate", json={"on": True}).status_code == 200
        assert c.post("/api/devices/signal:c/command", json={"hardware": "pc"}).status_code == 409  # simulated slot
        assert c.post("/api/devices/signal:c/report", json={"shown": "GR"}).status_code == 409
        assert c.post("/api/devices/camera:a/simulate", json={"on": True}).status_code == 200
        assert c.get("/api/devices").json()["cameras"][0]["connected"] is True


def pull(world, hub, node, seconds, step=0.25, device="signal:a"):
    """Poll like a real node for `seconds`; return every pair the node showed."""
    seen = []
    for _ in range(int(seconds / step)):
        world.t += step
        ms = int(world.t * 1000)
        node.handle(hub.command(device, "raspberry-pi", node.last_seq)["line"], ms)
        seen.append("FF" if node.shown is None or not node.link_ok(ms) else node.shown[0] + node.shown[1])
    return seen


def test_http_pull_device_that_went_silent_comes_back_through_all_red_never_straight_to_green(world, hub):
    node = Logic()
    assert pull(world, hub, node, HOLD_ALL_RED_S + 1)[-1] == "GR"
    world.t += 30  # the device was silent: its watchdog fired, it is flashing red
    assert not node.link_ok(int(world.t * 1000))
    seen = pull(world, hub, node, HOLD_ALL_RED_S + 1)
    assert seen[0] == "FF" and seen[1] == "RR" and seen[-1] == "GR"
    assert seen.index("GR") * 0.25 >= HOLD_ALL_RED_S - 0.25  # a full all-red before any green


def test_two_clients_polling_one_slot_never_get_a_green_to_red_jump_or_a_stale_green(world, hub):
    a, b = Logic(), Logic()
    pull(world, hub, a, HOLD_ALL_RED_S + 1)
    shown = set()
    for i in range(40):  # the controller changes while two clients share the slot
        world.t += 0.125
        world.ns = "GYR"[min(2, i // 14)]
        node = a if i % 2 == 0 else b
        ms = int(world.t * 1000)
        node.handle(hub.command("signal:a", "pc", node.last_seq)["line"], ms)
        if node.shown is not None and node.link_ok(ms):
            shown.add(node.shown)
    assert shown <= {("G", "R"), ("R", "R"), ("F", "F")} and ("Y", "R") not in shown
    assert a.shown in (None, ("R", "R"), ("F", "F")) and b.shown in (None, ("R", "R"), ("F", "F"))  # no stale green


def test_polling_too_fast_is_refused(world, hub):
    hub.command("signal:a", "pc")
    world.t += 0.01
    with pytest.raises(TooFast):
        hub.command("signal:a", "pc")


def test_report_before_command_and_mode_switches_recover(world, hub):
    hub.report("signal:a", DeviceReport(hardware="pc", transport="http-pull", shown="FF", link="lost"))
    world.t += 0.25
    assert hub.command("signal:a", "pc")["line"].startswith("A ")
    hub.report("signal:a", DeviceReport(hardware="esp32", transport="usb-serial", shown="GR", link="ok"))
    assert sig(hub)["transport"] == "usb-serial" and sig(hub)["commanded"] == ""
    world.t += 0.25
    assert hub.command("signal:a", "pc")["ns"] == "F"  # a fresh relay: flashing red, then all red


def test_self_reported_conflicting_aspects_raise_an_alarm_flag(world, hub):
    hub.report("signal:a", DeviceReport(hardware="other", shown="GG", link="ok"))
    assert sig(hub)["conflict"] is True
    hub.report("signal:a", DeviceReport(hardware="other", shown="GR", link="ok"))
    assert sig(hub)["conflict"] is False


def test_a_resync_while_the_device_shows_green_goes_through_flashing_red_not_straight_to_red(world, hub):
    node = Logic()
    assert pull(world, hub, node, HOLD_ALL_RED_S + 1.5)[-1] == "GR"
    world.t += 0.25
    out = hub.command("signal:a", "raspberry-pi", after=1)  # wrong `after`: out of step
    assert (out["ns"], out["ew"]) == ("F", "F") and "re-sync" in out["reason"]
    node.handle(out["line"], int(world.t * 1000))
    seen = pull(world, hub, node, HOLD_ALL_RED_S + 1)
    assert seen[0] == "RR" and "GR" in seen and seen.index("GR") * 0.25 >= HOLD_ALL_RED_S - 0.25
