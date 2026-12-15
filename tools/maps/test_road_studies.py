"""Small offline checks for directed route selection and the published Taza sketches."""

import json
import math
from collections import Counter

from tools.maps.road_studies import OUTPUT, Candidate, Road, bypass, choose, compact, shortest


def test_shortest_keeps_arrivals_distinct_and_obeys_turn_restrictions() -> None:
    # Fastest arrival at the crossing cannot turn towards the goal.
    roads = {
        "short": Road("a", "j", 60, ()),
        "long": Road("a", "j", 90, ("exit",)),
        "exit": Road("j", "b", 60, ()),
        "detour": Road("a", "b", 180, ()),
        "reverse": Road("b", "a", 10, ()),
    }
    assert list(shortest(roads, ["short", "long", "detour"], {"b"})) == [(150, ("long", "exit"))]
    assert list(shortest(roads, ["short"], {"b"})) == []
    assert list(shortest(roads, ["short", "long"], {"b"}, 140)) == []


def test_shorter_route_away_from_crossing_wins() -> None:
    roads = {
        "in": Road("a", "j", 90, ("exit",)),
        "exit": Road("j", "b", 80, ()),
        "other": Road("a", "k", 60, ("through",)),
        "through": Road("k", "b", 80, ()),
    }
    assert list(shortest(roads, ["in", "other"], {"b"})) == [(140, ("other", "through"))]


def test_reject_straight_through_and_marginal_shortcuts() -> None:
    assert not bypass((-100, 0), (100, 0), (0, 0), 290)
    assert not bypass((0, 0), (100, 0), (50, 80), 110)
    assert not bypass((0, 0), (800, 0), (400, 80), 833)
    assert bypass((0, 0), (100, 0), (50, 80), 160)


def test_retain_demand_leader_and_short_matched_link() -> None:
    candidates = [
        Candidate((0, 0), (length, 0), (str(length),), 600, length, count)
        for length, count in [(400, 70), (200, 20), (205, 18), (90, 1), (50, 0)]
    ]
    assert [r.trips for r in choose(candidates, limit=2)] == [70, 1]
    assert choose(candidates) == choose(candidates[::-1])
    assert len(choose(candidates)) == len(candidates)


def test_simplification_keeps_the_bend() -> None:
    assert compact([(0, 0), (1, 2), (10, 20), (10, 50)]) == [(0, 0), (10, 20), (10, 50)]


def test_published_asset_is_consistent_without_local_sumo_artifacts() -> None:
    data = json.loads(OUTPUT.read_text(encoding="utf-8"))
    studies = data["studies"]
    assert data["city"] == "city:taza"
    assert len({r["id"] for r in studies}) == len(studies)
    assert len({r["junctionId"] for r in studies}) == 5
    assert max(Counter((r["junctionId"], r["approach"]) for r in studies).values()) <= 30
    for row in studies:
        assert row["approach"] in ("N", "S", "W", "E")
        assert 0 <= row["trips"] <= data["tripCount"]
        assert len(row["via"]) >= 2
        shape, link = row["existing"], row["link"]
        assert len(shape) >= 6 and len(shape) % 2 == 0
        assert link == shape[:2] + shape[-2:]
        assert all(math.isfinite(v) for v in shape)
        direct = math.dist(link[:2], link[2:])
        assert row["distance"] - direct >= max(20, row["distance"] * 0.05) - 0.2
