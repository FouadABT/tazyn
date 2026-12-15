"""Exercise the read-only timing endpoint without starting a city run or opening any controller connection."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tazyn_api.city import router
from tazyn_api.qnx_timing import MAX_BYTES
from tazyn_city.config import load_city

URL = "/api/city/qnx-timing"
ENV = "TAZYN_QNX_TIMING_FILE"
JUNCTIONS = [j.id for j in load_city("taza").smart_junction]
STATS = (
    "STATS v=1 available=true platform=qnx period_us=50000 budget_us=25000 samples=4 misses=1 "
    "late_min_us=12 late_max_us=29000 late_mean_us=8828 hist=0:1:0:0:1:0:2"
)
UNAVAILABLE = {"status": "unavailable", "observed_at": None, "age_s": None, "stale_after_s": 15, "controllers": {}}


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


@pytest.fixture
def snapshot(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "observation.json"
    monkeypatch.setenv(ENV, str(path))
    return path


def write(path: Path, rows: dict[str, object], age: int = 1) -> None:
    observed = datetime.now(UTC) - timedelta(seconds=age)
    sample = {"observed_at": observed.isoformat().replace("+00:00", "Z"), "controllers": rows}
    path.write_text(json.dumps(sample), encoding="utf-8")


def test_five_controllers_and_observer_freshness(client: TestClient, snapshot: Path) -> None:
    write(snapshot, dict.fromkeys(JUNCTIONS, STATS))
    response = client.get(URL)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert client.post(URL).status_code == 405
    result = response.json()
    assert result["status"] == "fresh" and 0 <= result["age_s"] < result["stale_after_s"]
    assert set(result["controllers"]) == set(JUNCTIONS)
    assert result["controllers"][JUNCTIONS[0]] == {
        "samples": 4,
        "misses": 1,
        "period_us": 50000,
        "budget_us": 25000,
        "late_min_us": 12,
        "late_max_us": 29000,
        "late_mean_us": 8828,
        "hist": [0, 1, 0, 0, 1, 0, 2],
    }
    # A freshly written file with an old observation must not look live.
    write(snapshot, {JUNCTIONS[0]: STATS}, age=16)
    stale = client.get(URL).json()
    assert stale["status"] == "stale" and stale["age_s"] >= 16
    assert list(stale["controllers"]) == [JUNCTIONS[0]]
    write(snapshot, {JUNCTIONS[0]: STATS}, age=-120)
    assert client.get(URL).json() == UNAVAILABLE


@pytest.mark.parametrize(
    "invalid",
    [
        None,
        "STATE v=1",
        STATS.replace("v=1", "v=2"),
        STATS.replace("platform=qnx", "platform=host"),
        STATS.replace("available=true", "available=false"),
        STATS.replace("misses=1", "misses=5"),
        STATS.replace("samples=4", "samples=5"),
        STATS.replace("late_min_us=12", "late_min_us=-1"),
        STATS.replace("late_mean_us=8828", "late_mean_us=59000"),
        STATS.split(" hist")[0],
        STATS + " samples=4",
    ],
)
def test_partial_capture_does_not_fill_in_missing_rows(client: TestClient, snapshot: Path, invalid: object) -> None:
    write(snapshot, {JUNCTIONS[0]: STATS, JUNCTIONS[1]: invalid, "junction:other": STATS})
    response = client.get(URL).json()
    assert response["status"] == "fresh"
    assert list(response["controllers"]) == [JUNCTIONS[0]]
    write(snapshot, {JUNCTIONS[0]: invalid})
    assert client.get(URL).json() == UNAVAILABLE


def test_missing_or_invalid_file_is_optional(
    client: TestClient, snapshot: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert client.get(URL).json() == UNAVAILABLE
    for payload in [b"{", b"{}", b"\xff", b" " * (MAX_BYTES + 1), b'{"observed_at":"2026-12-14","controllers":{}}']:
        snapshot.write_bytes(payload)
        assert client.get(URL).json() == UNAVAILABLE
    write(snapshot, {JUNCTIONS[0]: STATS})
    monkeypatch.chdir(snapshot.parent)
    monkeypatch.setenv(ENV, snapshot.name)
    assert client.get(URL).json() == UNAVAILABLE
    monkeypatch.delenv(ENV)
    assert client.get(URL).json() == UNAVAILABLE
