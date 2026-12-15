"""Taza-only operator auth, async decisions and run-scoped incident histories."""

import asyncio
import json
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from tazyn_api.app import app
from tazyn_api.city import city_ws
from tazyn_city.incidents import History
from tazyn_city.live import CityLive

TARGET = "junction:rn29-anoual"
TOKEN = "demo-operator-only"
HEADERS = {"X-Tazyn-Operator": TOKEN}


def test_realtime_pause_rejected_without_changing_session():
    with TestClient(app) as c:
        live = app.state.live
        live.runner = SimpleNamespace(realtime=True)
        live.speed = 1.0
        try:
            path = "/api/session/speed"
            assert c.post(path, json={"speed": 5.0, "paused": True}).status_code == 409
            assert live.speed == 1.0 and not live.paused
            assert c.post(path, json={"speed": 5.0}).json() == {"speed": 1.0, "paused": False}
            live.runner.realtime = False
            assert c.post(path, json={"speed": 5.0, "paused": True}).json() == {"speed": 5.0, "paused": True}
        finally:
            live.runner = None


@pytest.mark.parametrize("shutdown", ["stop", "error"])
def test_shutdown_expires_queued_approval_without_changing_confirmed_detour(monkeypatch, shutdown):
    live = CityLive()
    live.status = "running"
    live.run_info = {"city": "taza", "signals": "tazyn"}
    live.run_id = "run:test"
    live._history = History(live.run_id)
    live.frame = {
        "t_s": 12,
        "closures": [],
        "ambulances": [
            {
                "id": "ambulance-1",
                "route_version": 2,
                "proposals": [
                    {"id": "detour:1", "status": "applied"},
                    {"id": "detour:2", "status": "pending"},
                    {"id": "detour:3", "status": "pending"},
                ],
            }
        ],
    }
    live.command(
        "detour",
        run_id=live.run_id,
        ambulance_id="ambulance-1",
        route_version=2,
        proposal_id="detour:2",
        actor="operator:taza",
        decision="approve",
    )
    queued = live.snapshot()
    if shutdown == "error":

        def fail(city):
            raise RuntimeError("Test worker error")

        monkeypatch.setattr("tazyn_city.live.load_city", fail)
        live._run("taza", 8, 1, "tazyn", "fixed-time", "test-shutdown")
        assert live.status == "error"
        assert not live._voted
    else:
        live.stop()
    live.stop()
    assert queued["frame"]["ambulances"][0]["proposals"][1]["status"] == "approved"
    history = live.history(live.run_id)
    assert [p["status"] for p in history["ambulances"][0]["proposals"]] == ["applied", "expired", "expired"]
    assert live.snapshot()["frame"]["ambulances"] == history["ambulances"]
    assert live.snapshot()["revision"] > queued["revision"]
    assert live._commands.empty()
    (event,) = history["events"]
    assert (event["actor"], event["verdict"], event["proposal_id"]) == ("operator:taza", "expired", "detour:2")


def test_city_ws_keeps_same_time_status_and_new_run():
    frames = iter([("run:a", "running"), ("run:a", "finished"), ("run:a", "finished"), ("run:b", "running")])
    sent = []

    def snapshot():
        value = next(frames, None)
        if value is None:
            raise RuntimeError("stream finished")
        return {"run_id": value[0], "status": value[1], "frame": {"t_s": 42}}

    async def send_json(snap):
        sent.append((snap["run_id"], snap["status"]))

    async def noop():
        pass

    ws = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(city=SimpleNamespace(snapshot=snapshot))),
        send_json=send_json,
        accept=noop,
        close=noop,
    )
    asyncio.run(city_ws(ws))
    assert sent == [("run:a", "running"), ("run:a", "finished"), ("run:b", "running")]


