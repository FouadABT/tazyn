"""A trace is read-only evidence, even when a live simulator is present."""

import pytest
from fastapi.testclient import TestClient

from tazyn_api import replay
from tazyn_api.app import app


@pytest.fixture(autouse=True)
def reset_cache():
    replay.replay_data.cache_clear()
    yield
    replay.replay_data.cache_clear()


def test_replay_preserves_green_before_request_and_clearance():
    with TestClient(app) as client:
        response = client.get("/api/city/replay")
        assert client.post("/api/city/replay").status_code == 405
    assert response.status_code == 200
    trace = response.json()
    assert trace["source"] == replay.SOURCE
    rows = trace["samples"]
    assert rows and all(set(row) == {"clock", "t_s", "signals", "ambulances"} for row in rows)
    signals = [row["signals"]["junction:rn29-anoual"] for row in rows]
    first = next(i for i, signal in enumerate(signals) if signal["last_emergency"])
    assert first > 0
    assert signals[first - 1]["state"] == signals[first]["state"] == "EW_GREEN"
    assert signals[first]["last_emergency"]["verdict"] == "ACCEPTED"
    assert signals[first]["platform"] == "qnx"
    assert any((s["last_emergency"] or {}).get("cmd") == "EMERG_CLEAR" for s in signals)


@pytest.mark.parametrize("content", [None, "", "corrupt", "{}"])
def test_broken_recording_is_unavailable(tmp_path, monkeypatch, content):
    monkeypatch.setattr(replay, "repo_root", lambda: tmp_path)
    monkeypatch.setattr(replay, "SOURCE", "recording.jsonl")
    if content is not None:
        (tmp_path / replay.SOURCE).write_text(content, encoding="utf-8")
    with TestClient(app) as client:
        assert client.get("/api/city/replay").status_code == 503
