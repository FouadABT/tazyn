"""PC bridge: only the TAZYN controller's current decision reaches the model, and only through a legal display
sequence; everything else is flashing red (or all red while re-syncing)."""

from __future__ import annotations

import copy
from typing import Any

import pytest

from tazyn_tabletop.bridge import HOLD_ALL_RED_S, Bridge, FrameWatch, aspects_for, legal_successor

J = "junction:test-cross"


def snap(ns="G", ew="R", t_s=100, **over: Any) -> dict[str, Any]:
    s: dict[str, Any] = {
        "status": "running",
        "speed": 1.0,
        "run": {"signals": "tazyn"},
        "frame": {
            "t_s": t_s,
            "signals": [
                {
                    "id": J,
                    "controlled_by": "tazyn",
                    "controller": {
                        "platform": "host",
                        "mode": "ADAPTIVE",
                        "state": "NS_GREEN",
                        "lost": False,
                        "ns": ns,
                        "ew": ew,
                    },
                }
            ],
        },
    }
    s.update(over)
    return s


# ------------------------------------------------------------------ aspects_for


def test_mirrors_the_controller_decision():
    d = aspects_for(snap("G", "R"), J)
    assert d.pair == ("G", "R")
    assert "TAZYN controller" in d.reason


@pytest.mark.parametrize(
    ("mutate", "why"),
    [
        (lambda s: s.update(status="finished"), "finished"),
        (lambda s: s.update(status="idle", frame=None), "idle"),
        (lambda s: s.update(speed=30.0), "real-time"),
        (lambda s: s["frame"]["signals"][0].update(controlled_by="sumo", controller=None), "SUMO"),
        (lambda s: s["frame"]["signals"][0]["controller"].update(lost=True), "lost"),
        (lambda s: s["frame"]["signals"][0]["controller"].update(state="FAULT_ALL_RED", ns="R", ew="R"), "FAULT"),
        (lambda s: s["frame"]["signals"][0]["controller"].update(ns="G", ew="G"), "invalid"),
        (lambda s: s["frame"]["signals"][0]["controller"].update(ns="?"), "invalid"),
        (lambda s: s["frame"].update(signals=[]), "not in this run"),
    ],
)
def test_anything_but_a_current_controller_decision_is_flashing_red(mutate, why):
    s = copy.deepcopy(snap())
    mutate(s)
    d = aspects_for(s, J)
    assert d.pair == ("F", "F")
    assert why in d.reason


# ------------------------------------------------------------------ display sequence


@pytest.mark.parametrize(
    ("prev", "new", "ok"),
    [
        (("G", "R"), ("G", "R"), True),
        (("G", "R"), ("Y", "R"), True),
        (("Y", "R"), ("R", "R"), True),
        (("R", "R"), ("R", "G"), True),
        (("R", "R"), ("G", "R"), True),
        (("G", "R"), ("R", "R"), False),  # skipped yellow
        (("Y", "R"), ("R", "G"), False),  # skipped all red
        (("G", "R"), ("R", "G"), False),  # skipped yellow and all red
        (("R", "R"), ("Y", "R"), False),  # yellow out of red
        (("R", "Y"), ("R", "G"), False),  # back from yellow to green
    ],
)
def test_legal_successor(prev, new, ok):
    assert legal_successor(prev, new) is ok


# ------------------------------------------------------------------ bridge loop


class FakePort:
    def __init__(self) -> None:
        self.sent: list[str] = []
        self.rx = b""

    def write(self, data: bytes) -> int:
        self.sent.append(data.decode("ascii").strip())
        return len(data)

    def read_available(self) -> bytes:
        out, self.rx = self.rx, b""
        return out


class Clock:
    def __init__(self) -> None:
        self.t = 0.0

    def __call__(self) -> float:
        return self.t


class Feed:
    def __init__(self) -> None:
        self.next: Any = snap()

    def __call__(self):
        if isinstance(self.next, Exception):
            raise self.next
        return self.next


def make_bridge():
    port, clock, feed = FakePort(), Clock(), Feed()
    b = Bridge(fetch=feed, port=port, junction_id=J, clock=clock, wall_ms=lambda: 1000)
    return b, port, clock, feed


def run(b, clock, feed, ns, ew, t_s, wall):
    feed.next = snap(ns, ew, t_s=t_s)
    clock.t = wall
    return b.step()


def synced(b, clock, feed):
    """Start the bridge and let the start-up all-red hold pass; the model then shows RR."""
    run(b, clock, feed, "R", "R", 0, 0.0)
    d = run(b, clock, feed, "R", "R", HOLD_ALL_RED_S, HOLD_ALL_RED_S)
    assert d.pair == ("R", "R")


