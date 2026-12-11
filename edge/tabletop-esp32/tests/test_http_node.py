"""Polling node: the lamps follow the node rules whatever the network does."""

from __future__ import annotations

from tazyn_tabletop.http_node import Node
from tazyn_tabletop.node_logic import WATCHDOG_MS

RED, GREEN, OFF = (True, False, False), (False, False, True), (False, False, False)


class Lamps:
    def __init__(self) -> None:
        self.now = None

    def show(self, lamps) -> None:
        self.now = lamps


def test_lamps_fall_back_to_flashing_red_when_no_command_arrives_even_if_the_network_is_stuck():
    t = [0.0]
    lamps = Lamps()
    node = Node(lamps, clock=lambda: t[0])
    node.inbox.put_nowait("A 1 G R")
    node.refresh()
    assert lamps.now == (GREEN, RED) and node.status == {"after": 1, "shown": "GR", "link": "ok", "errors": 0}
    # the network thread is blocked: nothing arrives, but refresh() keeps running
    seen = set()
    for _ in range(40):
        t[0] += 0.05
        node.refresh()
        if t[0] * 1000 > WATCHDOG_MS + 60:
            seen.add(lamps.now)
    assert seen == {(RED, RED), (OFF, OFF)}  # flashing red, never a held green
    assert node.status["link"] == "lost" and node.status["shown"] == "FF"


def test_conflicting_and_replayed_lines_are_refused_by_the_node():
    lamps = Lamps()
    node = Node(lamps, clock=lambda: 0.0)
    for line in ("A 5 G R", "A 5 R G", "A 6 G G"):
        node.inbox.put_nowait(line)
    node.refresh()
    assert node.status["errors"] == 2 and node.status["shown"] == "FF"
