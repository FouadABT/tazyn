"""JunctionAgent (ADR-0012): one city crossroad = TAZYN controller + advisory optimizer + independent monitor."""

from __future__ import annotations

import time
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


def test_inflight_clear_and_request_are_marked_lost_without_an_ack():
    class CutBeforeAck(FakeTransport):
        def exchange(self, line: str) -> list[str]:
            if line.startswith("EMERG"):
                raise ConnectionError("lost reply")
            return super().exchange(line)

    for kind in ("request", "clear"):
        a = _fake_agent(CutBeforeAck())
        try:
            if kind == "request":
                a.request_emergency("first", "NS", 30000)
            else:
                a.clear_emergency("first")
            assert a.advance(1000, {}) == ("R", "R")
            assert (a.emergency_status("first") if kind == "request" else a.clear_status("first")) == "LOST"
            assert a.lost
        finally:
            a.close()


def test_real_host_controller_rejects_opposing_request_without_transferring_owner():
    a = _agent("fixed-time")
    try:
        a.request_emergency("west", "EW", 30000)
        a.request_emergency("north", "NS", 30000)
        a.advance(1000, {})
        assert a.emergency_status("west") == "ACCEPTED"
        assert a.emergency_status("north") == "REJECTED"
        assert a.report()["preempt"] == "EW"
        a.clear_emergency("north")
        a.advance(2000, {})
        assert a.clear_status("north") == "REJECTED"
        assert a.report()["preempt"] == "EW"
        a.clear_emergency("west")
        a.advance(3000, {})
        assert a.clear_status("west") == "ACCEPTED"
        assert a.report()["preempt"] == "none"
        assert a.report()["monitor"]["violations"] == 0
    finally:
        a.close()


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


@pytest.mark.parametrize("clock", ["realtime", "simulation"])
def test_only_realtime_advice_has_headroom_and_monitor_keeps_original_minimum(clock):
    class Peer(FakeTransport):
        def exchange(self, line: str) -> list[str]:
            if line.startswith("REC "):
                rid = next(item[3:] for item in line.split() if item.startswith("id="))
                return [f"ACK v=1 cmd=REC id={rid} result=ACCEPTED code=NONE"]
            return [self.state(20000, "G", "R", elapsed=500)]

    from tazyn_wire import ControllerClient

    a = JunctionAgent("junction:fake", ControllerClient(Peer(clock)), CONFIG, "queue-weighted", step_ms=250)
    assert a.advance(20000, {}) == ("G", "R")
    rec = a.report()["last_decision"]
    assert rec["green_ns_ms"] == rec["green_ew_ms"] == (10000 if clock == "realtime" else 7000)
    assert ("rt_floor_ms:10000" in rec["reason"]) is (clock == "realtime")
    assert a.monitor.spec.min_green_ms == a.display.spec.min_green_ms == a.bounds.min_green_ms == 7000
    a.close()


def test_realtime_reserve_respects_limits_and_does_not_repair_invalid_proposals():
    from tazyn_optimizer import Bounds, Context, Proposal
    from tazyn_orchestrator.junction_agent import _reserve_green

    split = Proposal(7000, 12000, 0.9, "test")
    ctx = Context(7000, 12000, Bounds())
    raised = _reserve_green(split, ctx)
    assert (raised.green_ns_ms, raised.green_ew_ms, raised.confidence) == (10000, 12000, 0.9)
    invalid = Proposal(6000, 12000, 0.9, "bad")
    assert _reserve_green(invalid, ctx) is invalid
    for b in (Bounds(max_green_step_ms=2000), Bounds(max_cycle_ms=31000)):
        assert _reserve_green(split, Context(7000, 12000, b)) is split
    small = Proposal(7000, 7000, 0.9, "test")
    assert _reserve_green(small, Context(7000, 7000, Bounds(max_green_ms=9000))) is small


def test_realtime_emergency_requery_supplies_the_time_of_the_displayed_state():
    fake = FakeTransport(clock="realtime")
    a = _fake_agent(fake)
    a.request_emergency("east", "EW", 30000)
    fake.replies.extend(
        [
            fake.state(10000, "G", "R"),
            "ACK v=1 cmd=EMERG id=east result=ACCEPTED code=NONE",
            fake.state(10028, "Y", "R", state="NS_YELLOW"),
        ]
    )
    assert a.advance(250, {}) == ("Y", "R")
    assert a.report()["controller_ms"] == 10028
    fake.replies.append(fake.state(10020, "G", "R"))
    assert a.advance(500, {}) == ("R", "R")
    assert "regressing" in a.lost


