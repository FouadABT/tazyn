"""Offline boundary checks. A demo export must never turn on a lab gateway."""

import json
from pathlib import Path
from typing import Any

import pytest

from tools import export_public_demo as demo


def sample() -> dict[str, Any]:
    return {
        "run_id": "internal",
        "error": "internal",
        "run": {"city": "taza", "realtime": False, "internal": "internal"},
        "frame": {
            "t_s": demo.START,
            "vehicles": [["example", 1, 2, 30, 0, "c", -1]],
            "signals": [{"controller": {"platform": "host", "ns": "R"}} for _ in range(5)],
            "ambulances": [{"id": "example", "proposals": [{"reason": "internal"}]}],
            "events": [{"actor": "internal"}],
        },
    }


def test_projection_keeps_geometry_and_removes_operator_context() -> None:
    source = sample()
    result = demo.project(source)
    assert result["run_id"] == "run:taza-public-host"
    assert result["speed"] == 1 and result["revision"] == 1
    assert result["frame"]["vehicles"] == source["frame"]["vehicles"]
    assert result["frame"]["signals"] == source["frame"]["signals"]
    assert result["frame"]["ambulances"] == [{"id": "example"}]
    assert "internal" not in json.dumps(result)


def test_projection_rejects_missing_or_non_host_controllers() -> None:
    source = sample()
    source["frame"]["signals"][0]["controller"]["platform"] = "qnx"
    with pytest.raises(ValueError, match="host"):
        demo.project(source)
    source["frame"]["signals"].pop(0)
    with pytest.raises(ValueError, match="host"):
        demo.project(source)


def test_gateway_configuration_cannot_redirect_host_export(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TAZYN_CITY_QNX", f"{demo.RN29}=127.0.0.1:7301")
    calls = []

    def host(config: Path) -> None:
        calls.append(config)
        raise FileNotFoundError("No host controller")

    monkeypatch.setattr(demo, "open_host_controller", host)
    with pytest.raises(FileNotFoundError, match="host controller"):
        demo.host_only(demo.RN29, "queue-weighted")
    assert calls == [demo.ROOT / demo.CITY_CONTROLLER_CONFIG]


def test_skipped_sample_cancels_private_recording(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    class Recording:
        stopped = False

        def start(self, *args: Any) -> None:
            pass

        def snapshot(self) -> dict[str, Any]:
            row = sample()
            row["status"] = "running"
            row["frame"]["t_s"] += 1
            return row

        def stop(self) -> None:
            self.stopped = True

    live = Recording()
    monkeypatch.setattr(demo, "CityLive", lambda controller_factory: live)
    with pytest.raises(RuntimeError, match="Missed"):
        demo.record(tmp_path)
    assert live.stopped


def test_partial_cached_demand_is_rebuilt_privately(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(demo, "ROOT", tmp_path)
    source = tmp_path / "artifacts" / "city" / "taza"
    (source / "run3-h08-09").mkdir(parents=True)
    for name in ("taza.net.xml", "smart_junctions.json", "run3-h08-09/h08.rou.xml"):
        (source / name).touch()
    target = demo.prepare(tmp_path / "isolated")
    assert (target / "taza.net.xml").is_file()
    assert not (target / "run3-h08-09").exists()
    assert (source / "run3-h08-09/h08.rou.xml").is_file()
