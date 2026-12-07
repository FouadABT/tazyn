"""Live city run for the dashboard: SUMO stepped through TraCI in a background thread.

The worker thread owns the TraCI connection (TraCI is not thread-safe); other threads only read the latest
frame. Provenance is part of every frame: real map, assumed demand, simulated equipment.
At this stage the smart-junction signals run SUMO placeholder programs; the TAZYN controller bridge
(ADR-0010 decision 5) replaces them, and the frame says which one is active.
"""

from __future__ import annotations

import json
import random
import threading
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import sumolib
import traci
import traci.constants as tc

from .config import CityConfig, load_city
from .demand import VTYPES_FILE, build_demand
from .geometry import network_geometry
from .network import build_dir, build_network
from .parking import ParkingArea, build_parking, nearest_with_space
from .sumo_env import binary
from .vehicles import CODES

ARTIFACTS = Path(__file__).resolve().parents[4] / "artifacts"
PROVENANCE = {
    "map": "real — OpenStreetMap (© OpenStreetMap contributors, ODbL)",
    "traffic": "simulated — assumed volumes, daily profile and vehicle mix (no public urban counts)",
    "parking": "real locations (OpenStreetMap), assumed capacities and behaviour",
    "signals": "simulated — SUMO placeholder programs (TAZYN controller bridge not yet connected)",
    "field_equipment": "none — nothing is connected to real equipment",
    "engine": "Eclipse SUMO 1.29.0",
}
_LABEL = "tazyn-city-live"
_PARKERS = {"c", "v"}  # cars and vans look for parking; taxis, buses, trucks and motorcycles do not here
__all__ = ["ARTIFACTS", "PROVENANCE", "CityLive", "network_geometry"]


