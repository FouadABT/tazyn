"""Road signs for the map.

`mapped`    = present in OpenStreetMap (for Taza: only pedestrian crossings).
`suggested` = derived by rule from the street network, as input for an engineer's review. NOT a survey of
              existing signs and NOT a signing plan: priorities come from SUMO's junction model.

Rules (deliberately simple):
- signal    : TAZYN simulated signal at each smart junction.
- yield     : roundabout entries; minor approaches of priority junctions.
- stop      : minor residential/service approach onto a road with a limit >= 60 km/h.
- roundabout: on each roundabout entry.
- no_entry / one_way: both ends of one-way streets (not service roads).
- speed     : where the limit changes along tertiary-or-higher roads.
- crossing  : pedestrian crossings mapped in OSM.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import sumolib

from .config import CityConfig

MAIN = ("primary", "secondary", "tertiary", "trunk")


def _end_pose(edge: sumolib.net.edge.Edge, at_end: bool, offset_m: float) -> tuple[float, float, int]:
    """Point beside the edge (right-hand side of travel) at its end or start, and travel heading in degrees."""
    shape = edge.getShape()
    (x0, y0), (x1, y1) = (shape[-2], shape[-1]) if at_end else (shape[0], shape[1])
    px, py = (x1, y1) if at_end else (x0, y0)
    dx, dy = x1 - x0, y1 - y0
    n = math.hypot(dx, dy) or 1.0
    side = edge.getLaneNumber() * 1.6 + offset_m
    back = 6.0 if at_end else -6.0  # a few metres before the junction / after the start
    x = px - dx / n * back + dy / n * side
    y = py - dy / n * back - dx / n * side
    return round(x, 1), round(y, 1), round(math.degrees(math.atan2(dx, dy)) % 360)


def _cls(edge: sumolib.net.edge.Edge) -> str:
    return (edge.getType() or "").replace("highway.", "").replace("_link", "")


def derive_signs(cfg: CityConfig, net: sumolib.net.Net, smart_ids: set[str]) -> list[dict]:
    signs: list[dict] = []

    def add(kind: str, edge: sumolib.net.edge.Edge, at_end: bool = True, source: str = "suggested", **extra) -> None:
        x, y, a = _end_pose(edge, at_end, 1.5)
        signs.append({"k": kind, "x": x, "y": y, "a": a, "s": source, "st": edge.getName() or "", **extra})

    rb_edges: set[str] = set()
    rb_nodes: set[str] = set()
    for rb in net.getRoundabouts():
        rb_edges.update(rb.getEdges())
        rb_nodes.update(rb.getNodes())

    for node in net.getNodes():
        incoming = [e for e in node.getIncoming() if e.getFunction() != "internal"]
        if node.getID() in smart_ids:
            for e in incoming:
                add("signal", e, source="simulated")
            continue
        if node.getID() in rb_nodes:
            for e in incoming:
                if e.getID() not in rb_edges:
                    add("roundabout", e)
                    add("yield", e)
            continue
        if node.getType() != "priority" or len(incoming) < 2 or len(node.getOutgoing()) < 2:
            continue
        top = max(e.getPriority() for e in incoming)
        major_kmh = max(e.getSpeed() for e in incoming if e.getPriority() == top) * 3.6
        for e in incoming:
            if e.getPriority() < top:
                minor_local = _cls(e) in ("residential", "service", "living_street", "unclassified")
                add("stop" if major_kmh >= 60 and minor_local else "yield", e)

    for e in net.getEdges():
        if e.getFunction() == "internal" or e.getID() in rb_edges:
            continue
        cls = _cls(e)
        eid = e.getID()
        one_way = not net.hasEdge(eid[1:] if eid.startswith("-") else "-" + eid)
        if one_way and cls not in ("service", "motorway", "trunk") and e.getLength() > 40:
            add("one_way", e, at_end=False)
            # faces drivers who would enter against the flow: placed at the downstream end, turned around
            x, y, a = _end_pose(e, True, -(e.getLaneNumber() * 3.2 + 1.5))
            signs.append(
                {"k": "no_entry", "x": x, "y": y, "a": (a + 180) % 360, "s": "suggested", "st": e.getName() or ""}
            )
        if cls in MAIN:
            kmh = round(e.getSpeed() * 3.6)
            prev = [p for p in e.getFromNode().getIncoming() if p.getFunction() != "internal" and _cls(p) in MAIN]
            if prev and all(round(p.getSpeed() * 3.6) != kmh for p in prev) and e.getLength() > 60:
                add("speed", e, at_end=False, v=kmh)

    for poi in json.loads(cfg.poi_path.read_text(encoding="utf-8")):
        if poi["kind"] == "crossing":
            x, y = net.convertLonLat2XY(poi["lon"], poi["lat"])
            signs.append({"k": "crossing", "x": round(x, 1), "y": round(y, 1), "a": 0, "s": "mapped", "st": ""})
    return signs


def signs_cached(cfg: CityConfig, net_path: Path) -> list[dict]:
    cache = net_path.with_suffix(".signs.json")
    if cache.exists() and cache.stat().st_mtime >= net_path.stat().st_mtime:
        return json.loads(cache.read_text(encoding="utf-8"))
    net = sumolib.net.readNet(str(net_path))
    smart = {j["sumo_id"] for j in json.loads((net_path.parent / "smart_junctions.json").read_text(encoding="utf-8"))}
    signs = derive_signs(cfg, net, smart)
    cache.write_text(json.dumps(signs, ensure_ascii=False), encoding="utf-8")
    return signs