@pytest.mark.parametrize("failed", [False, True])
def test_realtime_recommendation_crossing_a_phase_requires_fresh_state(failed):
    from tazyn_wire import ControllerClient

    class Boundary(FakeTransport):
        def exchange(self, line: str) -> list[str]:
            if line.startswith("REC "):
                rid = next(item[3:] for item in line.split() if item.startswith("id="))
                return [
                    "EVT v=1 t=20250 type=TRANSITION from=NS_GREEN to=NS_YELLOW",
                    f"ACK v=1 cmd=REC id={rid} result=ACCEPTED code=NONE",
                ]
            return super().exchange(line)

    fake = Boundary(clock="realtime")
    fake.replies.extend(
        [
            fake.state(20000, "G", "R", elapsed=19750),
            fake.state(20248, "G", "R", elapsed=19998),
            "ERR v=1 code=NO_STATE" if failed else fake.state(20256, "Y", "R", state="NS_YELLOW", elapsed=6),
        ]
    )
    a = JunctionAgent("junction:test", ControllerClient(fake), CONFIG, "queue-weighted", step_ms=250)
    shown = a.advance(250, {"N": R(8, 550.0, 0.95), "E": R(2, 180.0, 0.95)})
    assert shown == (("R", "R") if failed else ("Y", "R"))
    assert bool(a.lost) == failed
    if not failed:
        assert a.report()["controller_ms"] == 20256
        assert a.report()["monitor"]["violations"] == 0


@pytest.mark.parametrize("error", [True, False])
def test_unavailable_gateway_is_not_an_advice_rejection(error):
    from tazyn_wire import ControllerClient

    class Peer(FakeTransport):
        def exchange(self, line: str) -> list[str]:
            if line.startswith("REC "):
                if error:
                    return ["ERR v=1 code=CONTROLLER_UNREACHABLE"]
                rid = next(item[3:] for item in line.split() if item.startswith("id="))
                return [f"ACK v=1 cmd=REC id={rid} result=REJECTED code=EXPIRED"]
            return [self.state(20000, "G", "R", elapsed=500)]

    fake = Peer(clock="realtime")
    a = JunctionAgent("junction:test", ControllerClient(fake), CONFIG, "queue-weighted", step_ms=250)
    assert a.advance(250, HEAVY_NS) == (("R", "R") if error else ("G", "R"))
    assert fake.closed == error
    assert bool(a.lost) == error
    assert a.counts["rejected"] == int(not error)


@pytest.mark.parametrize("bad", ["9999", "broken"])
def test_invalid_resume_does_not_poison_the_last_clock_or_audit(bad):
    from tazyn_wire import ControllerClient

    fake = FakeTransport(clock="realtime")
    fake.replies.extend([fake.state(10000, "G", "R"), fake.state(9999, "G", "R")])
    a = _fake_agent(fake)
    assert a.advance(250, {}) == ("R", "R")
    assert a.lost and fake.closed
    spare = FakeTransport(clock="realtime")
    spare.replies.append(spare.state(9999, "R", "R", state="ALL_RED_AFTER_NS").replace("t=9999", f"t={bad}"))
    a._spare = ControllerClient(spare)
    assert a.advance(500, {}) == ("R", "R")
    assert a.lost and spare.closed and a.link["reconnects"] == 0
    assert a.t_ms == 10000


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


def test_controller_fault_output_is_shown_steady_red_and_the_cut_is_recorded():
    """The controller's latched fault output is RF/RF (flashing red). SUMO cannot flash: steady red on both groups
    has the same meaning. A green it cuts short is a recorded fail-safe cut; RF paired with anything else is
    rejected like any unknown pair."""
    fake = FakeTransport()
    a = _fake_agent(fake)
    for k in range(1, 4):
        fake.replies.append(fake.state(k * 1000, "G", "R", elapsed=k * 1000))
        a.advance(k * 1000, {})
    for k in range(4, 10):
        fake.replies.append(fake.state(k * 1000, "RF", "RF", state="FAULT_ALL_RED"))
        assert a.advance(k * 1000, {}) == ("R", "R")
    rep = a.report()
    assert rep["monitor"]["display_violations"] == 0 and rep["monitor"]["failsafe_cuts"] >= 1
    fake.replies.append(fake.state(10_000, "RF", "G"))
    assert a.advance(10_000, {}) == ("R", "R")
    assert a.report()["monitor"]["display_violations"] == 1


