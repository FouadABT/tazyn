"""Ambulance routes for the E11 preemption demo, on the real Taza network."""

from __future__ import annotations

import itertools
import json
import random

import pytest
import sumolib

from tazyn_city.emergency import plan_route
from tazyn_city.signal_groups import build_signal_maps


@pytest.fixture(scope="module")
def net(taza_build):
    return sumolib.net.readNet(str(taza_build.net_path), withPrograms=True)


@pytest.fixture(scope="module")
def maps(net, taza_build):
    smart = json.loads((taza_build.net_path.parent / "smart_junctions.json").read_text(encoding="utf-8"))
    return build_signal_maps(net, smart, taza_build.net_path.parent)


def test_every_approach_of_every_smart_crossroad_gets_a_connected_route_through_it(net, maps):
    for m in maps:
        for letter, entries in m.approaches().items():
            route = plan_route(net, m, letter, random.Random(1))
            assert len(set(route)) == len(route), "no loops"
            assert any(e in route for e in entries), f"{m.junction_id} {letter}: route misses the approach"
            entry = next(e for e in route if e in entries)
            assert route[-1] != entry, "the route must leave the crossroad"
            for a, b in itertools.pairwise(route):
                assert net.getEdge(b) in net.getEdge(a).getOutgoing(), f"{a} -> {b} is not connected"
            assert all(net.getEdge(e).allows("emergency") for e in route)


def test_unknown_approach_is_refused(net, maps):
    m = maps[0]
    missing = next((x for x in "NSEW" if x not in m.approaches()), "X")
    with pytest.raises(ValueError, match="has no approach"):
        plan_route(net, m, missing, random.Random(1))
