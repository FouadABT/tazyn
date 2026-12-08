"""City twin routes: validation and provenance (the full network build is tested in packages/city-twin)."""

from fastapi.testclient import TestClient

from tazyn_api.app import app


def test_city_start_rejects_runs_past_midnight_and_unknown_city():
    with TestClient(app) as c:
        assert c.post("/api/city/start", json={"start_hour": 20, "hours": 6}).status_code == 422
        assert c.post("/api/city/start", json={"city": "atlantis"}).status_code == 404
        assert c.post("/api/city/speed", json={"speed": 500}).status_code == 422


def test_city_state_is_idle_before_any_run():
    with TestClient(app) as c:
        s = c.get("/api/city/state").json()
        assert s["status"] == "idle" and s["frame"] is None


def test_city_live_provenance_labels_real_and_simulated_parts():
    from tazyn_city.live import PROVENANCE

    assert PROVENANCE["map"].startswith("real")
    assert PROVENANCE["traffic"].startswith("simulated")
    assert "none" in PROVENANCE["field_equipment"]


def test_foreign_host_header_is_rejected():
    """DNS-rebinding guard: the unauthenticated API answers only to local Host headers."""
    with TestClient(app) as c:
        assert c.get("/api/health", headers={"host": "evil.example"}).status_code == 400
        assert c.get("/api/health").status_code == 200


def test_advisories_have_unique_ids_and_a_fixed_author_vocabulary():
    with TestClient(app) as c:
        body = {"title": "Test note", "detail": "detail text", "category": "general"}
        ids = [c.post("/api/city/advisories", json=body).json()["id"] for _ in range(55)]
        assert len(set(ids)) == 55 and len(c.get("/api/city/advisories").json()) == 50
        assert c.post("/api/city/advisories", json={**body, "author": "mayor"}).status_code == 422
        assert c.post("/api/city/advisories", json={**body, "category": "signals"}).status_code == 422


def test_agent_routes_expose_presence_of_credentials_only_and_validate_roles(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "placeholder-not-a-key")
    with TestClient(app) as c:
        info = c.get("/api/agents").json()
        assert "placeholder" not in str(info) and info["credentials"].startswith("configured")
        assert info["limits"]["concurrent"] == 2
        assert c.post("/api/agents/ask", json={"question": "hello there", "role": "root"}).status_code == 422
        assert c.get("/api/agents/job/999999").status_code == 404


def test_city_start_validates_signal_mode_and_strategy():
    with TestClient(app) as c:
        assert c.post("/api/city/start", json={"signals": "ai"}).status_code == 422  # only tazyn | sumo
        assert c.post("/api/city/start", json={"strategy": "magic"}).status_code == 422


def test_qnx_gateway_mapping_is_strict(monkeypatch):
    import pytest

    from tazyn_api.city import qnx_gateways

    monkeypatch.setenv("TAZYN_CITY_QNX", "junction:a=10.0.0.5:7301, junction:b=10.0.0.5:7302")
    assert qnx_gateways() == {"junction:a": "10.0.0.5:7301", "junction:b": "10.0.0.5:7302"}
    monkeypatch.setenv("TAZYN_CITY_QNX", "")
    assert qnx_gateways() == {}
    for bad in ("a=10.0.0.5:7301", "junction:a=10.0.0.5", "junction:a"):
        monkeypatch.setenv("TAZYN_CITY_QNX", bad)
        with pytest.raises(ValueError):
            qnx_gateways()


def test_city_signals_provenance_never_calls_a_host_build_qnx():
    from tazyn_city.live import _signals_provenance

    host = _signals_provenance([{"platform": "host"}] * 5)
    assert "QNX" not in host.replace("(not QNX)", "") and "5 smart crossroads" in host
    mixed = _signals_provenance([{"platform": "qnx"}, {"platform": "host"}])
    assert "QNX target (gateway-reported, not verified)" in mixed and "host build (not QNX)" in mixed