def test_fault_output_outside_the_fault_state_is_a_violation_not_a_failsafe_cut():
    """Review E11 finding 1: RF/RF while the controller claims a green state is a controller error."""
    fake = FakeTransport()
    a = _fake_agent(fake)
    fake.replies.append(fake.state(1000, "RF", "RF", state="NS_GREEN"))
    assert a.advance(1000, {}) == ("R", "R")
    rep = a.report()
    assert rep["monitor"]["display_violations"] == 1 and rep["monitor"]["failsafe_cuts"] == 0


def test_dropped_or_truncated_audit_events_are_explicit_violations():
    """Review E11 finding 7."""
    fake = FakeTransport()
    a = _fake_agent(fake)
    fake.replies.append(fake.state(1000, "R", "R", state="INIT_ALL_RED") + " dropped=3")
    a.advance(1000, {})
    assert [v.invariant for v in a.monitor.violations] == ["INV-7 audit trail incomplete"]
    fake.replies.append(fake.state(2000, "R", "R", state="INIT_ALL_RED") + " dropped=3")  # same count: no new gap
    a.advance(2000, {})
    a.monitor.observe_event(2500, "EVENTS_TRUNCATED", {"count": "12"})
    assert len(a.monitor.violations) == 2 and "12 events" in a.monitor.violations[-1].detail


def test_a_failed_resume_never_leaves_the_crossroad_lost_for_good(monkeypatch):
    """Review E11 finding 4: the first reconnection dies right after connecting; a second one must follow."""
    import tazyn_orchestrator.junction_agent as ja
    from tazyn_wire import ControllerClient

    monkeypatch.setattr(ja, "RECONNECT_EVERY_S", 0.01)
    first = _Link([("NS_GREEN", "G", "R")] * 3)
    dead = _Link([])  # connects (HELLO) but the first query fails
    good = _Link([("ALL_RED_AFTER_NS", "R", "R")] * 400)
    good.t = first.t + 1000
    clients = iter([dead, good])
    a = JunctionAgent(
        "junction:fake",
        ControllerClient(first.transport()),
        CONFIG,
        "fixed-time",
        step_ms=250,
        reconnect=lambda: ControllerClient(next(clients).transport()),
    )
    t = 0
    deadline = time.monotonic() + 5
    while a.report()["link"]["reconnects"] == 0 and time.monotonic() < deadline:
        t += 250
        a.advance(t, {})
        time.sleep(0.005)
    rep = a.report()
    a.close()
    assert rep["link"]["reconnects"] == 1 and rep["link"]["losses"] == 2 and rep["lost"] is None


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


# ---------------------------------------------------------------- E11: advice paused, emergency, link restored
HEAVY_NS = {"N": R(12, 700.0, 0.95), "S": R(8, 500.0, 0.95), "E": R(1, 60.0, 0.95)}


def test_paused_advice_lets_the_controller_watchdog_fall_back_and_resume():
    a = _agent()
    try:
        modes = []
        for k in range(1, 361):  # 2 min advice, 2 min paused, 2 min advice again
            a.set_advice(not 120 < k <= 240)
            a.advance(k * 1000, HEAVY_NS)
            modes.append(a.report()["mode"])
        rep = a.report()
    finally:
        a.close()
    assert modes[119] == "ADAPTIVE"
    assert modes[239] == "FALLBACK"  # the controller's own watchdog decided, the agent only stopped advising
    assert modes[-1] == "ADAPTIVE" and rep["advice"] == "on"
    assert rep["fallbacks"] >= 1 and rep["monitor"]["violations"] == 0


def test_emergency_request_is_validated_and_decided_by_the_controller():
    a = _agent("fixed-time")
    try:
        for k in range(1, 8):  # startup all red (4 s), then NS green
            a.advance(k * 1000, {})
        assert a.shown == ("G", "R")
        assert a.request_emergency("amb-1", "EW", 30000) == "QUEUED"  # sent with the next step
        seen = [a.advance(k * 1000, {}) for k in range(8, 26)]  # within the request's 30 s TTL
        assert a.emergency_status("amb-1") == "ACCEPTED"
        rep = a.report()
        assert rep["preempt"] == "EW" and seen[-1] == ("R", "G")  # EW held green while the request stands
        a.clear_emergency("amb-1")
        assert a.clear_status("amb-1") == "QUEUED"
        a.advance(26000, {})
        assert a.clear_status("amb-1") == "ACCEPTED"
        a.clear_emergency("amb-1")
        a.advance(27000, {})
        assert a.clear_status("amb-1") == "REJECTED"
        clears = [e["verdict"] for e in a.emergencies if e["cmd"] == "EMERG_CLEAR"]
        assert clears == ["ACCEPTED", "REJECTED"]  # nothing left to clear the second time: the controller says so
        with pytest.raises(ValueError):
            a.request_emergency("amb-2", "NE", 30000)
    finally:
        a.close()
    # NS green ends (min green served), then yellow and all red, then EW green: never a shortcut.
    first_ew = seen.index(("R", "G"))
    assert ("Y", "R") in seen[:first_ew] and ("R", "R") in seen[:first_ew]
    assert rep["monitor"]["violations"] == 0


