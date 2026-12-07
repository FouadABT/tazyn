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
