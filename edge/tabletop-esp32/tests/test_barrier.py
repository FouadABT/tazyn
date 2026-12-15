"""Serial and city doubles only. No board, live API or controller is used."""

import json
from types import SimpleNamespace

import pytest

from tazyn_tabletop import __main__ as cli
from tazyn_tabletop.barrier import Barrier
from tazyn_tabletop.bridge import Bridge
from tazyn_tabletop.node_logic import BARRIER_TIMEOUT_MS, WATCHDOG_MS, Logic

JUNCTION = "junction:rn29-anoual"
EDGE = "104390873"


class Cable:
    def __init__(self, data: bytes = b""):
        self.data = data
        self.sent: list[str] = []
        self.closed = False

    def read_available(self):
        data, self.data = self.data, b""
        return data

    def write(self, data):
        self.sent.append(data.decode().strip())
        return len(data)

    def close(self):
        self.closed = True


@pytest.fixture
def model():
    closure = {"edge": EDGE, "status": "closed", "affected": ["ambulance-1"]}
    frame = {
        "t_s": 10,
        "signals": [
            {
                "id": JUNCTION,
                "controlled_by": "tazyn",
                "controller": {"ns": "G", "ew": "R", "platform": "qnx", "mode": "ADAPTIVE"},
            }
        ],
        "ambulances": [{"target": JUNCTION, "id": "ambulance-1", "status": "driving"}],
        "closures": [closure],
    }
    snap = {"run_id": "run:demo", "status": "running", "speed": 1.0, "frame": frame}
    m = SimpleNamespace(closure=closure, frame=frame, snap=snap, port=Cable(), t=0.0, logs=[])
    m.bridge = Bridge(lambda: m.snap, m.port, JUNCTION, clock=lambda: m.t, wall_ms=lambda: 500, record=m.logs.append)
    return m


def test_no_servo_without_opt_in(model):
    model.bridge.step()
    assert model.port.sent == ["A 500 R R"]


def test_closure_must_be_confirmed_for_a_trip_to_this_junction(model):
    b = model.bridge
    b.barrier = Barrier()
    model.closure["status"] = "reported"
    b.step()
    assert model.port.sent[-1] == "B 500 up"
    model.closure["status"] = "closed"
    model.frame["ambulances"][0]["target"] = "junction:other"
    b.step()
    assert model.port.sent[-1] == "B 501 up"
    model.frame["ambulances"][0]["target"] = JUNCTION
    b.step()
    assert model.port.sent[-1] == "B 502 down"
    model.closure["affected"] = []  # a detour was taken
    b.step()
    assert model.port.sent[-1] == "B 503 down"
    model.closure["status"] = "open"
    b.step()
    assert model.port.sent[-1] == "B 504 up"
    model.closure["status"] = "closed"
    b.step()
    assert model.port.sent[-1] == "B 505 up"  # a different closure with no affected trip
    assert [line for line in model.port.sent if line.startswith("A ")] == [f"A {n} R R" for n in range(500, 506)]


def test_edge_binding_cross_run_and_multiple_closures(model):
    b = model.bridge
    model.frame["closures"].append({**model.closure, "edge": "other"})
    b.barrier = Barrier()
    b.step()
    model.closure["status"] = "open"
    b.step()
    assert model.port.sent[-1].endswith(" down")
    model.snap["run_id"] = "run:new"
    model.frame["ambulances"].clear()
    b.step()
    assert model.port.sent[-1].endswith(" up")
    b.barrier = Barrier(EDGE)
    b.step()
    assert model.port.sent[-1].endswith(" up")
    model.closure["status"] = "closed"
    b.step()
    assert model.port.sent[-1].endswith(" down")
    b.close()
    assert model.port.sent[-2:] == ["A 505 F F", "B 505 up"]


@pytest.mark.parametrize("fault", ["stale", "lost", "missing", "unreachable", "malformed", "no run", "speed"])
def test_stale_or_incomplete_evidence_parks_the_model_only(model, fault):
    b = model.bridge
    b.barrier = Barrier()
    b.step()
    if fault == "stale":
        model.t = 3
    elif fault == "lost":
        model.frame["signals"][0]["controller"]["lost"] = True
    elif fault == "missing":
        model.frame.pop("closures")
    elif fault == "unreachable":
        model.snap = None
    elif fault == "malformed":
        model.closure["affected"] = ["ambulance-1", {}]
    elif fault == "no run":
        model.snap.pop("run_id")
    else:
        model.snap["speed"] = 2
    b.step()
    assert model.port.sent[-1] == "B 501 up"
    assert model.logs[-1]["barrier_state"] == "parked"
    assert model.port.sent[-2].endswith("R R" if fault in ("missing", "malformed", "no run") else "F F")


