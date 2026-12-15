"""Local-only API and model contract checks. No calls to AI providers or a QNX target."""

import json
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tazyn_agents import inference
from tazyn_api import evidence, experiments, intelligence, policy
from tazyn_api.city_compare import run_variant
from tazyn_api.experiments import Experiment
from tazyn_api.policy import CityPolicy, rank_options


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(policy, "_POLICY_FILE", tmp_path / "policy.json")
    monkeypatch.setattr(policy, "_policy", None)
    monkeypatch.setattr(experiments, "ARTIFACTS", tmp_path)
    monkeypatch.setenv("TAZYN_AGENT_ASKS_PER_HOUR", "10")
    app = FastAPI()
    app.include_router(intelligence.router, prefix="")
    app.state.city = SimpleNamespace(snapshot=lambda lite: {"frame": None, "status": "idle"})
    app.state.advisories = []
    app.state.advisory_seq = 0
    with TestClient(app, base_url="http://testserver/api/intelligence/") as api:
        yield api


def test_policy_evidence_and_limits():
    options = {
        "one": {"city_wait_veh_h": 2, "trips_completed": 30},
        "two": {"city_wait_veh_h": 3, "trips_completed": 40},
    }
    outcome = rank_options(options, CityPolicy())
    assert outcome["recommended"] == "one" and outcome["gaps"] and outcome["next_test"]
    assert rank_options(options, CityPolicy(primary="trips"))["recommended"] == "two"
    assert rank_options(options, CityPolicy(primary="side_streets"))["recommended"] is None
    blocked = rank_options(options, CityPolicy(limits={"max_side_wait_s": 45}))
    assert sorted(blocked["blocked"]) == ["one", "two"] and blocked["recommended"] is None
    options["one"]["invalid"] = ["closed"]
    assert rank_options(options, CityPolicy())["recommended"] == "two"
    assert rank_options({"a": {}, "b": {"city_wait_veh_h": 0}}, CityPolicy())["recommended"] is None


def test_pinned_replay_does_not_override_a_request_to_compare_timing():
    question = intelligence.Question(question="Compare fixed and adaptive timing in Taza.", event_id="replay:e11c")
    assert intelligence._should_compare(question)
    assert not intelligence._priority_compare(question.question, question.event_id)
    assert intelligence._priority_compare("Compare with and without priority.", None)


def test_comparison_language_cannot_reverse_measured_outcomes(monkeypatch):
    result = {
        "kind": "priority",
        "id": "case",
        "status": "done",
        "ranking": {"blocked": {}, "gaps": [], "reason": "Modeled test."},
        "result": {
            "scope": "Test",
            "window": "7 to 8",
            "runs": {
                "without-priority": {"ambulance_crossing_s": 40, "city_wait_veh_h": 3},
                "with-priority": {"ambulance_crossing_s": 48, "city_wait_veh_h": 2},
            },
        },
    }
    facts = evidence.comparison_evidence(result)
    monkeypatch.setattr(inference, "local_complete", lambda *a: ("A. Invented 200 percent improvement.", "test"))
    answer = inference.investigate("How did crossing time change?", "planner", facts, True, lambda _: None)
    assert "8 seconds later" in answer["answer"] and "Invented" not in str(answer)
    monkeypatch.setattr(inference, "local_complete", lambda *a: ("Z", "test"))
    with pytest.raises(inference.Unavailable):
        inference.investigate("How did crossing time change?", "planner", facts, True, lambda _: None)


def test_route_time_estimate_never_overrides_an_eligibility_rule():
    options = {
        "blocked": {"free_flow_s": 15, "invalid": ["closed"]},
        "north": {"free_flow_s": 22},
        "south": {"free_flow_s": 30},
    }
    outcome = rank_options(options, CityPolicy(primary="arrival"))
    assert outcome["recommended"] == "north" and outcome["gaps"] and "without traffic" in outcome["reason"]
    assert rank_options(options, CityPolicy())["recommended"] is None
    assert rank_options(options, CityPolicy(primary="arrival", limits={"min_trips": 10}))["recommended"] is None


def test_authentication_and_reload(client, monkeypatch):
    monkeypatch.setenv("TAZYN_OFFICIAL_TOKEN", "test-official")
    monkeypatch.setattr(inference, "local_status", lambda: (False, "test"))
    body = {"primary": "trips", "secondary": ["wait"], "limits": {"min_trips": 0}}
    assert client.put("policy", json=body).status_code == 403
    assert client.put("policy", json=body, headers={"X-Tazyn-Operator": "test-official"}).status_code == 403
    assert client.put("policy", json=body, headers={"X-Tazyn-Official": "test-official"}).is_success
    monkeypatch.setattr(policy, "_policy", None)
    assert client.get("status").json()["policy"]["primary"] == "trips"
    assert "test-official" not in policy._POLICY_FILE.read_text()


def test_monitor_uses_recent_samples_only():
    frame = {
        "t_s": 30,
        "clock": "00:00:30",
        "signals": [{"id": "j", "queue": 5}],
        "queue_samples": [{"t_s": 6 * i, "queues": {"j": i}} for i in range(6)],
    }
    snap = {"frame": frame, "status": "running"}
    fc = evidence.monitor(snap)["forecast"]
    assert fc["queue_now"] == 5 and fc["queue_in_60s"] == 15
    frame["t_s"] = 60
    assert evidence.monitor(snap)["forecast"] is None


