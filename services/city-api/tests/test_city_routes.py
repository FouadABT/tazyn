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
