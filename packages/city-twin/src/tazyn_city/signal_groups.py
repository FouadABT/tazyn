"""Signal-group maps: a TAZYN controller's two signal groups ("NS", "EW") -> SUMO link states.

The TAZYN controller decides the aspect of each group; SUMO only *displays* that decision. This module is
the translation between the two, so it is safety-relevant display code (ADR-0012):

* A link joins the group whose major green phase, in SUMO's own validated program for the crossroad,
  gives its approach green. Its green character is the one SUMO uses in that phase: ``G`` (priority) or
  ``g`` (must yield, e.g. a permissive left turn).
* :func:`validate` checks, independently of how the map was built, that (1) every controlled link is
  mapped exactly once, (2) no two conflicting links (SUMO's junction conflict table) are ever both ``G``,
  (3) no link is shown green where SUMO's own phase does not give it green, and (4) both groups control
  at least one link.
* Anything other than the aspects ``G`` / ``Y`` / ``R`` is shown as red.

Group names follow the controller (``NS`` / ``EW``): the group whose approaches run closer to the
north-south axis is ``NS``. Approach compass letters (N/S/E/W) say where traffic comes from.
"""

from __future__ import annotations

import json
import math
from collections import Counter
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import sumolib

from .fileio import write_if_changed

GROUPS = ("NS", "EW")
MAP_FILE = "signal_groups.json"
_ASPECTS = frozenset("GYR")
_PERMISSIVE = frozenset("GY")
_BACK_M = 20.0  # how far back along an approach to measure its direction of travel


@dataclass(frozen=True)
class LinkMap:
    index: int  # SUMO traffic-light link index
    from_edge: str
    group: str  # NS | EW
    approach: str  # N | S | E | W: where the traffic comes from
    green: str  # 'G' priority | 'g' yield


@dataclass(frozen=True)
class SignalGroupMap:
    junction_id: str
    tls_id: str
    n_links: int
    links: tuple[LinkMap, ...]

    def state(self, ns: str, ew: str) -> str:
        """SUMO state string for the controller's aspects.

        All red unless both aspects are known (G/Y/R) and not both permissive: the map never draws a
        conflicting pair, whatever it is given (safety review F5)."""
        out = ["r"] * self.n_links
        if ns not in _ASPECTS or ew not in _ASPECTS or (ns in _PERMISSIVE and ew in _PERMISSIVE):
            return "".join(out)
        for link in self.links:
            aspect = ns if link.group == "NS" else ew
            out[link.index] = link.green if aspect == "G" else "y" if aspect == "Y" else "r"
        return "".join(out)

    def approaches(self) -> dict[str, list[str]]:
        """Compass letter -> incoming edges (the approach detectors read these)."""
        out: dict[str, list[str]] = {}
        for link in self.links:
            edges = out.setdefault(link.approach, [])
            if link.from_edge not in edges:
                edges.append(link.from_edge)
        return out

    def to_dict(self) -> dict[str, Any]:
        return {
            "junction_id": self.junction_id,
            "tls_id": self.tls_id,
            "n_links": self.n_links,
            "links": [asdict(x) for x in self.links],
        }

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> SignalGroupMap:
        return cls(d["junction_id"], d["tls_id"], int(d["n_links"]), tuple(LinkMap(**x) for x in d["links"]))


def _travel_vector(edge: sumolib.net.edge.Edge) -> tuple[float, float]:
    """Direction of travel over the last ~20 m of an incoming edge (unit vector)."""
    shape = edge.getShape()
    x1, y1 = shape[-1]
    for x0, y0 in reversed(shape[:-1]):
        if math.hypot(x1 - x0, y1 - y0) >= _BACK_M:
            break
    dx, dy = x1 - x0, y1 - y0
    n = math.hypot(dx, dy) or 1.0
    return dx / n, dy / n


