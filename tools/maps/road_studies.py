"""Generate hypothetical links from the local Taza SUMO network and one modeled morning.

Run with the workspace Python after building Taza and its 08:00 demand. Distances use the
directed passenger road centrelines extended to junction centres. This includes intersection
distance while avoiding arbitrary lane choices. A proposed segment is a planning sketch only.
"""

from __future__ import annotations

import argparse
import hashlib
import heapq
import json
import math
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import sumolib
from sumolib.geomhelper import distancePointToLine, polyLength

from tazyn_city.signal_groups import build_group_map

if __package__:
    from .road_demand import MorningTrips
else:
    from road_demand import MorningTrips

ROOT = Path(__file__).resolve().parents[2]
CITY = ROOT / "artifacts/city/taza"
OUTPUT = ROOT / "apps/command-center/public/taza/road-studies.json"
Point = tuple[float, float]


@dataclass(frozen=True)
class Road:
    start: str
    end: str
    length: float
    turns: tuple[str, ...]


def shortest(
    roads: dict[str, Road], outgoing: list[str], targets: set[str], limit: float = 1600
) -> Iterator[tuple[float, tuple[str, ...]]]:
    """Dijkstra on *incoming edges*. Arrivals at a node can permit different onward turns."""
    queue = [(roads[e].length, (e,)) for e in outgoing]
    heapq.heapify(queue)
    best = {e: roads[e].length for e in outgoing}
    goal = targets.copy()
    while queue and goal:
        distance, path = heapq.heappop(queue)
        road = roads[path[-1]]
        if distance > limit:
            break
        if distance > best[path[-1]]:
            continue
        if road.end in goal:
            goal.remove(road.end)
            yield distance, path
        for edge in road.turns:
            cost = distance + roads[edge].length
            if cost < best.get(edge, math.inf):
                best[edge] = cost
                heapq.heappush(queue, (cost, (*path, edge)))


@dataclass(frozen=True)
class Candidate:
    a: Point
    b: Point
    via: tuple[str, ...]
    distance: float
    direct: float
    trips: int


def bypass(a: Point, b: Point, junction: Point, distance: float) -> bool:
    """Require at least 20 m and 5% saved and avoid cutting through the current junction."""
    direct = math.dist(a, b)
    return (
        35 <= direct <= 1000
        and distance - direct >= max(20, 0.05 * distance)
        and distancePointToLine(junction, a, b) >= 25
    )


def choose(candidates: list[Candidate], limit: int = 30) -> list[Candidate]:
    """Interleave demand, short links and distance savings across distinct endpoint pairs."""
    if not candidates or limit < 1:
        return []
    by_demand = sorted(candidates, key=lambda r: (-r.trips, r.direct))
    short = sorted(candidates, key=lambda r: (not r.trips, r.direct, -r.trips))
    orders = [
        by_demand,
        short,
        sorted(candidates, key=lambda r: (r.direct, -r.trips)),
        sorted(candidates, key=lambda r: (r.direct / r.distance, -r.trips)),
        sorted(candidates, key=lambda r: (r.direct - r.distance, -r.trips)),
    ]
    # Preserve short demand-positive variants even when nearby links share a coarse grid cell.
    result = list(dict.fromkeys([by_demand[0], *(r for r in short[:12] if r.trips)]))[:limit]
    if len(result) >= limit:
        return result
    for grid in (60, 1):
        seen = {tuple(round(v / grid) for v in (*r.a, *r.b)) for r in result}
        for row in zip(*orders, strict=True):
            for route in row:
                key = tuple(round(v / grid) for v in (*route.a, *route.b))
                if key not in seen:
                    seen.add(key)
                    result.append(route)
                    if len(result) == limit:
                        return result
    return result


def compact(points: list[Point]) -> list[Point]:
    """Keep bends within 1 m of the centreline and retain both ends of every edge."""
    if len(points) < 3:
        return points
    error, i = max((distancePointToLine(p, points[0], points[-1]), i) for i, p in enumerate(points[1:-1], 1))
    if error <= 1:
        return [points[0], points[-1]]
    return compact(points[: i + 1])[:-1] + compact(points[i:])


