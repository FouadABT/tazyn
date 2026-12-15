"""Deterministic TraCI call and event checks, without starting a SUMO process or a target."""

from unittest.mock import Mock, call

import pytest
import traci
import traci.constants as tc

from tazyn_city.live import _StepEvents

DEPARTURES = tc.VAR_DEPARTED_VEHICLES_IDS
ARRIVALS = tc.VAR_ARRIVED_VEHICLES_IDS
TELEPORTS = tc.VAR_TELEPORT_STARTING_VEHICLES_IDS
READINGS = {
    DEPARTURES: ("new",),
    tc.VAR_PARKING_STARTING_VEHICLES_IDS: ("parked",),
    tc.VAR_PARKING_ENDING_VEHICLES_IDS: (),
    ARRIVALS: ("done",),
    tc.VAR_ARRIVED_VEHICLES_NUMBER: 1,
    tc.VAR_TELEPORT_STARTING_VEHICLES_NUMBER: 0,
    TELEPORTS: (),
}


@pytest.fixture
def sim(monkeypatch: pytest.MonkeyPatch) -> Mock:
    domain = Mock(spec=traci.simulation)
    monkeypatch.setattr(traci, "simulation", domain)
    return domain


def test_complete_realtime_step_needs_no_direct_event_calls_even_for_empty_ids_or_zero_counts(sim: Mock) -> None:
    sim.getSubscriptionResults.return_value = {tc.VAR_TIME: 28800.25, **READINGS}
    events = _StepEvents(realtime=True)
    events.refresh(28800.25)
    assert {key: events.read(key) for key in READINGS} == READINGS
    assert sim.method_calls == [call.subscribe((tc.VAR_TIME, *READINGS)), call.getSubscriptionResults()]


def test_incomplete_subscription_falls_back_by_variable_then_recovers(sim: Mock) -> None:
    sim.getSubscriptionResults.side_effect = [
        {tc.VAR_TIME: 1.25, DEPARTURES: (), ARRIVALS: None},
        {tc.VAR_TIME: 1.5, ARRIVALS: ("done",), TELEPORTS: ()},
    ]
    sim.getArrivedIDList.return_value = ("a",)
    sim.getStartingTeleportIDList.return_value = ("ambulance-1",)
    events = _StepEvents(realtime=True)
    events.refresh(1.25)
    assert events.read(DEPARTURES) == ()
    assert events.read(ARRIVALS) == ("a",)
    assert events.read(TELEPORTS) == ("ambulance-1",)
    events.refresh(1.5)
    assert events.read(ARRIVALS) == ("done",)
    assert events.read(TELEPORTS) == ()
    sim.getDepartedIDList.assert_not_called()
    sim.getArrivedIDList.assert_called_once_with()
    sim.getStartingTeleportIDList.assert_called_once_with()


@pytest.mark.parametrize("invalid", [None, READINGS, {tc.VAR_TIME: 5.0, **READINGS}, {tc.VAR_TIME: 6.0, **READINGS}])
def test_missing_or_mismatched_step_never_replays_arrivals(sim: Mock, invalid: dict | None) -> None:
    sim.getSubscriptionResults.side_effect = [{tc.VAR_TIME: 5.0, **READINGS}, invalid]
    sim.getArrivedIDList.return_value = ()
    events = _StepEvents(realtime=True)
    events.refresh(5.0)
    assert events.read(ARRIVALS) == ("done",)
    events.refresh(5.25)
    assert events.read(ARRIVALS) == ()
    sim.getArrivedIDList.assert_called_once_with()


@pytest.mark.parametrize("realtime", [False, True])
def test_non_realtime_or_rejected_subscription_keeps_direct_event_queries(sim: Mock, realtime: bool) -> None:
    sim.subscribe.side_effect = traci.TraCIException("unsupported")
    sim.getDepartedIDList.return_value = ("car",)
    events = _StepEvents(realtime=realtime)
    events.refresh(10)
    assert events.read(DEPARTURES) == ("car",)
    assert sim.subscribe.call_count == int(realtime)
    sim.getSubscriptionResults.assert_not_called()
    sim.getDepartedIDList.assert_called_once_with()


def test_fatal_traci_errors_still_abort_the_step(sim: Mock) -> None:
    sim.subscribe.side_effect = traci.FatalTraCIError("disconnected")
    with pytest.raises(traci.FatalTraCIError):
        _StepEvents(realtime=True)