def test_approval_requires_taza_operator_and_rejects_racing_decisions_and_replay(monkeypatch):
    monkeypatch.delenv("TAZYN_OPERATOR_TOKEN", raising=False)
    from tazyn_api import policy

    monkeypatch.setattr(policy, "_policy", policy.CityPolicy())
    monkeypatch.delenv("TAZYN_OPERATORS", raising=False)
    with TestClient(app) as c:
        live = app.state.city
        live.run_info = {"city": "taza", "signals": "tazyn"}
        live.status = "running"
        live.run_id = "run:test"
        live.frame = {
            "ambulances": [
                {
                    "id": "ambulance-1",
                    "route": ["ab"],
                    "route_version": 1,
                    "proposals": [{"id": "detour:1", "status": "pending"}],
                }
            ],
            "closures": [],
        }
        body = {
            "run_id": "run:test",
            "ambulance_id": "ambulance-1",
            "route_version": 1,
            "proposal_id": "detour:1",
            "decision": "approve",
            "reason": "Only open path",
        }
        path = "/api/city/detour"
        assert c.post(path, json=body).status_code == 503
        monkeypatch.setenv("TAZYN_OPERATORS", json.dumps({"user:a": TOKEN, "user:b": "second-token"}))
        monkeypatch.setattr(policy, "_policy", policy.CityPolicy(limits=policy.Limits(max_side_wait_s=10)))
        assert c.post(path, json=body, headers=HEADERS).status_code == 409
        monkeypatch.setattr(policy, "_policy", policy.CityPolicy())
        assert c.post(path, json=body).status_code == 401
        assert c.post(path, json=body, headers={"X-Tazyn-Operator": "official-token"}).status_code == 403
        assert c.post(path, json={**body, "actor": "operator"}, headers=HEADERS).status_code == 422
        assert c.post(path, json={**body, "path": ["ab", "cd"]}, headers=HEADERS).status_code == 422
        for stale in ({"run_id": "run:other"}, {"route_version": 2}, {"proposal_id": "detour:2"}):
            assert c.post(path, json={**body, **stale}, headers=HEADERS).status_code == 409
        assert (
            c.post("/api/city/closure", json={"run_id": "run:test", "edge": "ab", "status": "closed"}).status_code
            == 401
        )
        assert c.post(path, json=body, headers=HEADERS).status_code == 200
        snap = live.snapshot()
        assert snap["frame"]["ambulances"][0]["proposals"][0]["status"] == "approved"
        assert TOKEN not in str(snap)
        assert c.post(path, json=body, headers=HEADERS).status_code == 409
        assert (
            c.post(path, json={**body, "decision": "decline"}, headers={"X-Tazyn-Operator": "second-token"}).status_code
            == 409
        )
        kind, args = live._commands.get_nowait()
        assert kind == "detour" and args["actor"] == "user:a" and TOKEN not in str(args)
        assert args["recheck"]() is None
        monkeypatch.delenv("TAZYN_OPERATORS")
        assert args["recheck"]()
        assert c.get("/api/city/history?run_id=run:other").status_code == 409


