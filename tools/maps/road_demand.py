"""Count complete A-B route matches in one modeled morning of SUMO demand."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from collections import defaultdict
from collections.abc import Sequence
from pathlib import Path


class MorningTrips:
    """Count each scheduled vehicle once, even if its route repeats the proposed bypass."""

    def __init__(self, path: Path) -> None:
        self.count = 0
        self._routes: dict[str, list[tuple[int, int, tuple[str, ...]]]] = defaultdict(list)
        for _, vehicle in ET.iterparse(path, events=("end",)):  # noqa: S314 - local SUMO output
            if vehicle.tag != "vehicle":
                continue
            if not 8 * 3600 <= float(vehicle.attrib["depart"]) < 9 * 3600:
                raise ValueError("Expected only scheduled departures between 08:00 and 09:00")
            route = vehicle.find("route")
            if route is None or not (edges := tuple(route.attrib["edges"].split())):
                raise ValueError("Expected an explicit route for each vehicle")
            for i, edge in enumerate(edges):
                self._routes[edge].append((self.count, i, edges))
            self.count += 1
            vehicle.clear()
        if not self.count:
            raise ValueError("No vehicles found in morning demand")

    def matches(self, via: Sequence[str]) -> int:
        path = tuple(via)
        if not path:
            return 0
        return len({v for v, i, edges in self._routes.get(path[0], ()) if edges[i : i + len(path)] == path})
