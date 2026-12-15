"""Build the SUMO road network of a city from its OSM extract.

Two passes:
1. OSM -> base network (all drivable streets; junction clusters joined; no guessed signals, because
   OSM-mapped signals are not trusted as complete and TAZYN decides where its signals are simulated).
2. Each configured smart junction is snapped to the nearest real crossroads in the SUMO network (>= 2
   incoming roads and >= 3 neighbouring junctions, within `max_snap_m`), and a traffic-light program is
   created there (`--tls.set`). Joined clusters keep the OSM node ids in their name (`cluster_<id>_<id>`).
The resulting SUMO signal programs are only placeholders: during a run the aspects come from a TAZYN
controller per junction.
"""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path

import sumolib

from .config import CityConfig
from .elevation import graded_network
from .fileio import write_if_changed
from .sumo_env import binary, run_logged

NETCONVERT_OSM = [
    "--geometry.remove",
    "--roundabouts.guess",
    "--ramps.guess",
    "--junctions.join",
    "--tls.guess",
    "false",
    "--keep-edges.by-vclass",
    "passenger",
    "--remove-edges.isolated",
    "--output.street-names",
    "--output.original-names",
]


@dataclass(frozen=True)
class ResolvedJunction:
    id: str  # TAZYN entity id
    name: str
    sumo_id: str
    snap_m: float
    incoming: int


def build_dir(cfg: CityConfig, root: Path) -> Path:
    d = root / "city" / cfg.slug
    d.mkdir(parents=True, exist_ok=True)
    return d


def driving_network(net_path: Path) -> list[str]:
    """Use the same physics for live, comparison and baseline traffic, including cached vehicle mixes."""
    if net_path.name != "taza.net.xml":
        return ["-n", str(net_path)]
    return ["-n", str(graded_network(net_path)), "--default.carfollowmodel", "KraussPS", "--slope-centered", "true"]


def _resolve(cfg: CityConfig, net: sumolib.net.Net) -> list[ResolvedJunction]:
    out: list[ResolvedJunction] = []
    taken: set[str] = set()
    for sj in cfg.smart_junction:
        x, y = net.convertLonLat2XY(sj.lon, sj.lat)
        best: tuple[float, sumolib.net.node.Node] | None = None
        for node in net.getNodes():
            if node.getType() in ("dead_end", "internal") or node.getID() in taken:
                continue
            # A crossroads of two one-way streets has only 2 incoming roads; require >= 2 incoming and
            # >= 3 distinct neighbouring junctions so plain bends and dead ends are never chosen.
            neighbours = {e.getFromNode().getID() for e in node.getIncoming()} | {
                e.getToNode().getID() for e in node.getOutgoing()
            }
            if len({e.getID() for e in node.getIncoming()}) < 2 or len(neighbours) < 3:
                continue
            nx, ny = node.getCoord()
            d = math.hypot(nx - x, ny - y)
            if d <= cfg.network.max_snap_m and (best is None or d < best[0]):
                best = (d, node)
        if best is None:
            raise ValueError(f"{sj.id}: no junction with >= 3 incoming roads within {cfg.network.max_snap_m} m")
        d, node = best
        taken.add(node.getID())
        out.append(ResolvedJunction(sj.id, sj.name, node.getID(), round(d, 1), len(node.getIncoming())))
    return out


def build_network(cfg: CityConfig, artifacts: Path) -> tuple[Path, list[ResolvedJunction]]:
    d = build_dir(cfg, artifacts)
    base = d / "base.net.xml"
    run_logged(
        [binary("netconvert"), "--osm-files", str(cfg.osm_path), "-o", str(base), *NETCONVERT_OSM],
        d / "netconvert-base.log",
    )
    junctions = _resolve(cfg, sumolib.net.readNet(str(base)))
    net = d / f"{cfg.slug}.net.xml"
    cmd = [binary("netconvert"), "-s", str(base), "-o", str(net), "--tls.guess", "false"]
    if junctions:
        cmd += ["--tls.set", ",".join(j.sumo_id for j in junctions)]
    run_logged(cmd, d / "netconvert-tls.log")
    write_if_changed(d / "smart_junctions.json", json.dumps([asdict(j) for j in junctions], indent=2))
    return net, junctions


def network_summary(net_path: Path) -> dict[str, object]:
    net = sumolib.net.readNet(str(net_path), withPrograms=True)
    edges = [e for e in net.getEdges() if e.getFunction() != "internal"]
    km = sum(e.getLength() for e in edges) / 1000
    return {
        "edges": len(edges),
        "junctions": len(net.getNodes()),
        "lane_km": round(sum(e.getLength() * e.getLaneNumber() for e in edges) / 1000, 1),
        "road_km_directional": round(km, 1),
        "traffic_lights": len(net.getTrafficLights()),
    }
