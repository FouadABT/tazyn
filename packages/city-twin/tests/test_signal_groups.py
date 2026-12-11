"""Signal-group maps (ADR-0012): the controller's NS/EW aspects -> SUMO link states, validated against SUMO.

Safety-relevant display code: these tests prove, on the real Taza network, that no conflicting links are
ever both priority-green, that nothing is lit that SUMO's own program would not light, and that anything
unknown is shown red. A deliberately corrupted map must be rejected.
"""

from __future__ import annotations

import json
from dataclasses import replace

import pytest
import sumolib

from tazyn_city.signal_groups import (
    GROUPS,
    MAP_FILE,
    SignalGroupMap,
    build_signal_maps,
    load_signal_maps,
    validate,
)

ASPECTS = ("G", "Y", "R")


@pytest.fixture(scope="module")
def net(taza_build):
    return sumolib.net.readNet(str(taza_build.net_path), withPrograms=True)


@pytest.fixture(scope="module")
def smart(taza_build):
    return json.loads((taza_build.net_path.parent / "smart_junctions.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def maps(net, smart, taza_build) -> list[SignalGroupMap]:
    return build_signal_maps(net, smart, taza_build.net_path.parent)


def test_every_taza_smart_crossroad_has_a_valid_two_group_map(maps, net, smart):
    assert [m.junction_id for m in maps] == [j["id"] for j in smart]
    for m in maps:
        assert validate(m, net) == []
        assert {x.group for x in m.links} == set(GROUPS)
        assert sorted(x.index for x in m.links) == list(range(m.n_links))


def test_state_follows_the_controller_aspects(maps):
    for m in maps:
        for ns in ASPECTS:
            for ew in ASPECTS:
                state = m.state(ns, ew)
                assert len(state) == m.n_links
                if ns in "GY" and ew in "GY":  # a conflicting pair is never drawn (F5)
                    assert set(state) == {"r"}
                    continue
                for link in m.links:
                    aspect = ns if link.group == "NS" else ew
                    expected = {"G": link.green, "Y": "y", "R": "r"}[aspect]
                    assert state[link.index] == expected
                # The controller never shows both groups green; the map must not create green for a red group.
                if ns != "G":
                    assert all(state[x.index] not in "Gg" for x in m.links if x.group == "NS")


@pytest.mark.parametrize("bad", ["", "X", "g", "GREEN", "?"])
def test_unknown_aspects_are_shown_red(maps, bad):
    for m in maps:
        assert set(m.state(bad, bad)) == {"r"}


def test_all_red_and_yellow(maps):
    for m in maps:
        assert set(m.state("R", "R")) == {"r"}
        assert {m.state("Y", "R")[x.index] for x in m.links if x.group == "NS"} == {"y"}


def test_a_corrupted_map_is_rejected(maps, net):
    m = maps[0]
    # Everything in one group, all priority-green: crossing movements would conflict.
    bad = replace(m, links=tuple(replace(x, group="NS", green="G") for x in m.links))
    problems = validate(bad, net)
    assert any("conflicting links" in p for p in problems)
    assert any("controls no link" in p for p in problems)
    # A link mapped twice and one left unmapped.
    dup = replace(m, links=(*m.links[:-1], replace(m.links[0])))
    assert any("unmapped" in p for p in validate(dup, net))


def test_maps_round_trip_through_the_build_directory(maps, taza_build):
    assert (taza_build.net_path.parent / MAP_FILE).exists()
    assert load_signal_maps(taza_build.net_path.parent) == maps


def test_approaches_are_compass_letters_with_incoming_edges(maps):
    for m in maps:
        app = m.approaches()
        assert set(app) <= {"N", "S", "E", "W"} and app
        assert all(edges for edges in app.values())


def test_every_mapped_link_turns_green_in_its_group(maps):
    """ADR-0012: no link stays red for ever because its group's phase never lights it (F12)."""
    for m in maps:
        assert all(x.green in "Gg" for x in m.links), m.junction_id


@pytest.mark.parametrize(("ns", "ew"), [("G", "G"), ("G", "Y"), ("Y", "Y"), ("Y", "G")])
def test_the_map_never_draws_a_conflicting_pair(maps, ns, ew):
    """F5: whatever it is given, the map itself refuses to light both groups."""
    for m in maps:
        assert set(m.state(ns, ew)) == {"r"}


def test_links_that_cannot_be_checked_are_rejected(maps, net):
    """F4: a link the validator cannot resolve against SUMO's conflict table is a problem, never skipped."""
    m = maps[0]
    extra = replace(m, n_links=m.n_links + 1, links=(*m.links, replace(m.links[0], index=m.n_links)))
    problems = validate(extra, net)
    assert any("SUMO's program has" in p for p in problems)
    assert any("without a checked conflict row" in p for p in problems)
    # A map pointed at another crossroad's traffic light does not validate either.
    other = replace(m, tls_id=maps[1].tls_id)
    assert validate(other, net)


def test_signal_heads_cover_every_link_once_and_sit_at_the_stop_line(net, maps):
    from tazyn_city.signal_groups import signal_heads

    for m in maps:
        heads = signal_heads(net, m)
        assert {h["group"] for h in heads} == set(GROUPS), m.junction_id
        links = sorted(i for h in heads for i in h["links"])
        assert links == sorted(link.index for link in m.links), m.junction_id
        node = net.getNode(m.tls_id).getCoord()
        for h in heads:
            assert h["group"] == next(lk.group for lk in m.links if lk.from_edge == h["edge"])
            x0, y0, x1, y1 = h["stop"]
            width = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
            assert 2.0 <= width <= 3.5 * net.getEdge(h["edge"]).getLaneNumber() + 0.5
            # the stop line is near the crossroad, the head a couple of metres beside it
            assert ((x0 - node[0]) ** 2 + (y0 - node[1]) ** 2) ** 0.5 < 80
            assert ((h["x"] - x0) ** 2 + (h["y"] - y0) ** 2) ** 0.5 < 3.0
