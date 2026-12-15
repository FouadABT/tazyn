"""TraCI edge subscriptions preserve virtual detector readings and full-junction queue totals."""

from unittest.mock import Mock, call

import pytest
import traci
import traci.constants as tc

from tazyn_city.signal_bridge import ApproachDetectors, EdgeReadings, Reading

IDS = tc.LAST_STEP_VEHICLE_ID_LIST
HALTING = tc.LAST_STEP_VEHICLE_HALTING_NUMBER


@pytest.fixture
def edge(monkeypatch: pytest.MonkeyPatch) -> Mock:
    domain = Mock(spec=traci.edge)
    monkeypatch.setattr(traci, "edge", domain)
    return domain


def test_subscriptions_cover_full_queues_and_preserve_arrival_window(edge: Mock) -> None:
    incoming = {"j1": ["a", "b", "extra"], "j2": ["c"], "empty": []}
    edges = EdgeReadings(incoming, realtime=True)
    detectors = ApproachDetectors({"N": ["a", "b"]}, window_s=5, edges=edges)
    snapshot = {
        "a": {IDS: ("one", "two"), HALTING: 1},
        "b": {IDS: (), HALTING: 0},
        "extra": {HALTING: 3},
        "c": {HALTING: 2},
    }
    edge.getSubscriptionResults.side_effect = snapshot.get
    assert detectors.read(0) == {"N": Reading(1, 7200, 0.19)}
    assert edges.queues() == {"j1": 4, "j2": 2, "empty": 0}
    # A vehicle changing edges within its approach is not a new arrival.
    snapshot["a"] = {IDS: ("two",), HALTING: 1}
    snapshot["b"] = {IDS: ("one", "three"), HALTING: 2}
    assert detectors.read(2) == {"N": Reading(3, 5400, 0.38)}
    assert edges.queues()["j1"] == 6
    snapshot["a"] = snapshot["b"] = {IDS: (), HALTING: 0}
    assert detectors.read(5) == {"N": Reading(0, 720, 0.95)}
    assert edge.subscribe.call_args_list == [call(e, (IDS, HALTING)) for e in ("a", "b", "extra", "c")]
    edge.getLastStepVehicleIDs.assert_not_called()
    edge.getLastStepHaltingNumber.assert_not_called()


def test_missing_values_fall_back_individually_then_recover(edge: Mock) -> None:
    edges = EdgeReadings({"j": ["a", "b"]}, realtime=True)
    detector = ApproachDetectors({"N": ["a", "b"]}, window_s=5, edges=edges)
    snapshot = {"a": {IDS: ()}, "b": {HALTING: 0}}
    edge.getSubscriptionResults.side_effect = snapshot.get
    edge.getLastStepVehicleIDs.return_value = ("car",)
    edge.getLastStepHaltingNumber.return_value = 2
    assert detector.read(0) == {"N": Reading(2, 3600, 0.19)}
    edge.getLastStepVehicleIDs.assert_called_once_with("b")
    edge.getLastStepHaltingNumber.assert_called_once_with("a")
    snapshot.clear()
    assert edges.queues() == {"j": 4}
    snapshot.update({"a": {HALTING: 0}, "b": {HALTING: 1}})
    assert edges.queues() == {"j": 1}
    assert edge.getLastStepHaltingNumber.call_args_list == [call("a"), call("a"), call("b")]


def test_subscription_rejection_is_local_and_connection_failure_propagates(edge: Mock) -> None:
    edge.subscribe.side_effect = [traci.TraCIException("unsupported"), None]
    edges = EdgeReadings({"j": ["a", "b"]}, realtime=True)
    edge.getSubscriptionResults.return_value = {HALTING: 1}
    edge.getLastStepHaltingNumber.return_value = 3
    assert edges.queues() == {"j": 4}
    edge.getSubscriptionResults.assert_called_once_with("b")
    edge.getLastStepHaltingNumber.assert_called_once_with("a")
    edge.subscribe.side_effect = traci.FatalTraCIError("disconnected")
    with pytest.raises(traci.FatalTraCIError):
        EdgeReadings({"j": ["a"]}, realtime=True)


def test_non_realtime_and_default_detectors_use_direct_reads(edge: Mock) -> None:
    edges = EdgeReadings({"j": ["a", "b"]}, realtime=False)
    edge.getLastStepVehicleIDs.return_value = ("one",)
    edge.getLastStepHaltingNumber.side_effect = [1, 2, 0, 1]
    for reader in (None, edges):
        detector = ApproachDetectors({"N": ["a"]}, window_s=5, edges=reader)
        assert detector.read(0)["N"].rate_vph == 3600
    assert edges.queues() == {"j": 1}
    assert edge.getLastStepVehicleIDs.call_args_list == [call("a"), call("a")]
    assert edge.getLastStepHaltingNumber.call_args_list == [call("a"), call("a"), call("a"), call("b")]
    edge.subscribe.assert_not_called()
    edge.getSubscriptionResults.assert_not_called()
