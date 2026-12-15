"""Exercise the RN29 recording script with an in-memory city, board and advancing clock."""

import importlib
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

drill = importlib.import_module("edge.qnx-tests.record_tabletop")
PORT = 18004
RUN = "run:tabletop"
JUNCTION = "junction:rn29-anoual"
EDGE = "104390873"
DISPATCH = ("/api/city/ambulance", {"junction": JUNCTION, "approach": "W"})
CLOSE = ("/api/city/closure", {"edge": EDGE, "run_id": RUN, "status": "closed"})
REOPEN = ("/api/city/closure", {"edge": EDGE, "run_id": RUN, "status": "open"})
CREDENTIAL = "fixture-only-operator"


class Lab:
    def __init__(self, out: Path) -> None:
        self.out = out
        self.now = 0.0
        self.writes: list[tuple[str, dict[str, Any]]] = []
        self.trip = {
            "id": "ambulance-2",
            "target": JUNCTION,
            "status": "driving",
            "approach": "W",
            "remaining": ["upstream", EDGE, "exit"],
            "route_version": 1,
            "routing": "Route open",
        }
        self.frame = {
            "clock": "08:00:00",
            "t_s": 28800,
            "closures": [],
            "ambulances": [{**self.trip, "id": "ambulance-1", "status": "arrived", "remaining": []}],
            "signals": [
                {
                    "id": name,
                    "controlled_by": "tazyn",
                    "controller": {
                        "platform": "qnx",
                        "mode": "ADAPTIVE",
                        "lost": None,
                        "monitor": {"violations": 0},
                    },
                }
                for name in [JUNCTION, "junction:a", "junction:b", "junction:c", "junction:d"]
            ],
        }
        self.city = {"run_id": RUN, "run": {"realtime": True}, "speed": 1, "status": "running", "frame": self.frame}
        self.barrier = {
            "run_id": RUN,
            "edge": "",
            "command": "up",
            "reported": "up",
            "state": "clear",
            "ack_seq": None,
        }
        self.device = {
            "junction_id": JUNCTION,
            "connected": True,
            "mode": "external",
            "hardware": "esp32",
            "transport": "usb-serial",
            "controller_platform": "qnx",
            "link": "ok",
            "conflict": False,
            "barrier": self.barrier,
        }
        self.fault = ""

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds
        assert self.now < 90  # every simulated wait must terminate
        self.frame.update(t_s=28800 + int(self.now), clock=f"08:00:{int(self.now):02}")
        if self.writes[-1] == CLOSE:
            if self.fault == "interrupt":
                raise KeyboardInterrupt
            if self.fault == "lost":
                self.device["link"] = "lost"
            if self.fault == "run changed":
                self.city["run_id"] = "run:new"

    def connect(self, host: str, port: int, timeout: float) -> SimpleNamespace:
        assert host == "127.0.0.1" and port == PORT and timeout > 0
        return SimpleNamespace(
            request=self.request,
            getresponse=lambda: SimpleNamespace(status=200, read=lambda: json.dumps(self.response).encode()),
            close=lambda: None,
        )

    def request(self, method: str, path: str, data: str | None, headers: dict[str, str]) -> None:
        expected = CREDENTIAL if path == "/api/city/closure" else None
        assert headers.get("X-Tazyn-Operator") == expected
        if method == "GET":
            assert path in ("/api/city/state?lite=true", "/api/devices")
            self.response = self.city if path.startswith("/api/city/") else {"signals": [self.device]}
            return
        assert method == "POST" and data
        body = json.loads(data)
        self.writes.append((path, body))
        self.response = {"queued": path.split("/")[-1]}
        if path == "/api/city/ambulance":
            self.frame["ambulances"].append(self.trip)
            return
        assert path == "/api/city/closure"
        closing = body["status"] == "closed"
        position = "down" if closing else "up"
        self.frame["closures"] = [{"edge": EDGE, "status": body["status"], "affected": [self.trip["id"]]}]
        self.barrier.update(
            edge=EDGE if closing else "",
            state="closed" if closing else "clear",
            command=position,
            reported="up" if closing and self.fault == "no down report" else position,
        )
        if closing and self.fault == "lost response":
            raise ConnectionError("closure response lost")

    def run(self) -> None:
        drill.demo(PORT, self.out)


