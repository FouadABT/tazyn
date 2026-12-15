import time

import pytest
from fastapi.testclient import TestClient

from tazyn_api.app import app


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def test_health_and_meta(client):
    h = client.get("/api/health").json()
    assert h["qnx_controller_connected"] is False
    m = client.get("/api/meta").json()
    assert "simulated" in m["data_policy"].lower()


def test_scenarios_listed(client):
    ids = {s["id"] for s in client.get("/api/scenarios").json()}
    assert "s2-unequal-demand" in ids


def test_unknown_scenario_404(client):
    assert client.post("/api/session/start", json={"scenario_id": "nope"}).status_code == 404


def test_inject_without_session_conflict(client):
    r = client.post("/api/session/inject", json={"kind": "optimizer_offline"})
    assert r.status_code == 409


@pytest.mark.needs_controller
def test_live_session_streams_frames_with_provenance(client):
    if not client.get("/api/health").json()["host_controller_available"]:
        pytest.skip("BLOCKED: host controller binary not built")
    assert (
        client.post(
            "/api/session/start", json={"scenario_id": "s1-balanced", "strategy": "queue-weighted", "speed": 50}
        ).status_code
        == 200
    )
    with client.websocket_connect("/ws/telemetry") as ws:
        frames = [ws.receive_json() for _ in range(5)]
    f = frames[-1]
    assert f["source"]["data"] == "simulation"
    assert f["source"]["controller"] == "host-controller"
    assert f["signal"]["state"]
    r = client.post("/api/session/inject", json={"kind": "invalid_recommendation", "invalid_kind": "green_too_long"})
    assert r.status_code == 200
    assert r.json()["last_decision"]["verdict"] == "REJECTED"
    time.sleep(0.2)
    with client.websocket_connect("/ws/telemetry") as ws:
        ws.receive_json()
        assert client.post("/api/session/stop").status_code == 200
        # Older frames may already be buffered between the server and this subscriber.
        while True:
            update = ws.receive_json()
            if "stopped" in update:
                assert update == {"stopped": True}
                break
