"""Pack the existing Taza study's simulated 08:00 departures and corridor arrival offsets.

Read-only with respect to SUMO runs and the road catalogue. The new static file contains
integer deciseconds, vehicle ordinals and map keys, with no machine paths or trip identifiers.
"""

from __future__ import annotations

import hashlib
import json
import re
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path
from typing import Any

import sumolib
from sumolib.geomhelper import polyLength

ROOT = Path(__file__).resolve().parents[2]
CITY = ROOT / "artifacts/city/taza"
PUBLIC = ROOT / "apps/command-center/public/taza"
ROUTES = CITY / "run3-h08-09/h08.rou.xml"


def build() -> dict[str, Any]:
    studies = json.loads((PUBLIC / "road-studies.json").read_bytes())
    rows = [x for x in studies["studies"] if x["trips"]]
    groups = json.loads((CITY / "signal_groups.json").read_bytes())
    heads = {item["from_edge"]: f"{g['junction_id']}/{item['approach']}" for g in groups for item in g["links"]}
    net = sumolib.net.readNet(str(CITY / "taza.net.xml"))
    starts: dict[str, list[dict[str, Any]]] = defaultdict(list)
    candidates: dict[str, dict[str, Any]] = {}
    for row in rows:
        path = row["via"]
        key = f"{row['junctionId']}/{row['approach']}"
        if sum(heads.get(edge) == key for edge in path[:-1]) != 1:
            raise ValueError(f"Approach mismatch for {row['id']}")
        starts[path[0]].append(row)
        end = net.getEdge(path[-1]).getToNode().getID()
        candidates[row["id"]] = {"arm": key, "end": end, "link": row["link"], "matches": []}

    source = ROUTES.read_bytes()
    if not re.search(rb'<seed value="2034"\s*/>', source):
        raise ValueError("Expected the Taza 08:00 demand seed 2034")
    trips = ET.fromstring(source).findall("vehicle")  # noqa: S314 - local SUMO output
    if len(trips) != studies["tripCount"]:
        raise ValueError("Demand and road catalogue cover different populations")
    departures: list[int] = []
    arms: dict[str, list[tuple[int, int]]] = defaultdict(list)
    merges: dict[str, list[tuple[int, int]]] = {c["end"]: [] for c in candidates.values()}
    edges: dict[str, tuple[str, float]] = {}
    for ident, trip in enumerate(trips):
        depart = float(trip.attrib["depart"]) - 8 * 3600
        route = trip.find("route")
        if not 0 <= depart < 3600 or route is None:
            raise ValueError("Missing scheduled morning route")
        departures.append(round(depart * 10))
        path = route.attrib["edges"].split()
        times = [0.0]
        seen: set[str] = set()
        for i, edge in enumerate(path):
            if edge not in edges:
                road = net.getEdge(edge)
                seconds = polyLength(road.getShape(includeJunctions=True)) / road.getSpeed()
                edges[edge] = road.getToNode().getID(), seconds
            end, seconds = edges[edge]
            times.append(times[-1] + seconds * 10)
            if edge in heads and i + 1 < len(path):
                if heads[edge] in seen:
                    raise ValueError("Repeated approach in a single trip")
                seen.add(heads[edge])
                arms[heads[edge]].append((ident, round(times[-1])))
            if end in merges:
                merges[end].append((ident, round(times[-1])))
        matched: set[str] = set()
        for i, edge in enumerate(path):
            for row in starts.get(edge, []):
                key, via = row["id"], row["via"]
                if key not in matched and path[i : i + len(via)] == via:
                    matched.add(key)
                    candidates[key]["matches"].append((ident, round(times[i]), round(times[i + len(via)])))

    for row in rows:
        key = row["id"]
        matches = candidates[key]["matches"]
        if len(matches) != row["trips"]:
            raise ValueError(f"Full-route match count changed for {key}")
        # Prefixes are nested: increasing adoption never sends an earlier switcher back to the old road.
        matches.sort(key=lambda match, k=key: hashlib.blake2s(f"{k}/{match[0]}".encode()).digest())
    return {"version": 1, "seed": 2034, "departures": departures, "arms": arms, "merges": merges, "studies": candidates}


if __name__ == "__main__":
    data = build()
    output = PUBLIC / "road-experiment.json"
    output.write_text(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    print(len(data["departures"]), "departures,", len(data["studies"]), "studies,", output.stat().st_size, "bytes")
