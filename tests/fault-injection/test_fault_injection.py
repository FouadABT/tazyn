"""Fault-injection tests against the real host controller binary and the safety monitor."""

import pytest

from tazyn_orchestrator.safety_monitor import SafetyMonitor, TimingSpec
from tazyn_wire import ControllerClient, SubprocessTransport

SPEC = TimingSpec(startup_all_red_ms=4000, min_green_ms=7000, max_green_ms=60000, yellow_ms=3500, all_red_ms=2000)


@pytest.mark.needs_controller
def test_injected_fault_latches_all_red_flash_until_reset(controller_bin):
    c = ControllerClient(SubprocessTransport([controller_bin, "--sim", "--allow-fault-injection"]))
    try:
        c.tick(10000)
        assert c.inject_fault("test").accepted
        st = c.tick(20000).terminal
        assert (st.get("state"), st.get("ns"), st.get("ew")) == ("FAULT_ALL_RED", "RF", "RF")
        assert not c.recommend(
            rec_id="x",
            seq=1,
            issued_ms=20000,
            ttl_ms=5000,
            ns_ms=20000,
            ew_ms=20000,
            confidence_permille=900,
            reason="x",
        ).accepted
        assert c.reset().accepted
        assert c.tick(24000).terminal.get("state") == "NS_GREEN"
    finally:
        c.close()


@pytest.mark.needs_controller
def test_fault_injection_refused_without_flag(controller_bin):
    c = ControllerClient(SubprocessTransport([controller_bin, "--sim"]))
    try:
        r = c.inject_fault("test")
        assert not r.accepted and r.terminal.get("code") == "NOT_PERMITTED"
    finally:
        c.close()


@pytest.mark.needs_controller
def test_clock_regression_is_a_fault(controller_bin):
    c = ControllerClient(SubprocessTransport([controller_bin, "--sim"]))
    try:
        c.tick(10000)
        assert c.tick(5000).terminal.get("state") == "FAULT_ALL_RED"
    finally:
        c.close()


def test_monitor_detects_conflicting_aspects():
    m = SafetyMonitor(SPEC)
    m.observe_aspects(0, "G", "Y")
    assert not m.ok and m.violations[0].invariant.startswith("INV-1")


def test_monitor_detects_skipped_displayed_clearance():
    m = SafetyMonitor(SPEC)
    m.observe_state(0, "NS_GREEN")
    m.observe_state(500, "EW_GREEN")  # yellow + all-red never displayed
    assert any(v.invariant == "INV-2 displayed sequence" for v in m.violations)


def test_monitor_detects_short_yellow_and_illegal_edge():
    m = SafetyMonitor(SPEC)
    m.observe_event(0, "START", {})
    m.observe_event(4000, "TRANSITION", {"from": "INIT_ALL_RED", "to": "NS_GREEN"})
    m.observe_event(24000, "TRANSITION", {"from": "NS_GREEN", "to": "NS_YELLOW"})
    m.observe_event(25000, "TRANSITION", {"from": "NS_YELLOW", "to": "EW_GREEN"})
    kinds = {v.invariant for v in m.violations}
    assert "INV-2 yellow interval" in kinds and "INV-2 permitted transitions" in kinds
    assert m.startup_observed


# --- attaching to an already-running controller (QNX gateway sessions) -----------------------
# Found on the QNX target 2026-12-06: the monitor assumed INIT_ALL_RED and reported a false
# "trace consistency" violation when the session attached to a controller started earlier.


def test_monitor_attached_mid_run_uses_reported_baseline():
    m = SafetyMonitor(SPEC)
    m.sync(30000, "NS_GREEN", 6000)  # NS green displayed since t=24000
    m.observe_event(44000, "TRANSITION", {"from": "NS_GREEN", "to": "NS_YELLOW"})  # 20 s green
    m.observe_event(47500, "TRANSITION", {"from": "NS_YELLOW", "to": "ALL_RED_AFTER_NS"})
    assert m.ok, m.violations
    assert not m.startup_observed  # INV-8 must not be claimed for this session


def test_monitor_sync_never_overrides_observed_state():
    m = SafetyMonitor(SPEC)
    m.observe_event(0, "START", {})
    m.sync(100, "INIT_ALL_RED", 50)  # consistent report; must NOT move the observed start (t=0) to t=50
    m.observe_event(4000, "TRANSITION", {"from": "INIT_ALL_RED", "to": "NS_GREEN"})  # 4000 ms clearance
    assert m.ok, m.violations  # if overridden, the clearance would read 3950 ms -> INV-8


def test_monitor_still_detects_violations_after_sync():
    m = SafetyMonitor(SPEC)
    m.sync(10000, "NS_GREEN", 1000)  # green started at t=9000
    m.observe_event(12000, "TRANSITION", {"from": "NS_GREEN", "to": "NS_YELLOW"})  # 3 s < min green
    assert any(v.invariant == "INV-3 green bounds" for v in m.violations)


def test_monitor_sync_contradicting_derived_state_is_a_violation():
    m = SafetyMonitor(SPEC)
    m.observe_event(0, "START", {})
    m.sync(100, "EW_GREEN", 50)  # controller report disagrees with the observed INIT_ALL_RED
    assert any(v.invariant == "trace consistency" for v in m.violations)


def test_monitor_sync_without_elapsed_does_not_underestimate_interval():
    m = SafetyMonitor(SPEC)
    m.sync(10000, "NS_GREEN", None)  # interval start unknown: must not be assumed to be t=10000
    m.observe_event(15000, "TRANSITION", {"from": "NS_GREEN", "to": "NS_YELLOW"})
    assert m.ok, m.violations  # duration not judged (unknown), no false INV-3
    m.observe_event(16000, "TRANSITION", {"from": "NS_YELLOW", "to": "ALL_RED_AFTER_NS"})
    assert any(v.invariant == "INV-2 yellow interval" for v in m.violations)  # next interval is judged


def test_missed_transition_is_a_violation_and_not_a_measured_yellow():
    m = SafetyMonitor(SPEC)
    m.sync(1000, "NS_GREEN", 1000)
    m.observation_gap()
    m.observe_event(10558, "TRANSITION", {"from": "NS_YELLOW", "to": "ALL_RED_AFTER_NS"})
    assert not m.ok and [v.invariant for v in m.violations] == ["trace consistency"]
    assert "duration unknown" in m.violations[0].detail
    m.observe_event(11558, "TRANSITION", {"from": "ALL_RED_AFTER_NS", "to": "EW_GREEN"})
    assert m.violations[-1].invariant == "INV-2 all-red clearance"


def test_measured_long_yellow_remains_a_violation_across_reconnect():
    m = SafetyMonitor(SPEC)
    m.sync(1000, "NS_YELLOW", 1000)
    m.observation_gap()
    m.observe_event(10558, "TRANSITION", {"from": "NS_YELLOW", "to": "ALL_RED_AFTER_NS"})
    assert [v.invariant for v in m.violations] == ["INV-2 yellow interval"]
    assert m.violations[0].detail == "10558 ms"


def test_monitor_without_baseline_still_checks_edges():
    m = SafetyMonitor(SPEC)
    m.observe_event(5000, "TRANSITION", {"from": "NS_GREEN", "to": "EW_GREEN"})  # skips clearance
    assert any(v.invariant == "INV-2 permitted transitions" for v in m.violations)
    assert not any(v.invariant == "trace consistency" for v in m.violations)