def record(net: sumolib.net.Net, jid: str, approach: str, route: Candidate) -> dict:
    edges = [net.getEdge(e) for e in route.via]
    points = [route.a]
    for edge in edges:
        points.extend(compact(edge.getShape(includeJunctions=True))[1:])
    if points[-1] != route.b:
        raise ValueError("Route shape ends outside the destination node")

    def street(edge: sumolib.net.edge.Edge, node: sumolib.net.node.Node) -> str:
        names = {e.getName() for e in node.getIncoming() + node.getOutgoing() if e.getName() and e.allows("passenger")}
        return edge.getName() or min(names, default="")

    key = "|".join((jid, *route.via)).encode()
    existing = [round(v, 1) for pt in points for v in pt]
    return {
        "id": "study:" + hashlib.blake2s(key, digest_size=8).hexdigest(),
        "junctionId": jid,
        "approach": approach,
        "from": street(edges[0], edges[0].getFromNode()),
        "to": street(edges[-1], edges[-1].getToNode()),
        "link": existing[:2] + existing[-2:],
        "existing": existing,
        "distance": round(route.distance, 1),
        "via": list(route.via),
        "trips": route.trips,
    }


def generate(city: Path, trips: MorningTrips) -> dict:
    net = sumolib.net.readNet(str(city / "taza.net.xml"), withPrograms=True)
    smart = json.loads((city / "smart_junctions.json").read_text(encoding="utf-8"))
    points = {n.getID(): n.getCoord() for n in net.getNodes()}
    heads = {}
    by_node = {}
    for junction in smart:
        node, jid = junction["sumo_id"], junction["id"]
        by_node[node] = jid
        heads[node] = {link.from_edge: link.approach for link in build_group_map(net, jid, node).links}

    roads: dict[str, Road] = {}
    outgoing: dict[str, list[str]] = defaultdict(list)
    connected: dict[str, set[str]] = defaultdict(set)
    for edge in net.getEdges():
        a, b = edge.getFromNode().getID(), edge.getToNode().getID()
        connected[a].add(b)
        connected[b].add(a)
        if edge.allows("passenger"):
            turns = tuple(sorted(e.getID() for e in edge.getAllowedOutgoing("passenger")))
            roads[edge.getID()] = Road(a, b, polyLength(edge.getShape(includeJunctions=True)), turns)
            outgoing[a].append(edge.getID())

    candidates: dict[tuple[str, str], list[Candidate]] = defaultdict(list)
    for node, jid in by_node.items():
        centre = points[node]
        ring = {i for i, xy in points.items() if 65 <= math.dist(xy, centre) <= 550 and i not in by_node}
        for a in sorted(ring):
            targets = ring - connected[a] - {a}
            for distance, via in shortest(roads, outgoing[a], targets):
                incoming = next((edge for edge in via[:-1] if edge in heads[node]), None)
                if not incoming:
                    continue
                b = roads[via[-1]].end
                if not bypass(points[a], points[b], centre, distance):
                    continue
                if len({a, *(roads[e].end for e in via)}) != len(via) + 1:
                    continue
                candidates[jid, heads[node][incoming]].append(
                    Candidate(points[a], points[b], via, distance, math.dist(points[a], points[b]), trips.matches(via))
                )
    studies = []
    for (jid, approach), group in sorted(candidates.items()):
        chosen = choose(group)
        print(jid, approach, len(chosen), "of", len(group), "best trip count", chosen[0].trips)
        studies.extend(record(net, jid, approach, route) for route in chosen)
    if {row["junctionId"] for row in studies} != set(by_node.values()):
        raise ValueError("Missing an entire smart junction")
    return {"city": "city:taza", "tripCount": trips.count, "studies": studies}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--city", type=Path, default=CITY)
    parser.add_argument("--routes", type=Path, default=CITY / "run3-h08-09/h08.rou.xml")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    data = generate(args.city, MorningTrips(args.routes))
    args.output.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )


if __name__ == "__main__":
    main()