def test_start_holds_all_red_then_follows_a_normal_cycle():
    b, port, clock, feed = make_bridge()
    assert run(b, clock, feed, "G", "R", 0, 0.0).pair == ("R", "R")  # start-up: all red while re-syncing
    assert run(b, clock, feed, "G", "R", 1, 1.0).pair == ("R", "R")
    t = HOLD_ALL_RED_S
    for ns, ew in [("G", "R"), ("Y", "R"), ("R", "R"), ("R", "G"), ("R", "Y"), ("R", "R"), ("G", "R")]:
        t += 1.0
        assert run(b, clock, feed, ns, ew, t, t).pair == (ns, ew)
    seqs = [int(line.split()[1]) for line in port.sent]
    assert seqs == sorted(set(seqs))  # strictly increasing


def test_after_resync_waits_in_all_red_until_the_display_can_be_followed():
    b, _, clock, feed = make_bridge()
    run(b, clock, feed, "Y", "R", 0, 0.0)
    d = run(b, clock, feed, "Y", "R", HOLD_ALL_RED_S, HOLD_ALL_RED_S)
    assert d.pair == ("R", "R")  # cannot enter yellow out of red: keep all red, do not flash
    assert run(b, clock, feed, "R", "R", HOLD_ALL_RED_S + 1, HOLD_ALL_RED_S + 1).pair == ("R", "R")
    assert run(b, clock, feed, "R", "G", HOLD_ALL_RED_S + 2, HOLD_ALL_RED_S + 2).pair == ("R", "G")


def test_a_skipped_yellow_on_the_model_flashes_red():
    b, _, clock, feed = make_bridge()
    synced(b, clock, feed)
    run(b, clock, feed, "G", "R", 3, 3.0)
    d = run(b, clock, feed, "R", "G", 4, 4.0)  # missed Y and RR between two samples
    assert d.pair == ("F", "F") and "skip" in d.reason
    assert run(b, clock, feed, "R", "G", 5, 5.0).pair == ("R", "R")  # then re-sync through all red


def test_city_clock_catching_up_flashes_red():
    b, _, clock, feed = make_bridge()
    synced(b, clock, feed)
    run(b, clock, feed, "G", "R", 3, 3.0)
    d = run(b, clock, feed, "G", "R", 9, 3.25)  # 6 city seconds in 0.25 s of wall time
    assert d.pair == ("F", "F") and "jumped" in d.reason


def test_frozen_city_clock_flashes_red():
    b, _, clock, feed = make_bridge()
    synced(b, clock, feed)
    run(b, clock, feed, "G", "R", 3, 3.0)
    assert run(b, clock, feed, "G", "R", 3, 4.0).pair == ("G", "R")
    d = run(b, clock, feed, "G", "R", 3, 5.5)
    assert d.pair == ("F", "F") and "stopped" in d.reason


def test_api_unreachable_or_malformed_payload_flashes_red():
    b, port, clock, feed = make_bridge()
    synced(b, clock, feed)
    feed.next = ConnectionError("refused")
    assert b.step().pair == ("F", "F")
    for bad in (["not", "a", "dict"], {"status": "running", "speed": "fast"}, {"status": "running", "frame": 7}):
        feed.next = bad
        d = b.step()
        assert d.pair == ("F", "F"), bad
    assert port.sent[-1].endswith(" F F")


def test_frame_watch():
    w = FrameWatch(stale_s=2.0, jump_slack_s=1.0)
    assert w.problem(1, 0.0) is None
    assert w.problem(1, 1.9) is None
    assert w.problem(2, 3.0) is None
    assert "stopped" in w.problem(2, 5.1)
    assert "jumped" in w.problem(10, 5.2)
    assert "backwards" in w.problem(0, 5.3)


def test_node_errors_and_status_are_read_and_bounded():
    b, port, clock, feed = make_bridge()
    port.rx = b"S seq=5 link=ok shown=GR barrier=up errors=0\nE conflicting aspects GG\npartial"
    run(b, clock, feed, "R", "R", 0, 0.0)
    assert b.node_status.startswith("S seq=5")
    assert list(b.node_errors) == ["conflicting aspects GG"]
    port.rx = b"E x\n" * 500
    b.step()
    assert len(b.node_errors) == 50


def test_close_commands_flashing_red_and_record_logs_commands():
    rec: list[dict] = []
    b, port, clock, feed = make_bridge()
    b.record = rec.append
    run(b, clock, feed, "R", "R", 0, 0.0)
    b.close()
    assert port.sent[-1].endswith(" F F")
    assert [r["ns"] for r in rec] == ["R", "F"]


def test_resync_after_reconnect_goes_through_all_red():
    b, _, clock, feed = make_bridge()
    synced(b, clock, feed)
    assert run(b, clock, feed, "G", "R", 3, 3.0).pair == ("G", "R")
    b.resync()  # node unplugged and rebooted
    assert run(b, clock, feed, "G", "R", 4, 4.0).pair == ("R", "R")