class _Link:
    """A realtime fake controller whose link can be cut; time advances by 250 ms per reply."""

    def __init__(self, script):
        self.script = list(script)  # (state, ns, ew) per reply
        self.t = 10_000

    def transport(self):
        link = self

        class T(FakeTransport):
            def exchange(self, line: str) -> list[str]:
                if not link.script:
                    raise ConnectionError("link cut")
                state, ns, ew = link.script.pop(0)
                link.t += 250
                return [self.state(link.t, ns, ew, state, elapsed=250)]

        return T(clock="realtime")


def test_lost_link_reconnects_and_display_resumes_at_the_controllers_clearance(monkeypatch):
    import tazyn_orchestrator.junction_agent as ja
    from tazyn_wire import ControllerClient

    monkeypatch.setattr(ja, "RECONNECT_EVERY_S", 0.01)
    first = _Link([("NS_GREEN", "G", "R")] * 30)  # 30 replies, then the link is cut mid-green
    after = _Link(
        [("EW_GREEN", "R", "G")] * 4  # reconnected mid-green: must NOT be shown
        + [("EW_YELLOW", "R", "Y")] * 14
        + [("ALL_RED_AFTER_EW", "R", "R")] * 8  # the controller's own clearance: display follows from here
        + [("NS_GREEN", "G", "R")] * 40
    )
    after.t = first.t + 15000
    a = JunctionAgent(
        "junction:fake",
        ControllerClient(first.transport()),
        CONFIG,
        "fixed-time",
        step_ms=250,
        reconnect=lambda: ControllerClient(after.transport()),
    )
    shown, t = [], 0
    for _ in range(40):
        t += 250
        shown.append(a.advance(t, {}))
    deadline = time.monotonic() + 5
    while a.report()["link"]["reconnects"] == 0 and time.monotonic() < deadline:
        t += 250
        shown.append(a.advance(t, {}))
        time.sleep(0.01)
    for _ in range(50):
        t += 250
        shown.append(a.advance(t, {}))
    rep = a.report()
    a.close()
    assert rep["link"] == {"losses": 1, "reconnects": 1, "resyncing": False, "can_reconnect": True}
    cut = shown.index(("R", "R"))  # the cut: green straight to all red (fail-safe), recorded as such
    resumed = shown.index(("G", "R"), cut)
    assert ("R", "G") not in shown[cut:] and ("R", "Y") not in shown[cut:]  # never resumed mid-interval
    assert all(s == ("R", "R") for s in shown[cut:resumed])
    assert rep["monitor"]["violations"] == 0, rep["monitor"]["last_violation"]
    assert rep["monitor"]["failsafe_cuts"] >= 1


def test_simulation_clock_controllers_never_reconnect():
    a = _fake_agent(FakeTransport(clock="simulation"))
    assert a.report()["link"]["can_reconnect"] is False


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


@pytest.mark.parametrize(("red_ms", "expected"), [(2000, ("R", "G")), (1000, ("R", "R"))])
def test_attach_mid_yellow_does_not_guess_duration_but_times_following_clearance(red_ms, expected):
    from tazyn_wire import ControllerClient

    fake = FakeTransport(clock="realtime")
    fake.replies.append(fake.state(9000, "Y", "R", "NS_YELLOW", elapsed=2750))
    a = JunctionAgent("junction:fake", ControllerClient(fake), CONFIG, "fixed-time", step_ms=250)
    fake.replies.extend(
        [
            fake.state(9250, "Y", "R", "NS_YELLOW", elapsed=3000),
            fake.state(9750, "R", "R", "ALL_RED_AFTER_NS"),
            fake.state(11750, "R", "G", "EW_GREEN"),
        ]
    )
    assert a.advance(250, {}) == ("Y", "R")
    assert a.advance(750, {}) == ("R", "R")
    assert a.advance(750 + red_ms, {}) == expected
    assert len(a.display.violations) == int(red_ms == 1000)
    a.close()


