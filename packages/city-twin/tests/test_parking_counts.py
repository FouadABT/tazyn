"""Parking occupancy uses the latest SUMO counts, including zeroes and incomplete subscriptions."""

from unittest.mock import Mock, call

import pytest
import traci
import traci.constants as tc

from tazyn_city.parking import ParkingArea, parking_count_reader

COUNT = tc.VAR_STOP_STARTING_VEHICLES_NUMBER
AREAS = [ParkingArea(key, key, "lot", 10, "assumed", key, 0, 0, "") for key in ("a", "b")]


@pytest.fixture
def parking(monkeypatch: pytest.MonkeyPatch) -> Mock:
    domain = Mock(spec=traci.parkingarea)
    monkeypatch.setattr(traci, "parkingarea", domain)
    return domain


def test_realtime_uses_one_subscription_per_area_and_one_snapshot_per_step(parking: Mock) -> None:
    parking.getAllSubscriptionResults.side_effect = [
        {"a": {COUNT: 3}, "b": {COUNT: 0}, "other": {COUNT: 1}},
        {"a": {COUNT: 0}, "b": {COUNT: 4}},
    ]
    read = parking_count_reader(AREAS, realtime=True)
    assert read() == {"a": 3, "b": 0}
    assert read() == {"a": 0, "b": 4}
    assert parking.subscribe.call_args_list == [call("a", (COUNT,)), call("b", (COUNT,))]
    parking.getVehicleCount.assert_not_called()
    assert parking.getAllSubscriptionResults.call_count == 2


def test_missing_sample_reads_only_the_missing_count_and_recovers_next_step(parking: Mock) -> None:
    parking.getAllSubscriptionResults.side_effect = [
        {"a": {COUNT: 1}, "b": {COUNT: 3}},
        {"b": {COUNT: 1}},
        {"a": {COUNT: 0}, "b": {tc.VAR_NAME: "Lot B"}},
        {"a": {COUNT: 2}, "b": {COUNT: 0}},
    ]
    parking.getVehicleCount.side_effect = [0, 4]
    read = parking_count_reader(AREAS, realtime=True)
    assert read() == {"a": 1, "b": 3}
    assert read() == {"a": 0, "b": 1}
    assert read() == {"a": 0, "b": 4}
    assert read() == {"a": 2, "b": 0}
    assert parking.getVehicleCount.call_args_list == [call("a"), call("b")]


def test_rejected_subscription_keeps_direct_reads_and_does_not_mask_connection_loss(parking: Mock) -> None:
    parking.subscribe.side_effect = [traci.TraCIException("unsupported"), None]
    parking.getAllSubscriptionResults.return_value = {"b": {COUNT: 2}}
    parking.getVehicleCount.return_value = 5
    read = parking_count_reader(AREAS, realtime=True)
    assert read() == {"a": 5, "b": 2}
    parking.getVehicleCount.assert_called_once_with("a")
    parking.subscribe.side_effect = traci.FatalTraCIError("disconnected")
    with pytest.raises(traci.FatalTraCIError):
        parking_count_reader(AREAS, realtime=True)


def test_non_realtime_keeps_direct_reads_in_area_order(parking: Mock) -> None:
    parking.getVehicleCount.side_effect = [0, 3, 4, 1]
    read = parking_count_reader(AREAS, realtime=False)
    assert read() == {"a": 0, "b": 3}
    assert read() == {"a": 4, "b": 1}
    assert parking.getVehicleCount.call_args_list == [call("a"), call("b")] * 2
    parking.subscribe.assert_not_called()
    parking.getAllSubscriptionResults.assert_not_called()