@pytest.fixture
def lab(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Lab:
    fake = Lab(tmp_path / "tabletop.jsonl")
    monkeypatch.setattr(drill, "time", fake)
    monkeypatch.setattr(drill, "http", SimpleNamespace(client=SimpleNamespace(HTTPConnection=fake.connect)))
    monkeypatch.setenv("TAZYN_OPERATOR_TOKEN", CREDENTIAL)
    return fake


@pytest.mark.parametrize(
    "reject",
    [
        lambda x: x.city.update(status="finished"),
        lambda x: x.city.update(speed=2),
        lambda x: x.city["run"].update(realtime=False),
        lambda x: x.frame["ambulances"][0].update(status="driving"),
        lambda x: x.frame["closures"].append({"edge": "other", "status": "reported"}),
        lambda x: x.frame["signals"].pop(),
        lambda x: x.frame["signals"][-1]["controller"].update(platform="host"),
        lambda x: x.frame["signals"][-1]["controller"].update(mode="FALLBACK"),
        lambda x: x.frame["signals"][-1]["controller"].update(lost="timeout"),
        lambda x: x.device.update(mode="simulated"),
        lambda x: x.device.update(hardware="other"),
        lambda x: x.device.update(transport="http-pull"),
        lambda x: x.device.update(connected=False),
        lambda x: x.device.update(conflict=True),
        lambda x: x.device.update(link="lost"),
        lambda x: x.device.update(controller_platform="host"),
        lambda x: x.device.pop("barrier"),
        lambda x: x.barrier.update(run_id="run:older"),
        lambda x: x.barrier.update(state="parked"),
        lambda x: x.barrier.update(reported="down"),
    ],
)
def test_preflight_blocks_all_writes_and_evidence(lab, reject):
    reject(lab)
    with pytest.raises(RuntimeError):
        lab.run()
    assert lab.writes == []
    assert not lab.out.exists()


def test_missing_operator_credential_blocks_dispatch(lab, monkeypatch):
    monkeypatch.delenv("TAZYN_OPERATOR_TOKEN")
    with pytest.raises(RuntimeError, match="credential"):
        lab.run()
    assert lab.writes == []


def test_dispatch_close_and_reopen_record_same_run_in_order(lab, capsys):
    lab.run()
    assert lab.writes == [DISPATCH, CLOSE, REOPEN]
    text = lab.out.read_text(encoding="utf-8")
    assert CREDENTIAL not in text + capsys.readouterr().out
    rows = [json.loads(line) for line in text.splitlines()]
    assert all(row["run"] == RUN and len(row["monitors"]) == 5 for row in rows)
    assert rows[0]["board"]["barrier"]["reported"] == "up"
    assert any(
        row["closures"] == [{"edge": EDGE, "status": "closed", "affected": ["ambulance-2"]}]
        and row["board"]["barrier"]["reported"] == "down"
        for row in rows[1:-1]
    )
    assert rows[-1]["closures"][0]["status"] == "open"
    assert rows[-1]["board"]["barrier"]["reported"] == "up"


@pytest.mark.parametrize(
    "change",
    [
        {"remaining": []},
        {"remaining": [EDGE, "next"]},
        {"remaining": ["current", "other"]},
        {"target": "junction:other"},
        {"approach": "E"},
        {"status": "arrived"},
        {"id": "ambulance-1"},
    ],
)
def test_no_closure_unless_a_new_active_west_trip_has_the_target_road_ahead(lab, change):
    lab.trip.update(change)
    with pytest.raises(RuntimeError, match="No matching trip"):
        lab.run()
    assert lab.writes == [DISPATCH]


@pytest.mark.parametrize(
    ("phase", "board", "city"),
    [
        ("closed", {"state": "parked"}, {}),
        ("closed", {"edge": "other"}, {}),
        ("closed", {"command": "up"}, {}),
        ("closed", {}, {"edge": "other"}),
        ("closed", {}, {"status": "reported"}),
        ("closed", {}, {"affected": ["ambulance-1"]}),
        ("open", {"command": "down"}, {}),
        ("open", {"reported": "down"}, {}),
        ("open", {"state": "parked"}, {}),
        ("open", {}, {"status": "closed"}),
    ],
)
def test_unmatched_city_and_board_readings_cannot_pass(lab, monkeypatch, phase, board, city):
    request = lab.request

    def inconsistent(method, path, data, headers):
        request(method, path, data, headers)
        if path == "/api/city/closure" and json.loads(data)["status"] == phase:
            lab.barrier.update(board)
            lab.frame["closures"][0].update(city)

    monkeypatch.setattr(lab, "request", inconsistent)
    with pytest.raises(RuntimeError, match="settings unconfirmed"):
        lab.run()
    assert lab.writes == [DISPATCH, CLOSE, REOPEN]


@pytest.mark.parametrize(
    ("fault", "error"),
    [
        ("interrupt", KeyboardInterrupt),
        ("lost response", ConnectionError),
        ("lost", RuntimeError),
        ("run changed", RuntimeError),
        ("no down report", RuntimeError),
    ],
)
def test_cleanup_reopens_the_original_run_even_when_confirmation_fails(lab, fault, error):
    lab.fault = fault
    with pytest.raises(error):
        lab.run()
    assert lab.writes == [DISPATCH, CLOSE, REOPEN]