class CityLive:
    """One live city run at a time."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self.speed = 10.0  # simulated seconds per wall-clock second
        self.status = "idle"  # idle | preparing | running | finished | error
        self.error: str | None = None
        self.frame: dict[str, Any] | None = None
        self.run_info: dict[str, Any] = {}

    # ---------------------------------------------------------------- control (any thread)
    def start(self, city: str, start_hour: int, hours: int, speed: float) -> None:
        self.stop()
        self.speed = speed
        self._stop.clear()
        self.status, self.error, self.frame = "preparing", None, None
        self.run_info = {"city": city, "start_hour": start_hour, "hours": hours}
        self._thread = threading.Thread(target=self._run, args=(city, start_hour, hours), daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=15)
        self._thread = None
        if self.status in ("preparing", "running"):
            self.status = "idle"

    def snapshot(self, lite: bool = False) -> dict[str, Any]:
        with self._lock:
            f = dict(self.frame) if self.frame else None
        if f and lite:
            f.pop("vehicles", None)
        return {"status": self.status, "error": self.error, "speed": self.speed, "run": self.run_info, "frame": f}

    # ---------------------------------------------------------------- worker thread
    def _run(self, city: str, start_hour: int, hours: int) -> None:
        try:
            cfg = load_city(city)
            d = build_dir(cfg, ARTIFACTS)
            net_path = d / f"{cfg.slug}.net.xml"
            if not net_path.exists():
                net_path, _ = build_network(cfg, ARTIFACTS)
            net = sumolib.net.readNet(str(net_path))
            areas = build_parking(cfg, net, d)
            span = range(start_hour, start_hour + hours)
            out = d / f"run3-h{span.start:02d}-{span.stop:02d}"
            out.mkdir(exist_ok=True)
            routes = sorted(out.glob("h*.rou.xml")) or build_demand(cfg, net_path, out, span)
            smart = json.loads((d / "smart_junctions.json").read_text(encoding="utf-8"))
            self._simulate(cfg, net, net_path, routes, smart, areas, span, [d / "parking.add.xml", out / VTYPES_FILE])
        except Exception as exc:  # surfaced to the UI; never silent
            self.status, self.error = "error", f"{type(exc).__name__}: {exc}"
        finally:
            try:
                traci.switch(_LABEL)
                traci.close()
            except Exception:  # noqa: S110 - connection may never have opened
                pass

    def _simulate(
        self,
        cfg: CityConfig,
        net: sumolib.net.Net,
        net_path: Path,
        routes: list[Path],
        smart: list[dict],
        areas: list[ParkingArea],
        span: range,
        additional: list[Path],
    ) -> None:
        begin, end = span.start * 3600, span.stop * 3600
        traci.start(
            [
                binary("sumo"), "-n", str(net_path), "-r", ",".join(map(str, routes)),
                "-a", ",".join(map(str, additional)),
                "-b", str(begin), "-e", str(end + 1800), "--step-length", "1",
                "--no-step-log", "--time-to-teleport", "300", "--no-warnings",
            ],
            label=_LABEL,
        )  # fmt: skip
        self.status = "running"
        rng = random.Random(cfg.demand.seed)  # noqa: S311 - simulation RNG, not crypto
        opt = cfg.parking
        street = {e.getID(): e.getName() or "" for e in net.getEdges() if e.getFunction() != "internal"}
        incoming = {
            j["id"]: [e.getID() for e in net.getNode(j["sumo_id"]).getIncoming() if e.getFunction() != "internal"]
            for j in smart
        }
        index = {a.id: i for i, a in enumerate(areas)}
        code: dict[str, str] = {}
        heading: dict[str, str] = {}  # vehicle -> parking area it is driving to
        parked: dict[str, str] = {}
        reserved: Counter[str] = Counter()
        occupancy: dict[str, int] = dict.fromkeys(index, 0)
        totals = Counter()
        hotspots: list[dict[str, Any]] = []
        arrived = teleports = 0
        wall0, sim0 = time.monotonic(), float(begin)
        speed_seen = self.speed
        while not self._stop.is_set():
            if traci.simulation.getMinExpectedNumber() <= 0:
                break
            traci.simulationStep()
            t = traci.simulation.getTime()
            for vid in traci.simulation.getDepartedIDList():
                traci.vehicle.subscribe(vid, (tc.VAR_POSITION, tc.VAR_SPEED, tc.VAR_ANGLE, tc.VAR_ROAD_ID))
                c = code[vid] = CODES.get(traci.vehicle.getTypeID(vid).split("@")[0], "c")
                if c in _PARKERS and areas and rng.random() < opt.share_of_car_trips:
                    self._send_to_parking(vid, net, areas, occupancy, reserved, heading, totals, rng, opt)
            for vid in traci.simulation.getParkingStartingVehiclesIDList():
                if vid in heading:
                    pa = heading.pop(vid)
                    reserved[pa] -= 1
                    parked[vid] = pa
            for vid in traci.simulation.getParkingEndingVehiclesIDList():
                parked.pop(vid, None)
            for vid in traci.simulation.getArrivedIDList():
                code.pop(vid, None)
                parked.pop(vid, None)
                if vid in heading:
                    reserved[heading.pop(vid)] -= 1
            arrived += traci.simulation.getArrivedNumber()
            teleports += traci.simulation.getStartingTeleportNumber()
            for a in areas:
                occupancy[a.id] = traci.parkingarea.getVehicleCount(a.id)
            subs = traci.vehicle.getAllSubscriptionResults()
            # [id, x, y, km/h, heading deg (0 = north, clockwise), type code, parking index or -1]
            cars = [
                [
                    vid,
                    round(r[tc.VAR_POSITION][0], 1),
                    round(r[tc.VAR_POSITION][1], 1),
                    round(r[tc.VAR_SPEED] * 3.6),
                    round(r[tc.VAR_ANGLE]),
                    code.get(vid, "c"),
                    index.get(heading.get(vid, ""), -1),
                ]
                for vid, r in subs.items()
                if tc.VAR_POSITION in r and vid not in parked
            ]
            if int(t) % 5 == 0:
                hotspots = _hotspots(subs, parked, street)
            speeds = [c[3] for c in cars]
            frame = {
                "t_s": int(t),
                "clock": f"{int(t // 3600) % 24:02d}:{int(t % 3600 // 60):02d}:{int(t % 60):02d}",
                "vehicles": cars,
                "stats": {
                    "on_network": len(cars),
                    "mean_speed_kmh": round(sum(speeds) / len(speeds), 1) if speeds else 0.0,
                    "stopped": sum(1 for s in speeds if s < 5),
                    "arrived": arrived,
                    "teleports": teleports,
                    "demand_this_hour": cfg.demand.vehicles_in_hour(int(t // 3600)),
                    "by_type": dict(Counter(c[5] for c in cars)),
                },
                "parking": {
                    "areas": [
                        {"id": a.id, "occupied": occupancy[a.id], "heading": reserved[a.id], "capacity": a.capacity}
                        for a in areas
                    ],
                    "parked": len(parked),
                    "heading": len(heading),
                    "assigned_total": totals["assigned"],
                    "redirected_total": totals["redirected"],  # nearest car park was full, sent to the next one
                    "no_space_total": totals["no_space"],
                },
                "hotspots": hotspots,
                "signals": [
                    {
                        "id": j["id"],
                        "state": traci.trafficlight.getRedYellowGreenState(j["sumo_id"]),
                        "queue": sum(traci.edge.getLastStepHaltingNumber(e) for e in incoming[j["id"]]),
                    }
                    for j in smart
                ],
                "provenance": PROVENANCE,
            }
            with self._lock:
                self.frame = frame
            # Pace: `speed` simulated seconds per wall second (re-anchored when the user changes it).
            if self.speed != speed_seen:
                wall0, sim0, speed_seen = time.monotonic(), t, self.speed
            lag = (t - sim0) / max(self.speed, 0.1) - (time.monotonic() - wall0)
            if lag > 0:
                self._stop.wait(lag)
        self.status = "finished" if not self._stop.is_set() else self.status

    @staticmethod
    def _send_to_parking(vid, net, areas, occupancy, reserved, heading, totals, rng, opt) -> None:  # type: ignore[no-untyped-def]
        """Guide a departing vehicle to the nearest car park with a free space near its destination."""
        dest = net.getEdge(traci.vehicle.getRoute(vid)[-1])
        x, y = dest.getShape()[-1]
        free = {a.id: a.capacity - occupancy[a.id] - reserved[a.id] for a in areas}
        area, nearer_was_full = nearest_with_space(areas, free, x, y, opt.max_walk_m)
        if area is None:
            totals["no_space" if nearer_was_full else "none_nearby"] += 1
            return
        try:
            traci.vehicle.changeTarget(vid, area.edge)
            traci.vehicle.setParkingAreaStop(vid, area.id, duration=rng.randint(opt.stay_min_s, opt.stay_max_s))
        except traci.TraCIException:  # no route to that car park for this vehicle: keeps its original trip
            totals["unreachable"] += 1
            return
        heading[vid] = area.id
        reserved[area.id] += 1
        totals["assigned"] += 1
        totals["redirected"] += int(nearer_was_full)


def _hotspots(subs: dict[str, dict], parked: dict[str, str], street: dict[str, str]) -> list[dict[str, Any]]:
    """Named streets with the most stopped vehicles right now."""
    agg: dict[str, list[float]] = defaultdict(lambda: [0, 0, 0.0, 0.0, 0.0])  # n, stopped, speed sum, x sum, y sum
    for vid, r in subs.items():
        name = street.get(r.get(tc.VAR_ROAD_ID, ""), "")
        if not name or vid in parked:
            continue
        a = agg[name]
        kmh = r[tc.VAR_SPEED] * 3.6
        a[0] += 1
        a[1] += kmh < 5
        a[2] += kmh
        a[3] += r[tc.VAR_POSITION][0]
        a[4] += r[tc.VAR_POSITION][1]
    rows = [
        {
            "street": name,
            "vehicles": int(a[0]),
            "stopped": int(a[1]),
            "mean_speed_kmh": round(a[2] / a[0], 1),
            "x": round(a[3] / a[0], 1),
            "y": round(a[4] / a[0], 1),
        }
        for name, a in agg.items()
    ]
    rows.sort(key=lambda r: (-r["stopped"], -r["vehicles"]))
    return rows[:8]
