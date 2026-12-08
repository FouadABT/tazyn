"""Live city run for the dashboard: SUMO stepped through TraCI in a background thread.

The worker thread owns the TraCI connection (TraCI is not thread-safe); other threads only read the latest
frame. Provenance is part of every frame: real map, assumed demand, simulated equipment.

Smart crossroads (ADR-0012): with ``signals="tazyn"`` each one is decided by a TAZYN controller (host build
or QNX target, through :class:`~tazyn_city.signal_bridge.SignalController`) fed by virtual approach
detectors; SUMO only displays the controller's aspects via a validated signal-group map. With
``signals="sumo"`` they keep SUMO's own programs. Every other traffic light runs its SUMO program.
"""

from __future__ import annotations

import contextlib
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
from .signal_bridge import ApproachDetectors, ControllerFactory, SignalController
from .signal_groups import MAP_FILE, SignalGroupMap, build_signal_maps, load_signal_maps, validate
from .sumo_env import binary
from .vehicles import CODES

ARTIFACTS = Path(__file__).resolve().parents[4] / "artifacts"
PROVENANCE = {
    "map": "real — OpenStreetMap (© OpenStreetMap contributors, ODbL)",
    "traffic": "simulated — assumed volumes, daily profile and vehicle mix (no public urban counts)",
    "parking": "real locations (OpenStreetMap), assumed capacities and behaviour",
    "signals": "simulated — SUMO programs at every crossroad",
    "detectors": "simulated — virtual approach detectors in SUMO (queue and arrival rate)",
    "field_equipment": "none — nothing is connected to real equipment",
    "engine": "Eclipse SUMO 1.29.0",
}
SIGNAL_MODES = ("tazyn", "sumo")


def _signals_provenance(reports: list[dict[str, Any]]) -> str:
    platforms = sorted({r["platform"] for r in reports})
    # The platform is self-reported in the gateway's HELLO line (unauthenticated): say so (safety review F8).
    where = " + ".join(
        "QNX target (gateway-reported, not verified)" if p == "qnx" else f"{p} build (not QNX)" for p in platforms
    )
    return (
        f"simulated crossroads — {len(reports)} smart crossroads decided by TAZYN controllers ({where}); "
        "SUMO only displays their aspects; all other signals run SUMO programs"
    )


_LABEL = "tazyn-city-live"
# A realtime (QNX) controller decides on wall-clock time: the city is then paced at 1x and stepped every 0.25 s.
# A displayed yellow or all-red may still be up to one step (250 ms) shorter than configured, because the
# controller's changes fall between samples; the display monitor allows exactly that much (safety review F2/N3).
# If SUMO stalls (falls more than REALTIME_STALL_S behind real time), pacing re-anchors instead of fast-forwarding
# (catching up would compress the controller's wall-clock intervals further in simulated time); the stall is
# counted in the frame, and any displayed yellow or all-red it shortened is recorded by the display monitor. Beyond
# REALTIME_MAX_LAG_S the run stops (review N4). In realtime mode all trips are loaded before the first step, so
# SUMO does not pause mid-run to read route files. Host controllers run on the simulation clock (TICK), 1 s steps.
REALTIME_STEP_S = 0.25
REALTIME_STALL_S = 0.5
REALTIME_MAX_LAG_S = 5.0
REALTIME_STEP_MS = int(REALTIME_STEP_S * 1000)
_PARKERS = {"c", "v"}  # cars and vans look for parking; taxis, buses, trucks and motorcycles do not here
__all__ = ["ARTIFACTS", "PROVENANCE", "REALTIME_STEP_MS", "CityLive", "network_geometry"]