@pytest.mark.needs_controller
def test_two_ambulances_closure_approval_and_reopening_in_sumo(monkeypatch):
    """Local SUMO, host controllers, no AI or network dependency beyond the TraCI loopback."""
    from tazyn_api import policy

    monkeypatch.setattr(policy, "_policy", policy.CityPolicy())
    monkeypatch.delenv("TAZYN_CITY_QNX", raising=False)
    monkeypatch.delenv("TAZYN_OPERATORS", raising=False)
    monkeypatch.setenv("TAZYN_OPERATOR_TOKEN", TOKEN)
    with TestClient(app) as c:
        live = app.state.city
        live.until_s = 8 * 3600 + 480
        assert c.post("/api/city/start", json={"start_hour": 8, "hours": 1, "speed": 3}).status_code == 200
        run = live.run_id

        def wait_for(predicate, timeout=120):
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                snap = live.snapshot(lite=True)
                frame = snap["frame"]
                if frame and predicate(frame):
                    return frame
                assert snap["status"] in ("preparing", "running"), (snap["error"], frame and frame["ambulances"])
                time.sleep(0.03)
            pytest.fail(f"timeout waiting for city frame: {live.snapshot(lite=True)['frame']['ambulances']}")

        wait_for(lambda f: True)
        for approach in ("W", "N"):
            assert c.post("/api/city/ambulance", json={"junction": TARGET, "approach": approach}).status_code == 200

        def trip(frame):
            return next(a for a in frame["ambulances"] if a["approach"] == "N")

        frame = wait_for(lambda f: len(f["ambulances"]) == 2 and trip(f)["status"] == "driving")
        original = trip(frame)
        dest = original["route"][-1]
        # Choose a road unique to the trip approaching from the north.
        edge = original["route"][6]

        def closure(edge, status):
            response = c.post(
                "/api/city/closure", headers=HEADERS, json={"run_id": run, "edge": edge, "status": status}
            )
            assert response.status_code == 200, response.text

        closure(edge, "reported")
        frame = wait_for(lambda f: bool(f["closures"]))
        assert not trip(frame)["blocked"]
        closure(edge, "closed")
        frame = wait_for(lambda f: bool(trip(f)["proposals"]))
        current = trip(frame)
        assert current["route_version"] == 1 and current["route"] == original["route"]
        review = {"run_id": run, "ambulance_id": current["id"], "route_version": 1}
        endpoint = "/api/city/detours/review"
        assert c.post(endpoint, json=review).status_code == 401
        assert c.post(endpoint, json={**review, "free_flow_s": 1}, headers=HEADERS).status_code == 422
        incomplete = c.post(endpoint, json=review, headers=HEADERS).json()
        assert incomplete["recommended"] is None and incomplete["gaps"]
        monkeypatch.setattr(policy, "_policy", policy.CityPolicy(primary="arrival"))
        ranking = c.post(endpoint, json=review, headers=HEADERS).json()
        assert len(ranking["options"]) == 2 and ranking["gaps"]
        assert ranking["recommended"] == min(ranking["options"], key=lambda opt: opt["free_flow_s"])["id"]
        assert trip(live.snapshot(lite=True)["frame"])["route_version"] == 1
        p = current["proposals"][0]
        assert edge not in p["path"] and p["path"][-1] == dest
        body = {
            "run_id": run,
            "ambulance_id": current["id"],
            "route_version": 1,
            "proposal_id": p["id"],
            "decision": "approve",
            "reason": "Avoid confirmed closure",
        }
        response = c.post("/api/city/detour", headers=HEADERS, json=body)
        assert response.status_code == 200, response.text
        frame = wait_for(lambda f: trip(f)["route_version"] == 2 or trip(f)["routing"] == "Review required", 10)
        assert trip(frame)["route"] == p["path"]
        assert c.post(endpoint, json=review, headers=HEADERS).status_code == 409
        assert c.post("/api/city/detour", headers=HEADERS, json=body).status_code == 409
        closure(edge, "open")
        closure(dest, "closed")
        frame = wait_for(lambda f: trip(f)["routing"] == "No route found", 10)
        assert trip(frame)["free_flow_s"] is None
        assert not any(p["status"] == "pending" for p in trip(frame)["proposals"])
        closure(dest, "open")
        frame = wait_for(lambda f: trip(f)["routing"] == "Route open", 10)
        assert not trip(frame)["blocked"] and trip(frame)["route_version"] == 2
        live.speed = 1e6
        frame = wait_for(lambda f: all(a["status"] == "arrived" for a in f["ambulances"]))
        history = c.get("/api/city/history", params={"run_id": run}).json()
        assert len(history["queue_samples"]) >= 2
        assert sum(e.get("verdict") == "applied" for e in history["events"]) == 1
        assert all(e["run_id"] == run for e in history["events"])
        assert {e["ambulance_id"] for e in history["events"] if e["kind"] == "dispatch"} == {
            "ambulance-1",
            "ambulance-2",
        }
        assert any(a["requests"] for a in frame["ambulances"])
        assert all(s["controller"]["monitor"]["violations"] == 0 for s in frame["signals"])
        assert all(s["controller"]["platform"] == "host" for s in frame["signals"])
        # With pytest -s this is a machine-readable host record. Keep credentials and unrelated trips out.
        print(
            "TAZYN_HOST_RECORD "
            + json.dumps(
                {
                    "source": "Taza / SUMO / host controllers only / automated operator fixture",
                    "run_id": run,
                    "run": live.run_info,
                    "target": TARGET,
                    "reviews": [incomplete, ranking],
                    "events": history["events"],
                    "queue_samples": history["queue_samples"],
                    "events_dropped": history["events_dropped"],
                    "monitor": {s["id"]: s["controller"]["monitor"] for s in frame["signals"]},
                    "trips": [
                        {
                            k: a[k]
                            for k in ("id", "status", "approach", "route_version", "route", "requests", "arrived_s")
                        }
                        for a in frame["ambulances"]
                    ],
                }
            )
        )