@pytest.mark.parametrize(
    ("yellow_ms", "red_ms", "withheld"),
    [
        (3500, 1000, True),
        (2250, 2000, True),
        (3250, 1750, False),
        (3500, 2000, False),
        # December 15 rehearsal: the last findings give exact red intervals, but no exact short-yellow duration.
        pytest.param(3500, 750, True, id="rn29-red-750"),
        pytest.param(3500, 1250, True, id="sidi-north-red-1250"),
        pytest.param(3000, 2000, True, id="yellow-one-step-below-floor"),
    ],
)
def test_realtime_display_veto_preserves_actual_clearance_trace(yellow_ms, red_ms, withheld):
    from tazyn_wire import ControllerClient

    fake = FakeTransport(clock="realtime")
    a = JunctionAgent("junction:fake", ControllerClient(fake), CONFIG, "fixed-time", step_ms=250)
    red = ("R", "R")

    # The simulated display can see less clearance while the controller completes its full interval.
    def show(sim_ms: int, controller_ms: int, state: str, pair: tuple[str, str]) -> tuple[str, str]:
        fake.replies.append(fake.state(controller_ms, *pair, state))
        return a.advance(sim_ms, {})

    assert show(250, 4000, "NS_GREEN", ("G", "R")) == ("G", "R")
    assert show(7250, 11000, "NS_YELLOW", ("Y", "R")) == ("Y", "R")
    assert show(7250 + yellow_ms, 14500, "ALL_RED_AFTER_NS", red) == red
    start = 7250 + yellow_ms + red_ms
    assert show(start, 16500, "EW_GREEN", ("R", "G")) == (red if withheld else ("R", "G"))
    assert a.report()["link"]["resyncing"] is withheld
    if withheld:
        veto = a.display.violations[-1]
        assert veto.t_ms == start
        reason = f"only {red_ms} ms all-red" if red_ms < 1750 else "preceding yellow missing or too short"
        assert veto.detail.endswith(reason)
    assert show(start + 2000, 18500, "EW_GREEN", ("R", "G")) == (red if withheld else ("R", "G"))
    assert show(start + 7000, 23500, "EW_YELLOW", ("R", "Y")) == (red if withheld else ("R", "Y"))
    assert show(start + 10500, 27000, "ALL_RED_AFTER_EW", red) == red
    assert show(start + 12500, 29000, "NS_GREEN", ("G", "R")) == ("G", "R")
    assert not a.report()["link"]["resyncing"]
    assert not a.display.failsafe_cuts
    findings = [v.invariant for v in a.display.violations]
    assert any("withheld" in message for message in findings) is withheld
    assert any("yellow too short" in message for message in findings) is (yellow_ms < 3250)
    assert len(findings) == int(withheld) + int(yellow_ms < 3250)
    a.close()


@pytest.mark.parametrize(("ns", "ew"), [("R", "G"), ("R", "Y")])
def test_realtime_missing_clearance_never_releases_opposing_traffic(ns, ew):
    fake = FakeTransport(clock="realtime")
    a = _fake_agent(fake)
    fake.replies.extend([fake.state(1000, "G", "R"), fake.state(9000, ns, ew, "EW_GREEN")])
    assert a.advance(1000, {}) == ("G", "R")
    assert a.advance(9000, {}) == ("R", "R")
    assert a.report()["link"]["resyncing"]
    assert not a.display.failsafe_cuts
    assert any("withheld" in v.invariant for v in a.display.violations)
    assert any("without yellow" in v.invariant for v in a.display.violations)
    a.close()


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


def test_display_monitor_records_a_failsafe_cut_separately_and_never_drops_it():
    dm = _dm()
    _feed(dm, [("R", "R", 2), ("G", "R", 3)])
    dm.observe(5000, "R", "R", failsafe=True)  # controller lost 3 s into a green
    assert dm.violations == []
    assert [v.invariant for v in dm.failsafe_cuts] == [
        "INV-2 displayed green->red without yellow",
        "INV-3 displayed green too short",
    ]


def test_display_monitor_rejects_a_failsafe_sample_that_is_not_all_red():
    dm = _dm()
    dm.observe(0, "R", "R")
    dm.observe(1000, "G", "R", failsafe=True)
    assert [v.invariant for v in dm.violations] == ["fail-safe display not all red"]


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
