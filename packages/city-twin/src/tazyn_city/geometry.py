"""Street geometry + road attributes for the dashboard map.

One record per street (both directions merged), with:
- `l`  = [lanes in drawing direction, lanes in the opposite direction (0 = one-way)]
- `ls` = 1 if the lane count comes from an OpenStreetMap `lanes*` tag, 0 if it is SUMO's default for the road
         class (only ~5 % of Taza's streets carry a lanes tag — the UI must show the difference)
- `v`  = speed limit used by the simulation, km/h; `vs` = 1 if from an OSM `maxspeed` tag, else class default
- `junctions` = junction area polygons, flat [x0, y0, x1, y1, ...]
- `cap`= ESTIMATED capacity, vehicles/hour, both directions = total lanes * `lane_capacity_vph` (an assumption
         stated in city.toml; not a measurement)
"""

from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from itertools import pairwise
from pathlib import Path
from typing import Any

import sumolib

from .config import CityConfig
from .signal_groups import build_group_map, signal_heads

GEOMETRY_VERSION = 5  # 5: signal heads per incoming road at smart crossroads
_TAGS = ("lanes", "lanes:forward", "lanes:backward", "maxspeed", "oneway")


def osm_way_tags(osm: Path) -> dict[str, dict[str, str]]:
    """OSM way id -> the few tags the map needs (from the committed extract)."""
    out: dict[str, dict[str, str]] = {}
    for _, el in ET.iterparse(osm, events=("end",)):  # noqa: S314 - committed OSM extract, reviewed on refresh
        if el.tag == "way":
            tags = {t.get("k", ""): t.get("v", "") for t in el.iter("tag") if t.get("k") in _TAGS}
            if tags:
                out[el.get("id", "")] = tags
            el.clear()
        elif el.tag == "node":
            el.clear()
    return out


def _orig(edge: sumolib.net.edge.Edge) -> str:
    return edge.getLane(0).getParams().get("origId", "").split(" ")[0]


def network_geometry(cfg: CityConfig, net_path: Path) -> dict[str, Any]:
    cache = net_path.with_suffix(".geometry.json")
    if cache.exists() and cache.stat().st_mtime >= net_path.stat().st_mtime:
        geo = json.loads(cache.read_text(encoding="utf-8"))
        if geo.get("version") == GEOMETRY_VERSION:
            return geo
    net = sumolib.net.readNet(str(net_path), withPrograms=True)
    tags = osm_way_tags(cfg.osm_path)
    lane_cap = cfg.network.lane_capacity_vph
    xmin, ymin, xmax, ymax = net.getBoundary()
    streets = []
    for e in net.getEdges():
        if e.getFunction() == "internal":
            continue
        eid = e.getID()
        # "-X" is the opposite direction of OSM way segment "X": draw the pair once (from "X");
        # a "-X" without "X" is a one-way street mapped against the drawing direction, keep it.
        if eid.startswith("-") and net.hasEdge(eid[1:]):
            continue
        rev = net.getEdge("-" + eid) if net.hasEdge("-" + eid) else None
        t = tags.get(_orig(e), {})
        fwd, bwd = e.getLaneNumber(), (rev.getLaneNumber() if rev else 0)
        streets.append(
            {
                "k": (e.getType() or "").replace("highway.", ""),
                "n": e.getName() or "",
                "p": [round(v, 1) for p in e.getShape() for v in p],
                "l": [fwd, bwd],
                "ls": int(any(k.startswith("lanes") for k in t)),
                "v": round(e.getSpeed() * 3.6),
                "vs": int("maxspeed" in t),
                "cap": (fwd + bwd) * lane_cap,
            }
        )
    # Junction areas (SUMO's computed shapes) so the map has no gaps where streets meet.
    junctions = [
        [round(v, 1) for pt in n.getShape() for v in pt]
        for n in net.getNodes()
        if n.getType() != "dead_end" and len(n.getShape()) >= 3
    ]
    # ESTIMATED population per grid cell: the city total spread in proportion to residential street length.
    cell = cfg.population.cell_m
    res_len: dict[tuple[int, int], float] = {}
    for e in net.getEdges():
        if e.getFunction() != "internal" and (e.getType() or "").endswith(("residential", "living_street")):
            shape = e.getShape()
            for (ax, ay), (bx, by) in pairwise(shape):
                key = (int((ax + bx) / 2 // cell), int((ay + by) / 2 // cell))
                res_len[key] = res_len.get(key, 0.0) + ((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5
    total_len = sum(res_len.values()) or 1.0
    cells = [
        [round((cx + 0.5) * cell), round((cy + 0.5) * cell), round(cfg.city.population * length / total_len)]
        for (cx, cy), length in sorted(res_len.items())
    ]
    pois = []
    for poi in json.loads(cfg.poi_path.read_text(encoding="utf-8")):
        if poi["kind"] in ("crossing", "parking"):
            continue
        px, py = net.convertLonLat2XY(poi["lon"], poi["lat"])
        pois.append({"kind": poi["kind"], "name": poi["name"], "x": round(px, 1), "y": round(py, 1)})
    smart = json.loads((net_path.parent / "smart_junctions.json").read_text(encoding="utf-8"))
    for j in smart:
        j["x"], j["y"] = (round(v, 1) for v in net.getNode(j["sumo_id"]).getCoord())
        j["heads"] = signal_heads(net, build_group_map(net, j["id"], j["sumo_id"]))
    geo = {
        "version": GEOMETRY_VERSION,
        "city": cfg.city.id,
        "name": cfg.city.name,
        "attribution": cfg.city.attribution,
        "lane_capacity_vph": lane_cap,
        "bounds": [round(xmin, 1), round(ymin, 1), round(xmax, 1), round(ymax, 1)],
        "streets": streets,
        "junctions": junctions,
        "population": {
            "total": cfg.city.population,
            "source": cfg.city.population_source,
            "method": "estimate: city total spread by residential street length per cell",
            "cell_m": cell,
            "cells": [c for c in cells if c[2] > 0],
        },
        "pois": pois,
        "smart_junctions": smart,
    }
    cache.write_text(json.dumps(geo, ensure_ascii=False), encoding="utf-8")
    return geo
