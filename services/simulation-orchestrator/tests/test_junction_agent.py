"""JunctionAgent (ADR-0012): one city crossroad = TAZYN controller + advisory optimizer + independent monitor."""

from __future__ import annotations

from dataclasses import dataclass

import pytest

from tazyn_orchestrator import JunctionAgent, open_host_controller
from tazyn_orchestrator.paths import repo_root

CONFIG = repo_root() / "edge/qnx-controller/config/demo_intersection.conf"
pytestmark = pytest.mark.needs_controller


@dataclass(frozen=True)
class R:
    queue: int | None
    rate_vph: float | None
    confidence: float


def _agent(strategy: str = "queue-weighted") -> JunctionAgent:
    return JunctionAgent("junction:test", open_host_controller(CONFIG), CONFIG, strategy, step_ms=1000)


def test_controller_decides_and_monitor_sees_no_violation():
    a = _agent()
    seen = set()
    try:
        for k in range(1, 241):  # 4 simulated minutes, 1 s steps; heavy N-S demand, light E-W
            readings = {"N": R(12, 700.0, 0.95), "S": R(8, 500.0, 0.95), "E": R(1, 60.0, 0.95)}
            ns, ew = a.advance(k * 1000, readings)
            assert ns in "GYR" and ew in "GYR" and len(ns) == len(ew) == 1
            assert not (ns == "G" and ew == "G")
            seen.add((ns, ew))
        rep = a.report()
    finally:
        a.close()
    assert {("G", "R"), ("R", "G"), ("Y", "R"), ("R", "Y"), ("R", "R")} <= seen  # full cycle incl. all-red
    assert rep["monitor"]["violations"] == 0 and rep["monitor"]["checks"] == 240
    assert rep["recommendations"]["accepted"] > 0 and rep["mode"] == "ADAPTIVE"
    assert rep["plan_ns_ms"] > rep["plan_ew_ms"]  # the heavier axis gets more green (modeled)
    assert rep["platform"] == "host" and rep["clock"] == "simulation" and rep["lost"] is None


def test_missing_approach_is_treated_as_empty_and_unknown_sensor_withholds():
    a = _agent()
    try:
        for k in range(1, 61):  # a three-legged crossroad whose west detector failed (None = unknown)
            a.advance(k * 1000, {"N": R(3, 200.0, 0.95), "S": R(None, None, 0.0), "E": R(2, 100.0, 0.95)})
        rep = a.report()
    finally:
        a.close()
    assert rep["monitor"]["violations"] == 0
    assert rep["recommendations"]["withheld"] > 0  # the optimizer refuses to guess with a failed sensor


def test_fixed_time_sends_no_recommendations():
    a = _agent("fixed-time")
    try:
        for k in range(1, 61):
            a.advance(k * 1000, {"N": R(10, 600.0, 0.95)})
        rep = a.report()
    finally:
        a.close()
    assert rep["recommendations"] == {"accepted": 0, "rejected": 0, "withheld": 0, "optimizer_errors": 0}
    assert rep["mode"] != "ADAPTIVE"  # no recommendation was ever accepted: the controller runs its own plan


def test_lost_controller_shows_red_and_says_so():
    a = _agent()
    a.advance(1000, {})
    a.controller.close()  # the controller process goes away (crash, or network to the QNX target cut)
    assert a.advance(2000, {}) == ("R", "R")
    rep = a.report()
    assert rep["lost"] and rep["ns"] == "R" and rep["ew"] == "R"
    assert a.advance(3000, {}) == ("R", "R")  # stays red; never invents a green
    a.close()


# ---------------------------------------------------------------- fail-safe display (safety review of ADR-0012)
class FakeTransport:
    """Scripted controller replies (no process): STATE lines, then whatever the test queues."""

    def __init__(self, clock: str = "simulation", platform: str = "qnx") -> None:
        self.hello = f"HELLO v=1 impl=fake platform={platform} clock={clock} transport=fake"
        self.replies: list[str] = []
        self.closed = False

    def state(self, t: int, ns: str, ew: str, state: str = "NS_GREEN", elapsed: int = 0) -> str:
        return (
            f"STATE v=1 t={t} state={state} mode=FIXED_TIME ns={ns} ew={ew} elapsed={elapsed} green=20000 "
            "plan_ns=20000 plan_ew=20000 cycle=1"
        )

    def exchange(self, line: str) -> list[str]:
        return [self.replies.pop(0)] if self.replies else [self.state(0, "R", "R", "INIT_ALL_RED")]

    def close(self) -> None:
        self.closed = True


def _fake_agent(fake: FakeTransport) -> JunctionAgent:
    from tazyn_wire import ControllerClient

    return JunctionAgent("junction:fake", ControllerClient(fake), CONFIG, "fixed-time", step_ms=1000)


@pytest.mark.parametrize("err", ["ERR v=1 code=CONTROLLER_UNREACHABLE", "ERR v=1 code=PARSE"])
def test_error_reply_after_green_is_controller_lost_and_red(err):
    """F1: the QNX gateway answers ERR CONTROLLER_UNREACHABLE when its controller is gone; the old green
    must not be repeated."""
    fake = FakeTransport()
    a = _fake_agent(fake)
    fake.replies.append(fake.state(1000, "G", "R", elapsed=1000))
    assert a.advance(1000, {}) == ("G", "R")
    fake.replies.append(err)
    assert a.advance(2000, {}) == ("R", "R")
    assert a.lost and "ERR" in a.lost
    for k in range(3, 400):  # stays red for good
        fake.replies.append(fake.state(k * 1000, "G", "R"))
        assert a.advance(k * 1000, {}) == ("R", "R")
    assert a.report()["ns"] == "R" and a.report()["mode"] == "LOST"