def test_idle_question_requires_observations_before_inference(client, monkeypatch):
    monkeypatch.setattr(inference, "investigate", lambda *args: pytest.fail("No evidence to interpret"))
    response = client.post("ask", json={"mode": "local", "question": "What happened at RN29?"})
    assert response.status_code == 409
    assert "No city readings" in response.json()["detail"]


def test_ask_pinned_replay_and_save_once(client, monkeypatch):
    def local(system, prompt, model, tokens):
        assert "07:02:22" in prompt and "07:02:49" in prompt
        assert "5 junctions" in prompt and "unknown" in prompt
        return "The ambulance passed.", "test"

    monkeypatch.setattr(inference, "local_complete", local)
    response = client.post("ask", json={"question": "What happened?", "mode": "local", "event_id": "replay:e11c"})
    assert response.status_code == 202
    path = "jobs/" + response.json()["id"]
    for _ in range(200):
        job = client.get(path).json()
        if job["status"] != "running":
            break
        time.sleep(0.005)
    assert job["status"] == "done" and job["provider"] == "local" and len(job["specialists"]) == 2
    assert not client.app.state.advisories
    assert client.post(path + "/advisory").json()["id"] == client.post(path + "/advisory").json()["id"]
    assert len(client.app.state.advisories) == 1


def test_run_variant_rejects_qnx_before_launch(monkeypatch):
    monkeypatch.setenv("TAZYN_CITY_QNX", "junction:test=localhost:1111")
    with pytest.raises(RuntimeError, match="TAZYN_CITY_QNX"):
        run_variant("taza", 7, 1, "tazyn", "fixed-time")


def test_status_recovers_only_a_completed_host_report(client, monkeypatch, tmp_path):
    monkeypatch.setattr(inference, "local_status", lambda: (False, "test"))
    directory = tmp_path / "intelligence" / "comparisons"
    directory.mkdir(parents=True)
    result = {
        "city": "taza",
        "modeled": True,
        "generated_utc": "2026-12-08T00:00:00Z",
        "runs": {
            "fixed-time": {"platforms": ["host"], "city_wait_veh_h": 2},
            "adaptive": {"platforms": ["host"], "city_wait_veh_h": 1},
        },
    }
    row = {"id": "c" * 32, "status": "done", "spec": {}, "kind": "timing", "result": result}
    (directory / f"{row['id']}.json").write_text(json.dumps(row), encoding="utf-8")
    (directory / f"{'b' * 32}.json").write_text("incomplete", encoding="utf-8")
    assert client.get("status").json()["latest_comparison"] == row["id"]
    actual = client.get("comparisons/" + row["id"]).json()
    assert actual["archived"] and actual["ranking"]["recommended"] == "adaptive"


def test_isolated_comparison_deduplicates_and_reranks(client, monkeypatch):
    calls = []

    def run(spec, cancelled):
        calls.append(spec)
        return {
            "runs": {
                "fixed-time": {"city_wait_veh_h": 2, "trips_completed": 40},
                "adaptive": {"city_wait_veh_h": 1, "trips_completed": 36},
            }
        }

    monkeypatch.setattr(experiments, "isolated_run", run)
    first = client.post("comparisons", json={"request_id": "a"}).json()
    second = client.post("comparisons", json={"request_id": "a"}).json()
    assert first["id"] == second["id"]
    assert client.post("comparisons", json={"request_id": "a", "start_hour": 9}).status_code == 409
    for _ in range(100):
        result = client.get("comparisons/" + first["id"]).json()
        if result["status"] == "done":
            break
        time.sleep(0.01)
    assert result["ranking"]["recommended"] == "adaptive"
    policy.save_policy(CityPolicy(primary="trips"))
    assert client.get("comparisons/" + first["id"]).json()["ranking"]["recommended"] == "fixed-time"
    assert len(calls) == 1
    assert client.post("comparisons", json={"start_hour": 23, "hours": 2}).status_code == 422
    assert client.post("comparisons", json={"gateway": "localhost"}).status_code == 422


@pytest.mark.needs_controller
def test_private_host_priority_comparison(monkeypatch):
    monkeypatch.setenv("TAZYN_CITY_QNX", "junction:test=localhost:1111")
    result = experiments.isolated_run(Experiment(kind="priority", duration_s=240))
    baseline, priority = result["runs"].values()
    assert baseline["platforms"] == priority["platforms"] == ["host"]
    assert baseline["ambulance"]["route"] == priority["ambulance"]["route"]
    assert baseline["ambulance_crossing_s"] is not None and priority["ambulance_crossing_s"] is not None
    assert all(not row["monitor_violations"] for row in result["runs"].values())


def test_cancel_running_and_queued_jobs(client, monkeypatch):
    running = threading.Event()
    release = threading.Event()
    calls = []

    def run(spec, cancelled):
        calls.append(spec)
        running.set()
        release.wait(5)
        assert cancelled.is_set()
        raise InterruptedError

    monkeypatch.setattr(experiments, "isolated_run", run)
    first = client.post("comparisons", json={"request_id": "a"}).json()
    assert running.wait(3)
    next_job = client.post("comparisons", json={"request_id": "b"}).json()
    for row in (first, next_job):
        path = f"comparisons/{row['id']}"
        assert client.post(path + "/cancel").json()["status"] == "cancelled"
        assert client.get(path).json()["result"] is None
    release.set()
    client.app.state.intelligence.experiments.pool.shutdown(wait=True)
    assert len(calls) == 1