def build_group_map(net: sumolib.net.Net, junction_id: str, tls_id: str) -> SignalGroupMap:
    """Derive the two-group map of one crossroad from SUMO's own program (see module docstring)."""
    tls = net.getTLS(tls_id)
    conns = tls.getConnections()  # (in lane, out lane, link index)
    programs = tls.getPrograms()
    if not programs:
        raise ValueError(f"{junction_id}: traffic light {tls_id} has no program")
    phases = [p.state for p in programs[sorted(programs)[0]].getPhases()]
    greens = [i for i, s in enumerate(phases) if any(c in "Gg" for c in s)]

    by_edge: dict[str, list[int]] = {}
    for in_lane, _out_lane, idx in conns:
        by_edge.setdefault(in_lane.getEdge().getID(), []).append(idx)

    # Each approach joins the green phase that gives most of its links green (ties: earlier phase).
    phase_of: dict[str, int] = {}
    for edge, idxs in by_edge.items():
        counts = [(sum(phases[p][i] in "Gg" for i in idxs), -p) for p in greens]
        best = max(counts)
        if best[0] == 0:
            raise ValueError(f"{junction_id}: approach {edge} is never green in SUMO's program")
        phase_of[edge] = -best[1]
    used = sorted(set(phase_of.values()))
    if len(used) != 2:
        raise ValueError(f"{junction_id}: needs {len(used)} signal groups; the TAZYN controller has two")

    vec = {e: _travel_vector(net.getEdge(e)) for e in by_edge}
    ns_ness = {p: sum(abs(vec[e][1]) for e in by_edge if phase_of[e] == p) / max(
        1, sum(1 for e in by_edge if phase_of[e] == p)) for p in used}  # fmt: skip
    ns_phase = max(used, key=lambda p: (ns_ness[p], -p))
    group_of_phase = {p: ("NS" if p == ns_phase else "EW") for p in used}

    links: list[LinkMap] = []
    for in_lane, _out_lane, idx in conns:
        edge = in_lane.getEdge().getID()
        phase = phase_of[edge]
        group = group_of_phase[phase]
        dx, dy = vec[edge]
        approach = ("N" if dy < 0 else "S") if group == "NS" else ("E" if dx < 0 else "W")
        char = phases[phase][idx]
        links.append(LinkMap(idx, edge, group, approach, char if char in "Gg" else "r"))
    links.sort(key=lambda x: x.index)
    return SignalGroupMap(junction_id, tls_id, len(phases[0]), tuple(links))


def _prohibits(node: Any, a: int, b: int) -> bool:
    """Right-of-way prohibition between junction links a and b, in either direction (SUMO response bits)."""
    pa, pb = node._prohibits.get(a, ""), node._prohibits.get(b, "")  # sumolib has no public getter
    return (len(pb) > a and pb[-(a + 1)] == "1") or (len(pa) > b and pa[-(b + 1)] == "1")


def validate(m: SignalGroupMap, net: sumolib.net.Net) -> list[str]:
    """Independent checks of a map against SUMO's conflict table and program. Empty list = valid."""
    problems: list[str] = []
    seen = Counter(x.index for x in m.links)
    missing = sorted(set(range(m.n_links)) - set(seen))
    dupes = sorted(i for i, n in seen.items() if n > 1)
    if missing or dupes:
        problems.append(f"{m.junction_id}: links unmapped {missing} / mapped twice {dupes}")
    for g in GROUPS:
        if not any(x.group == g for x in m.links):
            problems.append(f"{m.junction_id}: group {g} controls no link")

    tls = net.getTLS(m.tls_id)
    programs = tls.getPrograms()
    phases = [p.state for p in programs[sorted(programs)[0]].getPhases()]
    if any(len(p) != m.n_links for p in phases):
        problems.append(f"{m.junction_id}: map has {m.n_links} links, SUMO's program has {len(phases[0])}")
    # Resolve every controlled link to its connection and the junction's own link index. Anything that does
    # not resolve is a problem, never silently skipped (safety review F4).
    junction_index: dict[int, int] = {}
    node = None
    for in_lane, out_lane, idx in tls.getConnections():
        conn = next((c for c in in_lane.getOutgoing() if c.getToLane() == out_lane and c.getTLLinkIndex() == idx), None)
        if conn is None:
            problems.append(f"{m.junction_id}: link {idx} does not resolve to a connection")
            continue
        n = conn.getFrom().getToNode()
        if n.getID() != m.tls_id:
            problems.append(f"{m.junction_id}: link {idx} belongs to node {n.getID()}, not {m.tls_id} (unsupported)")
            continue
        node = n
        j = n.getLinkIndex(conn)
        if j < 0:
            problems.append(f"{m.junction_id}: link {idx} has no junction link index (pedestrian link?)")
            continue
        junction_index[idx] = j
    if missing_conn := sorted(set(range(m.n_links)) - set(junction_index)):
        problems.append(f"{m.junction_id}: links without a checked conflict row {missing_conn}")

    for ns, ew in (("G", "R"), ("R", "G")):
        state = m.state(ns, ew)
        # (2) conflicting links are never both priority-green. "Conflicting" = SUMO's foe relation (crossing
        # or merging) or a right-of-way prohibition in either direction.
        prio = [i for i, ch in enumerate(state) if ch == "G" and i in junction_index]
        for a in prio:
            for b in prio:
                if a < b and node is not None:
                    ja, jb = junction_index[a], junction_index[b]
                    if node.areFoes(ja, jb) or node.areFoes(jb, ja) or _prohibits(node, ja, jb):
                        problems.append(f"{m.junction_id}: conflicting links {a} and {b} both 'G' ({ns}/{ew})")
        # (3) never green where SUMO's own phase for that group does not show green ('G' only where 'G')
        lit = {i for i, ch in enumerate(state) if ch in "Gg"}
        if not any(
            all(i < len(p) and p[i] in "Gg" for i in lit) and all(p[i] == "G" for i in lit if state[i] == "G")
            for p in phases
        ):
            problems.append(f"{m.junction_id}: state {state} ({ns}/{ew}) matches no phase of SUMO's program")
    return problems


