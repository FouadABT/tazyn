"""Provider routing and guardrails without network access or credentials."""

import pytest

from tazyn_agents import inference as ai

EVIDENCE = [{"specialist": "Traffic", "source": "test", "detail": "Three cars."}]


def test_network_failure_keeps_specialists_and_evidence_local(monkeypatch):
    calls, steps = [], []
    monkeypatch.setattr(ai, "cloud_configured", lambda: True)

    def cloud(system, prompt, tokens):
        calls.append("cloud")
        raise ai.Unavailable

    def local(system, prompt, model, tokens):
        assert "Three cars." in prompt
        calls.append("local")
        return "Review the queue.", "test"

    monkeypatch.setattr(ai, "cloud_complete", cloud)
    monkeypatch.setattr(ai, "local_complete", local)
    result = ai.investigate("What happened?", "planner", EVIDENCE, False, steps.append)
    assert calls == ["cloud", "local", "local", "local"]
    assert len(result["specialists"]) == 2 and result["provider"] == "local"
    assert any("locally" in s for s in steps)
    calls.clear()
    ai.investigate("What happened?", "planner", EVIDENCE, True, steps.append)
    assert calls == ["local"] * 3


def test_explicit_refusal_is_terminal(monkeypatch):
    monkeypatch.setattr(ai, "cloud_configured", lambda: True)

    def refuse(*args):
        raise ai.Refusal

    monkeypatch.setattr(ai, "cloud_complete", refuse)
    monkeypatch.setattr(ai, "local_complete", lambda *a: pytest.fail("must not retry a refusal"))
    with pytest.raises(ai.Refusal):
        ai.investigate("Test refusal", "planner", EVIDENCE, False, lambda _: None)


def test_cloud_interrupt_after_first_specialist_keeps_the_existing_contribution(monkeypatch):
    calls = []

    def cloud(system, prompt, tokens):
        calls.append("cloud")
        if len(calls) == 1:
            return "Assess the nearby junction.", "cloud-test"
        raise ai.Unavailable

    def local(system, prompt, model, tokens):
        calls.append("local")
        assert "Three cars." in prompt
        if len(calls) == 4:
            assert "Assess the nearby junction." in prompt and "Inspect the side street." in prompt
        return "Inspect the side street.", "local-test"

    monkeypatch.setattr(ai, "cloud_configured", lambda: True)
    monkeypatch.setattr(ai, "cloud_complete", cloud)
    monkeypatch.setattr(ai, "local_complete", local)
    result = ai.investigate("Explain the queue", "engineer", EVIDENCE, False, lambda _: None)
    assert calls == ["cloud", "cloud", "local", "local"]
    assert result["provider"] == "local" and result["specialists"][0]["source"] == "cloud · cloud-test"


def test_local_unavailable_never_produces_an_ai_answer(monkeypatch):
    def offline(*a):
        raise ConnectionError

    monkeypatch.setattr(ai, "_local", offline)
    monkeypatch.setattr(ai, "cloud_complete", lambda *a: pytest.fail("local mode must stay offline"))
    assert not ai.local_status()[0]
    with pytest.raises(ai.Unavailable):
        ai.investigate("What happened?", "engineer", EVIDENCE, True, lambda _: None)


def test_empty_model_list_has_no_inference_provider(monkeypatch):
    monkeypatch.setattr(ai, "_local", lambda path: {"data": []})
    assert not ai.local_status()[0]
    monkeypatch.delenv("TAZYN_LOCAL_AI_MODEL", raising=False)
    monkeypatch.setattr(ai, "_local", lambda path: {"data": [{"id": "ready-test"}]})
    assert ai.local_status() == (True, "ready-test")


def test_worker_credentials_are_not_inherited(monkeypatch):
    for key in (
        "TAZYN_CITY_QNX",
        "TAZYN_OPERATOR_TOKEN",
        "TAZYN_OPERATORS",
        "TAZYN_OFFICIAL_TOKEN",
        "ANTHROPIC_API_KEY",
        "HTTP_PROXY",
        "TAZYN_CONTROLLER_BIN",
        "PYTHONPATH",
        "TAZYN_REPO_ROOT",
    ):
        monkeypatch.setenv(key, "restricted")
    assert "restricted" not in ai.child_environment().values()


@pytest.mark.parametrize(
    "endpoint",
    ["http://127.0.0.1.evil.example", "https://localhost", "http://localhost@localhost", "http://[::1]/v1?key=value"],
)
def test_local_endpoints_reject_redirectable_addresses(endpoint, monkeypatch):
    monkeypatch.setenv("TAZYN_LOCAL_AI_URL", endpoint)
    with pytest.raises(ai.Unavailable):
        ai._local("models")


def test_local_completion_and_decline(monkeypatch):
    def response(path, payload):
        assert path == "chat/completions" and "tools" not in payload and payload["stream"] is False
        return {"choices": [{"message": {"content": "Traffic unknown."}}], "model": "cpu"}

    monkeypatch.setattr(ai, "_local", response)
    assert ai.local_complete("system", "prompt", "test", 40) == ("Traffic unknown.", "cpu")
    monkeypatch.setattr(ai, "_local", lambda *a: {"choices": [{"message": {"refusal": "Declined"}}]})
    with pytest.raises(ai.Refusal):
        ai.local_complete("system", "prompt", "test", 40)
