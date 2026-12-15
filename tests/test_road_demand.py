"""Morning-trip sample used by the advisory road planner."""

from pathlib import Path

import pytest

from tools.maps.road_demand import MorningTrips


def test_counts_complete_ordered_subpaths_once_per_vehicle(tmp_path: Path) -> None:
    path = tmp_path / "trips.xml"
    path.write_text(
        '<routes><vehicle depart="28800"><route edges="aa a b c a b"/></vehicle>'
        '<vehicle depart="32399.5"><route edges="b x a b"/></vehicle></routes>'
    )
    trips = MorningTrips(path)
    assert trips.count == 2
    assert trips.matches(["a", "b"]) == 2
    assert trips.matches(["b", "a"]) == 0
    assert trips.matches(["a", "c"]) == 0
    assert trips.matches(["b", "c"]) == 1
    assert trips.matches(["x", "a", "b"]) == 1
    assert trips.matches([]) == 0


@pytest.mark.parametrize(
    "source",
    [
        "<routes/>",
        '<vehicle depart="28800"/>',
        '<vehicle depart="32400"><route edges="a b"/></vehicle>',
        '<vehicle depart="28799"><route edges="a b"/></vehicle>',
    ],
)
def test_reject_wrong_demand(tmp_path: Path, source: str) -> None:
    path = tmp_path / "invalid.xml"
    path.write_text(source)
    with pytest.raises(ValueError):
        MorningTrips(path)