def build_signal_maps(net: sumolib.net.Net, smart: list[dict[str, Any]], out_dir: Path) -> list[SignalGroupMap]:
    """Build, validate and write the maps for every smart crossroad. Raises if any map is invalid."""
    maps = [build_group_map(net, j["id"], j["sumo_id"]) for j in smart]
    problems = [p for m in maps for p in validate(m, net)]
    if problems:
        raise ValueError("signal-group maps failed validation: " + "; ".join(problems))
    write_if_changed(out_dir / MAP_FILE, json.dumps([m.to_dict() for m in maps], indent=1))
    return maps


def load_signal_maps(out_dir: Path) -> list[SignalGroupMap]:
    return [SignalGroupMap.from_dict(d) for d in json.loads((out_dir / MAP_FILE).read_text(encoding="utf-8"))]


def signal_heads(net: sumolib.net.Net, m: SignalGroupMap) -> list[dict[str, Any]]:
    """Where to draw the signals of one crossroad on the map: one head per incoming road.

    Each head sits just right of the road's stop line (the end of its lanes) and lists the SUMO link indexes
    it governs, so the dashboard colours it from the *displayed* link states. Drawing only; never used to
    decide anything.
    """
    by_edge: dict[str, list[LinkMap]] = {}
    for link in m.links:
        by_edge.setdefault(link.from_edge, []).append(link)
    heads = []
    for edge_id, links in by_edge.items():
        lanes = net.getEdge(edge_id).getLanes()
        right, left = lanes[0].getShape(), lanes[-1].getShape()  # SUMO lane 0 is the rightmost
        (ax, ay), (bx, by) = right[-2], right[-1]
        n = math.hypot(bx - ax, by - ay) or 1.0
        ux, uy = (bx - ax) / n, (by - ay) / n  # direction of travel at the stop line
        w0, wn = lanes[0].getWidth() / 2, lanes[-1].getWidth() / 2
        lx, ly = left[-1]
        heads.append(
            {
                "edge": edge_id,
                "group": links[0].group,
                "approach": links[0].approach,
                "links": sorted(link.index for link in links),
                "x": round(bx + uy * (w0 + 1.5), 1),  # right-hand side of the road, facing the traffic
                "y": round(by - ux * (w0 + 1.5), 1),
                "dir": [round(ux, 3), round(uy, 3)],
                "stop": [
                    round(bx + uy * w0, 1),
                    round(by - ux * w0, 1),
                    round(lx - uy * wn, 1),
                    round(ly + ux * wn, 1),
                ],
            }
        )
    return heads