class CityLive:
    """One live city run at a time."""

    def __init__(self, controller_factory: ControllerFactory | None = None) -> None:
        self._lock = threading.Lock()
        self._ctl_lock = threading.RLock()  # serialises start/stop (two API calls must not create two runs)
        self._thread: threading.Thread | None = None
        self._run_no = 0
        self.speed_locked = False  # True while realtime (QNX) controllers decide: pinned to 1x
        self._stop = threading.Event()
        self._factory = controller_factory
        self.speed = 10.0  # simulated seconds per wall-clock second
        self.until_s: float | None = None  # optional exact end (simulation seconds), e.g. for comparisons
        self.status = "idle"  # idle | preparing | running | finished | error
        self.error: str | None = None
        self.frame: dict[str, Any] | None = None
        self.maps: dict[str, SignalGroupMap] = {}  # the validated maps the current run displays through
        self.run_info: dict[str, Any] = {}

    # ---------------------------------------------------------------- control (any thread)
    def start(
        self,
        city: str,
        start_hour: int,
        hours: int,
        speed: float,
        signals: str = "tazyn",
        strategy: str = "queue-weighted",
    ) -> None:
        if signals not in SIGNAL_MODES:
            raise ValueError(f"signals must be one of {SIGNAL_MODES}")
        with self._ctl_lock:
            self.stop()
            if self._thread is not None:  # the previous worker did not finish within the stop timeout
                raise RuntimeError("the previous city run is still stopping; try again in a moment")
            self.speed, self.speed_locked = speed, False
            self._stop.clear()
            self.status, self.error, self.frame = "preparing", None, None
            self.run_info = {
                "city": city,
                "start_hour": start_hour,
                "hours": hours,
                "signals": signals,
                "strategy": strategy if signals == "tazyn" else None,
                "realtime": False,
            }
            self._run_no += 1
            label = f"{_LABEL}-{self._run_no}"  # per run: a late worker can never close a newer run's connection
            self._thread = threading.Thread(
                target=self._run, args=(city, start_hour, hours, signals, strategy, label), daemon=True
            )
            self._thread.start()

    def stop(self) -> None:
        with self._ctl_lock:
            self._stop.set()
            if self._thread and self._thread.is_alive():
                self._thread.join(timeout=15)
            if self._thread is not None and not self._thread.is_alive():
                self._thread = None
            if self.status in ("preparing", "running"):
                self.status = "idle"

    def set_speed(self, speed: float) -> None:
        if self.speed_locked and speed != 1.0:
            raise ValueError("this run uses realtime (QNX) controllers: speed is fixed at 1x")
        self.speed = speed

    def snapshot(self, lite: bool = False) -> dict[str, Any]:
        with self._lock:
            f = dict(self.frame) if self.frame else None
        if f and lite:
            f.pop("vehicles", None)
        return {"status": self.status, "error": self.error, "speed": self.speed, "run": self.run_info, "frame": f}

    # ---------------------------------------------------------------- worker thread
    def _run(self, city: str, start_hour: int, hours: int, signals: str, strategy: str, label: str) -> None:
        controllers: dict[str, SignalController] = {}
        completed = False
        try:
            cfg = load_city(city)
            d = build_dir(cfg, ARTIFACTS)
            net_path = d / f"{cfg.slug}.net.xml"
            if not net_path.exists():
                net_path, _ = build_network(cfg, ARTIFACTS)
            net = sumolib.net.readNet(str(net_path), withPrograms=True)
            areas = build_parking(cfg, net, d)
            span = range(start_hour, start_hour + hours)
            out = d / f"run3-h{span.start:02d}-{span.stop:02d}"
            out.mkdir(exist_ok=True)
            routes = sorted(out.glob("h*.rou.xml")) or build_demand(cfg, net_path, out, span)
            smart = json.loads((d / "smart_junctions.json").read_text(encoding="utf-8"))
            maps: dict[str, SignalGroupMap] = {}
            if signals == "tazyn":
                if self._factory is None:
                    raise RuntimeError("no TAZYN controller factory configured for this city run")
                fresh = (d / MAP_FILE).exists() and (d / MAP_FILE).stat().st_mtime >= net_path.stat().st_mtime
                loaded = load_signal_maps(d) if fresh else build_signal_maps(net, smart, d)
                # Validate before use, also when loaded from disk (safety review F3).
                problems = [p for m in loaded for p in validate(m, net)]
                if missing := {j["id"] for j in smart} - {m.junction_id for m in loaded}:
                    problems.append(f"no signal-group map for {sorted(missing)}")
                if problems:
                    raise ValueError("signal-group maps failed validation: " + "; ".join(problems))
                maps = {m.junction_id: m for m in loaded}
                self.maps = maps
                for j in smart:  # one controller process (host) or gateway connection (QNX) per crossroad
                    controllers[j["id"]] = self._factory(j["id"], strategy)
            realtime = any(c.report()["clock"] != "simulation" for c in controllers.values())
            if realtime:
                self.speed, self.speed_locked = 1.0, True
                self.run_info["realtime"] = True
            self._simulate(
                cfg, net, net_path, routes, smart, areas, span,
                [d / "parking.add.xml", out / VTYPES_FILE], maps, controllers, label,
                REALTIME_STEP_S if realtime else 1.0,
            )  # fmt: skip
            completed = True
        except Exception as exc:  # surfaced to the UI; never silent
            self.status, self.error = "error", f"{type(exc).__name__}: {exc}"
        finally:
            for c in controllers.values():  # each in its own guard: one failure must not leak the others
                with contextlib.suppress(Exception):
                    c.close()
            try:
                traci.switch(label)
                traci.close()
            except Exception:  # noqa: S110 - connection may never have opened
                pass
            # "finished" only once every controller is closed and SUMO is gone.
            if completed and not self._stop.is_set():
                self.status = "finished"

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
        maps: dict[str, SignalGroupMap],
        controllers: dict[str, SignalController],
        label: str,
        step_s: float,
    ) -> None:
        begin, end = span.start * 3600, span.stop * 3600
        traci.start(
            [
                binary("sumo"), "-n", str(net_path), "-r", ",".join(map(str, routes)),
                "-a", ",".join(map(str, additional)),
                "-b", str(begin), "-e", str(end + 1800), "--step-length", str(step_s),
                *(["--route-steps", "0"] if step_s < 1 else []),
                "--no-step-log", "--time-to-teleport", "300", "--no-warnings",
            ],
            label=label,
        )  # fmt: skip
        # Smart crossroads start all red: SUMO's own program must never show its phase-0 green before the
        # TAZYN controller has decided anything (safety review F6).
        for m in maps.values():
            traci.trafficlight.setRedYellowGreenState(m.tls_id, "r" * m.n_links)
        self.status = "running"
        rng = random.Random(cfg.demand.seed)  # noqa: S311 - simulation RNG, not crypto
        opt = cfg.parking
        street = {e.getID(): e.getName() or "" for e in net.getEdges() if e.getFunction() != "internal"}
        incoming = {
            j["id"]: [e.getID() for e in net.getNode(j["sumo_id"]).getIncoming() if e.getFunction() != "internal"]
            for j in smart
        }
        detectors = {jid: ApproachDetectors(m.approaches()) for jid, m in maps.items()}
        readings: dict[str, dict[str, Any]] = {}
        index = {a.id: i for i, a in enumerate(areas)}
        code: dict[str, str] = {}
        heading: dict[str, str] = {}  # vehicle -> parking area it is driving to
        parked: dict[str, str] = {}
        reserved: Counter[str] = Counter()
        occupancy: dict[str, int] = dict.fromkeys(index, 0)
        totals = Counter()
        hotspots: list[dict[str, Any]] = []
        arrived = teleports = 0
        # Waiting, in vehicle-seconds: every driving (not parked) vehicle below 5 km/h, city-wide, and every
        # halting vehicle on the approaches of the smart crossroads, per step x step length. Modeled.
        city_wait_vs = smart_wait_vs = 0.0
        next_hotspots = 0.0
        stalls, max_stall_s = 0, 0.0  # realtime pacing: times SUMO fell behind real time, and the worst lag
        wall0, sim0 = time.monotonic(), float(begin)
        speed_seen = -1.0  # anchor pacing after the first step (loading must not count as lag)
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
            # Smart crossroads: virtual detectors -> TAZYN controller (decides) -> SUMO displays the aspects.
            for jid, ctl in controllers.items():
                r = detectors[jid].read(t)
                ns, ew = ctl.advance(int((t - begin) * 1000), r)
                traci.trafficlight.setRedYellowGreenState(maps[jid].tls_id, maps[jid].state(ns, ew))
                readings[jid] = {a: {"queue": x.queue, "rate_vph": x.rate_vph} for a, x in r.items()}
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
            if t >= next_hotspots:
                hotspots, next_hotspots = _hotspots(subs, parked, street), t + 5
            speeds = [c[3] for c in cars]
            queues = {j["id"]: sum(traci.edge.getLastStepHaltingNumber(e) for e in incoming[j["id"]]) for j in smart}
            city_wait_vs += sum(1 for s in speeds if s < 5) * step_s
            smart_wait_vs += sum(queues.values()) * step_s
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
                    "city_wait_vs": round(city_wait_vs),
                    "smart_wait_vs": round(smart_wait_vs),
                    "realtime_stalls": stalls,
                    "realtime_max_lag_s": round(max_stall_s, 2),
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
                        "queue": queues[j["id"]],
                        "controlled_by": "tazyn" if j["id"] in controllers else "sumo",
                        "controller": controllers[j["id"]].report() if j["id"] in controllers else None,
                        "approaches": readings.get(j["id"]),
                    }
                    for j in smart
                ],
                "provenance": PROVENANCE,
            }
            if controllers:
                reports = [s["controller"] for s in frame["signals"] if s["controller"]]
                frame["provenance"] = {**PROVENANCE, "signals": _signals_provenance(reports)}
            with self._lock:
                self.frame = frame
            if self.until_s is not None and t >= self.until_s:
                break
            # Pace: `speed` simulated seconds per wall second (re-anchored when the user changes it).
            if self.speed_locked:
                self.speed = 1.0  # realtime controllers: never faster, whatever arrived through the API (N5)
            if self.speed != speed_seen:
                wall0, sim0, speed_seen = time.monotonic(), t, self.speed
            lag = (t - sim0) / max(self.speed, 0.1) - (time.monotonic() - wall0)
            if lag > 0:
                self._stop.wait(lag)
            elif self.speed_locked and -lag > REALTIME_STALL_S:
                if -lag > REALTIME_MAX_LAG_S:
                    raise RuntimeError(
                        f"SUMO fell {-lag:.1f} s behind real time with realtime (QNX) controllers; run stopped "
                        "because displayed yellow and all-red durations would no longer match the controllers'"
                    )
                stalls += 1
                max_stall_s = max(max_stall_s, -lag)
                wall0, sim0 = time.monotonic(), t  # re-anchor: never fast-forward to catch up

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