def test_matching_bseq_ack_and_independent_watchdogs(model):
    b, node = model.bridge, Logic()
    b.barrier = Barrier()
    b.step()
    for line in model.port.sent:
        assert node.handle(line, 0) is None
    assert node.barrier_position(0) == "down"
    model.port.data = (node.status(0) + "\n").encode()
    b.step()
    assert model.logs[-1]["kind"] == "node" and model.logs[-1]["platform"] == "qnx"
    assert model.logs[-1]["barrier"]["ack_seq"] == 500
    assert b.take_status() and not b.take_status()
    model.closure["status"] = "open"
    b.step()
    assert b.barrier_report()["ack_seq"] is None
    node.handle("B 600 down", 500)
    assert not node.link_ok(WATCHDOG_MS + 1)  # B never feeds A
    node.handle("A 602 R G", BARRIER_TIMEOUT_MS + 501)
    assert node.barrier_position(BARRIER_TIMEOUT_MS + 501) == "up"
    assert "bseq=None" in node.status(BARRIER_TIMEOUT_MS + 501)
    assert node.handle("B 600 down", 3000).startswith("E stale")
    assert node.barrier_position(3000) == "up"


def test_legacy_status_is_a_report_only_and_never_reused(model):
    b = model.bridge
    b.barrier = Barrier()
    model.port.data = b"S seq=500 link=ok shown=RR barrier=down errors=0\n"
    b.step()
    assert b.barrier_report()["reported"] == "down"
    assert b.barrier_report()["ack_seq"] is None
    model.t += 1.1
    assert not b.take_status()
    b.resync()
    assert not b.node_status


@pytest.mark.parametrize(
    "data",
    [
        b"H tazyn-tabletop 1\r\n",
        b"S seq=None link=lost shown=FF barrier=up errors=0\n",
        b"S seq=500 link=ok shown=RR barrier=down errors=0 bseq=500\n",
    ],
)
def test_recognizes_tabletop_passively(data):
    cable = Cable(data)
    assert cli.verify_node(cable) and not cable.sent


@pytest.mark.parametrize("flag", ["--barrier", "--barrier-edge=104390873", "--verify-node"])
def test_unrecognized_board_never_receives_a_write(monkeypatch, flag):
    cable = Cable(b"unrelated serial device\nS seq=500 link=ok\n")
    monkeypatch.setattr(cli, "SerialPort", lambda _: cable)
    clock = iter([0.0, 0.1, 5.0])
    monkeypatch.setattr(cli, "time", SimpleNamespace(monotonic=lambda: next(clock), sleep=lambda _: None))
    with pytest.raises(SystemExit, match="No TAZYN"):
        cli.main(["--api", "http://127.0.0.1:18004", "--port", "fake", flag])
    assert cable.closed and not cable.sent


def test_windows_cli_uses_same_loopback_city_and_reports_model_status(monkeypatch):
    requests = []

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def read(self, _):
            return b"{}"

    def capture(req, timeout):
        requests.append(req)
        return Response()

    monkeypatch.setattr(cli, "opener", lambda: SimpleNamespace(open=capture))
    api = "http://127.0.0.1:18004"
    cli.make_fetch(api)()
    cli.make_reporter(api, JUNCTION, "esp32")("S seq=1 link=ok shown=GR errors=0", {"command": "up"})
    assert requests[0] == api + "/api/city/state?lite=true"
    assert requests[1].full_url == api + "/api/devices/signal:rn29-anoual/report"
    assert json.loads(requests[1].data)["barrier"] == {"command": "up"}


@pytest.mark.parametrize(
    ("flags", "expected"),
    [
        (["--barrier"], [(0.0, 0), (0.4, 4), (1.8, 18)]),
        (["--barrier-edge=104390873"], [(0.0, 0), (0.4, 4), (1.8, 18)]),
        ([], [(0.0, 0), (1.0, 4), (2.0, 18)]),
    ],
)
def test_cli_heartbeat_throttles_bursts_and_never_replays_serial_samples(model, monkeypatch, flags, expected):
    posted = []
    model.port.data = b"H tazyn-tabletop 1\n"

    def fetch():
        tick = round(model.t * 10)
        if tick in (0, 1, 4, 18):  # burst, then a gap spanning multiple barrier heartbeat intervals
            model.port.data = f"S seq={tick} link=ok shown=RR barrier=down errors=0\n".encode()
        model.frame["t_s"] = 10 + int(model.t)
        return model.snap

    def sleep(seconds):
        assert seconds == 0.1
        model.t = round(model.t + seconds, 1)
        if model.t > 2.3:
            raise KeyboardInterrupt

    def report(status, sample):
        assert bool(sample) == bool(flags)
        posted.append((model.t, int(status.split()[1].split("=")[1])))

    monkeypatch.setattr(cli, "SerialPort", lambda _: model.port)
    clock = SimpleNamespace(monotonic=lambda: model.t, sleep=sleep, strftime=lambda _: "08:00:00")
    monkeypatch.setattr(cli, "time", clock)
    monkeypatch.setattr(cli, "Bridge", lambda **kwargs: Bridge(clock=lambda: model.t, **kwargs))
    monkeypatch.setattr(cli, "make_fetch", lambda *_: fetch)
    monkeypatch.setattr(cli, "make_reporter", lambda *_: report)
    assert cli.main(["--port", "fake", "--junction", JUNCTION, "--period", "0.1", *flags]) == 0
    assert posted == expected
