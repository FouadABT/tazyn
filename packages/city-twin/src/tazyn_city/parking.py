"""Parking areas of the city twin.

REAL: positions (OSM amenity=parking; on-street zones are placed at real destinations such as markets).
ASSUMED: all capacities and parking behaviour (city.toml [parking]). Simulation only.
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path

import sumolib
import traci
import traci.constants as tc

from .config import CityConfig
from .fileio import write_if_changed


@dataclass(frozen=True)
class ParkingArea:
    id: str  # SUMO parkingArea id
    name: str
    kind: str  # "lot" (OSM car park) | "street" (assumed on-street zone at a destination)
    capacity: int
    capacity_source: str  # "osm" | "assumed"
    edge: str
    x: float
    y: float
    serves: str  # destination kind it serves, "" for a plain car park


def parking_count_reader(areas: list[ParkingArea], *, realtime: bool) -> Callable[[], dict[str, int]]:
    """Bind once per SUMO run, then read on the TraCI owner thread after each simulation step."""
    parking = traci.parkingarea
    # SUMO 1.29 uses this variable for parkingarea.getVehicleCount, including parked vehicles from prior steps.
    count_var = tc.VAR_STOP_STARTING_VEHICLES_NUMBER
    subscribed: set[str] = set()
    if realtime:
        for area in areas:
            try:
                parking.subscribe(area.id, (count_var,))
            except traci.TraCIException:
                continue  # Recoverable subscription rejection. Keep direct reads for this area.
            subscribed.add(area.id)

    def read() -> dict[str, int]:
        results = parking.getAllSubscriptionResults() if subscribed else {}
        counts = {}
        for area in areas:
            value = results.get(area.id, {}).get(count_var) if area.id in subscribed else None
            counts[area.id] = parking.getVehicleCount(area.id) if value is None else value
        return counts

    return read


def load_pois(cfg: CityConfig) -> list[dict]:
    return json.loads(cfg.poi_path.read_text(encoding="utf-8"))


def _nearest_edge(net: sumolib.net.Net, x: float, y: float) -> sumolib.net.edge.Edge | None:
    best = None
    for e, d in net.getNeighboringEdges(x, y, 120):
        if e.getFunction() == "internal" or e.getLength() < 30 or not e.allows("passenger"):
            continue
        if e.getType().endswith(("motorway", "trunk", "motorway_link", "trunk_link")):
            continue
        if best is None or d < best[1]:
            best = (e, d)
    return best[0] if best else None


def build_parking(cfg: CityConfig, net: sumolib.net.Net, out_dir: Path) -> list[ParkingArea]:
    areas: list[ParkingArea] = []
    used: set[str] = set()
    opt = cfg.parking
    for poi in load_pois(cfg):
        kind = poi["kind"]
        if kind != "parking" and kind not in opt.street_parking_at:
            continue
        x, y = net.convertLonLat2XY(poi["lon"], poi["lat"])
        edge = _nearest_edge(net, x, y)
        if edge is None or edge.getID() in used:
            continue
        used.add(edge.getID())
        lot = kind == "parking"
        cap = poi.get("capacity") or (opt.lot_capacity if lot else opt.street_capacity)
        name = poi["name"] or (f"Car park, {edge.getName()}" if lot and edge.getName() else kind.replace("_", " "))
        areas.append(
            ParkingArea(
                id=f"pa_{len(areas)}",
                name=name if lot else f"Street parking — {name}",
                kind="lot" if lot else "street",
                capacity=int(cap),
                capacity_source="osm" if "capacity" in poi else "assumed",
                edge=edge.getID(),
                x=round(x, 1),
                y=round(y, 1),
                serves="" if lot else kind,
            )
        )
    rows = []
    for a in areas:
        length = net.getEdge(a.edge).getLength()
        start, end = max(2.0, length * 0.2), max(12.0, min(length - 2.0, length * 0.8))
        rows.append(
            f'  <parkingArea id="{a.id}" lane="{a.edge}_0" startPos="{start:.1f}" endPos="{end:.1f}" '
            f'roadsideCapacity="{a.capacity}" friendlyPos="true"/>'
        )
    write_if_changed(out_dir / "parking.add.xml", "<additional>\n" + "\n".join(rows) + "\n</additional>\n")
    write_if_changed(out_dir / "parking.json", json.dumps([asdict(a) for a in areas], ensure_ascii=False))
    return areas


def nearest_with_space(
    areas: list[ParkingArea], free: dict[str, int], x: float, y: float, max_m: float
) -> tuple[ParkingArea | None, bool]:
    """Nearest parking with a free space within `max_m` of (x, y); second value = True when a nearer one was full."""
    ranked = sorted(((math.hypot(a.x - x, a.y - y), a) for a in areas), key=lambda t: t[0])
    skipped_full = False
    for d, a in ranked:
        if d > max_m:
            break
        if free.get(a.id, 0) > 0:
            return a, skipped_full
        skipped_full = True
    return None, skipped_full