def test_frozen_realtime_controller_clock_is_controller_lost():
    fake = FakeTransport(clock="realtime")
    a = _fake_agent(fake)
    for k in range(0, 12):  # controller keeps answering t=5000, green, while the observer's clock runs on
        fake.replies.append(fake.state(5000, "G", "R", elapsed=1000))
        shown = a.advance(1000 + k * 250, {})
    assert shown == ("R", "R") and a.lost and "frozen" in a.lost


def test_realtime_session_sequence_starts_above_earlier_sessions():
    a = _fake_agent(FakeTransport(clock="realtime"))
    assert a.seq > 1_700_000_000_000  # epoch ms: a later run never replays an earlier run's sequence


@pytest.mark.parametrize(("ns", "ew"), [("G", "G"), ("G", "Y"), ("g", "R"), ("?", "R"), ("GREEN", "R")])
def test_unknown_or_conflicting_reports_are_never_displayed(ns, ew):
    """F5: the agent shows all red and records it; it never passes such a pair to the display."""
    fake = FakeTransport()
    a = _fake_agent(fake)
    fake.replies.append(fake.state(1000, ns, ew))
    assert a.advance(1000, {}) == ("R", "R")
    assert a.report()["monitor"]["violations"] >= 1


def test_optimizer_bug_is_not_blamed_on_the_controller():
    """F9: an exception in advisory code is counted, the controller keeps deciding."""
    a = _agent()
    try:

        def boom(*_args, **_kw):
            raise ValueError("optimizer bug")

        a.strategy.propose = boom  # type: ignore[method-assign]
        for k in range(1, 31):
            a.advance(k * 1000, {"N": R(3, 200.0, 0.95)})
        rep = a.report()
    finally:
        a.close()
    assert rep["lost"] is None and rep["recommendations"]["optimizer_errors"] > 0


# ---------------------------------------------------------------- display monitor
def _dm(tol: int = 1000):
    from tazyn_orchestrator.display_monitor import DisplayMonitor
    from tazyn_orchestrator.safety_monitor import TimingSpec

    return DisplayMonitor(TimingSpec(4000, 7000, 60000, 3500, 2000), tol_ms=tol)  # simulation clock: min_tol 0


def _feed(dm, seq):
    t = 0
    for ns, ew, dur in seq:
        for _ in range(dur):
            dm.observe(t, ns, ew)
            t += 1000
    return [v.invariant for v in dm.violations]


def test_display_monitor_accepts_a_correct_cycle():
    cycle = [("R", "R", 4), ("G", "R", 20), ("Y", "R", 4), ("R", "R", 2), ("R", "G", 20), ("R", "Y", 4), ("R", "R", 2)]
    assert _feed(_dm(), cycle * 3) == []


@pytest.mark.parametrize(
    ("seq", "expected"),
    [
        ([("R", "R", 2), ("G", "R", 20), ("R", "R", 5)], "INV-2 displayed green->red without yellow"),
        ([("R", "R", 2), ("G", "R", 20), ("Y", "R", 1), ("R", "R", 5)], "INV-2 displayed yellow too short"),
        ([("R", "R", 2), ("G", "R", 20), ("Y", "R", 4), ("G", "R", 5)], "INV-2 displayed yellow not followed by red"),
        (  # no all-red at all between the groups
            [("R", "R", 2), ("G", "R", 20), ("Y", "R", 4), ("R", "G", 9)],
            "INV-2 displayed all-red clearance too short",
        ),
        ([("R", "R", 2), ("G", "R", 70)], "INV-3 displayed green beyond max"),
        (  # half the configured clearance at 1 s sampling (review N3)
            [("R", "R", 2), ("G", "R", 20), ("Y", "R", 4), ("R", "R", 1), ("R", "G", 9)],
            "INV-2 displayed all-red clearance too short",
        ),
        ([("R", "R", 2), ("G", "R", 20), ("Y", "R", 3), ("R", "R", 2)], "INV-2 displayed yellow too short"),
        ([("G", "Y", 1)], "INV-1 displayed conflicting aspects"),
        ([("x", "R", 1)], "displayed aspect unknown"),
    ],
)
def test_display_monitor_catches_unsafe_displays(seq, expected):
    assert expected in _feed(_dm(), seq)


def test_display_monitor_measures_short_clearance_at_fine_sampling():
    from tazyn_orchestrator.display_monitor import DisplayMonitor
    from tazyn_orchestrator.safety_monitor import TimingSpec

    dm = DisplayMonitor(TimingSpec(4000, 7000, 60000, 3500, 2000), tol_ms=250, min_tol_ms=250)  # realtime sampling
    t = 0
    for ns, ew, n in [("R", "R", 8), ("G", "R", 80), ("Y", "R", 16), ("R", "R", 4), ("R", "G", 8)]:  # 1 s all-red
        for _ in range(n):
            dm.observe(t, ns, ew)
            t += 250
    assert [v.invariant for v in dm.violations] == ["INV-2 displayed all-red clearance too short"]
