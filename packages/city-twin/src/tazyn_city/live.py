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
import logging
import math
import queue
import random
import threading
import time
import uuid
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from itertools import islice
from pathlib import Path
from typing import Any

import sumolib
import traci
import traci.constants as tc

from .config import CityConfig, load_city
from .demand import VTYPES_FILE, build_demand
from .emergency import AMBULANCE_CODE, AMBULANCE_TYPE, Ambulances
from .geometry import network_geometry
from .incidents import History
from .network import build_dir, build_network, driving_network
from .parking import ParkingArea, build_parking, nearest_with_space, parking_count_reader
from .signal_bridge import ApproachDetectors, ControllerFactory, EdgeReadings, SignalController
from .signal_groups import MAP_FILE, SignalGroupMap, build_signal_maps, load_signal_maps, validate
from .sumo_env import binary, start_sumo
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
GRADE_THRESHOLD_DEG = math.degrees(math.atan(0.03))


def _terrain_readings(cars: list[list[Any]], subs: dict[str, dict]) -> dict[str, Any]:
    """Signed native SUMO slopes at vehicle centers, excluding parked vehicles like the traffic counts."""
    angles = {c[0]: subs[c[0]][tc.VAR_SLOPE] for c in cars}
    return {
        "model": "KraussPS",
        "uphill": sum(a >= GRADE_THRESHOLD_DEG for a in angles.values()),
        "downhill": sum(a <= -GRADE_THRESHOLD_DEG for a in angles.values()),
        "slope_deg": {vid: round(a, 3) for vid, a in angles.items()},
    }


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
COMMAND_QUEUE = 32  # operator requests waiting for the simulation thread (safety review E11, finding 9)
log = logging.getLogger("tazyn.city")


class _StepEvents:
    """Read SUMO's completed-step events, keeping simulation time and termination queries independent."""

    def __init__(self, *, realtime: bool) -> None:
        sim = traci.simulation
        self._direct = {
            tc.VAR_DEPARTED_VEHICLES_IDS: sim.getDepartedIDList,
            tc.VAR_PARKING_STARTING_VEHICLES_IDS: sim.getParkingStartingVehiclesIDList,
            tc.VAR_PARKING_ENDING_VEHICLES_IDS: sim.getParkingEndingVehiclesIDList,
            tc.VAR_ARRIVED_VEHICLES_IDS: sim.getArrivedIDList,
            tc.VAR_ARRIVED_VEHICLES_NUMBER: sim.getArrivedNumber,
            tc.VAR_TELEPORT_STARTING_VEHICLES_NUMBER: sim.getStartingTeleportNumber,
            tc.VAR_TELEPORT_STARTING_VEHICLES_IDS: sim.getStartingTeleportIDList,
        }
        self._sample: dict[int, Any] = {}
        self._subscribed = realtime
        if realtime:
            try:
                sim.subscribe((tc.VAR_TIME, *self._direct))
            except traci.TraCIException:
                self._subscribed = False  # Recoverable rejection. Fatal connection errors still propagate.

    def refresh(self, t: float) -> None:
        if self._subscribed:
            sample = traci.simulation.getSubscriptionResults() or {}
            # Never replay an arrival or teleport from an earlier step.
            self._sample = sample if sample.get(tc.VAR_TIME) == t else {}

    def read(self, variable: int) -> Any:
        value = self._sample.get(variable)
        return self._direct[variable]() if value is None else value


class _RealtimePacer:
    """Pace the start of each QNX sample, including the second one, against absolute deadlines."""

    def __init__(self) -> None:
        self.anchor: float | None = None
        self.stalls = 0
        self.max_stall_s = 0.0
        self._late = 0.0
        self._ready = 0.0
        self._started = self._poll = self._published = 0.0

    def wait(self, sim_s: float, stop: threading.Event) -> bool:
        now = time.monotonic()
        if self.anchor is None:
            self.anchor = now - sim_s
        remaining = self.anchor + sim_s - now
        self._ready = -remaining
        if remaining > 0 and stop.wait(remaining):
            return False
        self._started = self._poll = self._published = time.monotonic()
        self._late = self._started - (self.anchor + sim_s)
        self._check(self._late)
        return not stop.is_set()

    def begin_poll(self) -> None:
        self._poll = time.monotonic()

    def published(self) -> None:
        self._published = time.monotonic()

    @staticmethod
    def _check(lag: float) -> None:
        if lag > REALTIME_MAX_LAG_S:
            raise RuntimeError(
                f"SUMO fell {lag:.1f} s behind real time with realtime (QNX) controllers; run stopped "
                "because displayed yellow and all-red durations would no longer match the controllers'"
            )

    def finish(self, sim_s: float) -> None:
        assert self.anchor is not None
        now = time.monotonic()
        lag = now - (self.anchor + sim_s)
        if lag > REALTIME_STALL_S:
            self.stalls += 1
            self.max_stall_s = max(self.max_stall_s, lag)
            self._check(lag)
            self.anchor = now - sim_s
        if lag >= REALTIME_STEP_S:
            log.warning(
                "t=%.2f s: sample start %+.3f s, finish %+.3f s from deadline, "
                "ready %+.3f s, commands %.3f s, poll and apply %.3f s, frame %.3f s",
                sim_s,
                self._late,
                lag,
                self._ready,
                self._poll - self._started,
                self._published - self._poll,
                now - self._published,
            )


class CommandQueueFull(RuntimeError):
    """Too many operator requests are waiting for the simulation thread."""


_PARKERS = {"c", "v"}  # cars and vans look for parking; taxis, buses, trucks and motorcycles do not here
__all__ = ["ARTIFACTS", "PROVENANCE", "REALTIME_STEP_MS", "CityLive", "CommandQueueFull", "network_geometry"]


class _SignalPoller:
    """One batch per SUMO step. Only independent realtime controller exchanges may run concurrently."""

    def __init__(self, controllers: dict[str, SignalController]) -> None:
        self.controllers = controllers
        self.realtime = {jid for jid, ctl in controllers.items() if ctl.report()["clock"] != "simulation"}
        self.pool = (
            ThreadPoolExecutor(max_workers=len(self.realtime), thread_name_prefix="city-gateway")
            if len(self.realtime) > 1
            else None
        )

    def close(self) -> None:
        if self.pool is not None:
            # Even when a poll raises, finish the others before the run closes their connections.
            self.pool.shutdown(wait=True)

    def step(
        self, t: float, t_ms: int, detectors: dict[str, ApproachDetectors], maps: dict[str, SignalGroupMap]
    ) -> dict[str, dict[str, Any]]:
        # Detector reads and SUMO writes are TraCI calls. Keep both on the simulation thread.
        samples = {jid: detectors[jid].read(t) for jid in self.controllers}
        pending = {}
        if self.pool is not None:
            for jid, ctl in self.controllers.items():
                if jid in self.realtime:
                    pending[jid] = self.pool.submit(ctl.advance, t_ms, samples[jid])
        # Join the entire batch before publishing anything or starting another step. Apply in network order.
        decisions = {
            jid: pending[jid].result() if jid in pending else ctl.advance(t_ms, samples[jid])
            for jid, ctl in self.controllers.items()
        }
        for jid, (ns, ew) in decisions.items():
            traci.trafficlight.setRedYellowGreenState(maps[jid].tls_id, maps[jid].state(ns, ew))
        return {
            jid: {a: {"queue": x.queue, "rate_vph": x.rate_vph} for a, x in readings.items()}
            for jid, readings in samples.items()
        }


class CityLive:
    """One live city run at a time."""

    def __init__(self, controller_factory: ControllerFactory | None = None) -> None:
        self._lock = threading.Lock()
        self._ctl_lock = threading.RLock()  # serialises start/stop (two API calls must not create two runs)
        self._thread: threading.Thread | None = None
        self._run_no = 0
        self.run_id: str | None = None
        self._revision = 0
        self._history = History("")
        self._trip_archive: dict[str, dict[str, Any]] = {}
        self._voted: dict[tuple[str, int], tuple[str, str, str]] = {}
        self.artifacts_root: Path = ARTIFACTS
        # Optional isolated host comparison. The vehicle follows exactly the same route with or without advice.
        self.experiment_ambulance: tuple[float, str, str, bool] | None = None
        self.experiment_result: dict[str, Any] = {}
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
        # Operator requests for the running city (advice on/off, ambulance), applied on the simulation thread.
        self._commands: queue.Queue[tuple[str, dict[str, Any]]] = queue.Queue(maxsize=COMMAND_QUEUE)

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
            self._commands = queue.Queue(maxsize=COMMAND_QUEUE)  # never apply a request made for an earlier run
            self._stop.clear()
            info = {
                "city": city,
                "start_hour": start_hour,
                "hours": hours,
                "signals": signals,
                "strategy": strategy if signals == "tazyn" else None,
                "realtime": False,
            }
            with self._lock:
                self.status, self.error, self.frame = "preparing", None, None
                self.run_id = f"run:{uuid.uuid4().hex}"
                self._revision = 0
                self._history = History(self.run_id)
                self._trip_archive.clear()
                self.run_info = info
                self._voted.clear()
                self.experiment_result = {}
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
            with self._lock:
                if self.status in ("preparing", "running"):
                    self.status = "idle"
                if self._thread is None:
                    self._expire_commands()

    def _expire_commands(self) -> None:
        """Worker has ended. Retire queued votes and open proposals atomically with the terminal frame."""
        self._commands = queue.Queue(maxsize=COMMAND_QUEUE)
        votes, self._voted = self._voted, {}
        if not self.frame:
            return
        reason = "City run ended before a route change was confirmed"
        trips = []
        for a in self.frame["ambulances"]:
            if any(p["status"] == "pending" for p in a["proposals"]):
                proposals = []
                for p in a["proposals"]:
                    if p["status"] == "pending":
                        p = {**p, "status": "expired", "reason": reason}
                    proposals.append(p)
                a = {**a, "proposals": proposals, "routing": "Run ended"}
            trips.append(a)
        for (vid, version), (pid, _, actor) in votes.items():
            self._history.append(
                self.frame.get("t_s", 0),
                "detour",
                f"Detour expired · {reason}",
                ambulance_id=vid,
                route_version=version,
                proposal_id=pid,
                actor=actor,
                verdict="expired",
            )
        if votes or trips != self.frame["ambulances"]:
            events = list(reversed(list(islice(reversed(self._history.events), 64))))
            self.frame = {**self.frame, "ambulances": trips, "events": events}
            self._revision += 1

    def command(self, kind: str, **args: Any) -> None:
        """Queue an operator request for the running TAZYN-signal run (applied on the simulation thread):
        ``advice`` (enabled, junction=None for all) or ``ambulance`` (junction, approach=None). Requests only:
        the crossroads' controllers decide what any of it means for the signals."""
        with self._ctl_lock, self._lock:
            self._enqueue(kind, args)

    def _enqueue(self, kind: str, args: dict[str, Any]) -> None:
        if kind not in ("advice", "ambulance", "closure", "detour"):
            raise ValueError(f"unknown command {kind!r}")
        if self._stop.is_set() or self.status != "running" or self.run_info.get("signals") != "tazyn":
            raise RuntimeError("needs a running city with TAZYN-controlled crossroads")
        junction = args.get("junction")
        if junction is not None and junction not in self.maps:
            raise ValueError(f"{junction} is not a smart crossroad of this run")
        if kind in ("closure", "detour") and (not self.run_id or args["run_id"] != self.run_id):
            raise RuntimeError("This request belongs to another city run")
        if kind == "detour":
            trip = args["ambulance_id"], args["route_version"]
            if trip in self._voted:
                raise RuntimeError("A decision for that route is already queued")
            if not self.frame or not any(
                (a["id"], a["route_version"]) == trip and p["id"] == args["proposal_id"] and p["status"] == "pending"
                for a in self.frame["ambulances"]
                for p in a["proposals"]
            ):
                raise RuntimeError("The detour has expired or was already decided")
        if kind == "closure" and (
            not self.frame
            or (
                not any(args["edge"] in a["route"] for a in self.frame["ambulances"])
                and not any(args["edge"] == r["edge"] for r in self.frame["closures"])
                and not any(args["edge"] in p["path"] for a in self.frame["ambulances"] for p in a["proposals"])
            )
        ):
            raise ValueError("Select a road from a current trip, proposal or reported closure")
        try:
            self._commands.put_nowait((kind, args))
        except queue.Full as exc:  # bounded: the endpoints are unauthenticated (T-22)
            raise CommandQueueFull("too many requests waiting for the simulation; try again in a moment") from exc
        if kind == "detour":
            self._voted[trip] = (args["proposal_id"], args["decision"], args["actor"])
            self._revision += 1

    def _apply_commands(
        self, controllers: dict[str, SignalController], ambulances: Ambulances | None, t: float
    ) -> list[tuple[str, int]]:
        consumed = []
        for _ in range(COMMAND_QUEUE):
            try:
                kind, args = self._commands.get_nowait()
            except queue.Empty:
                break
            if kind == "advice":
                for jid, ctl in controllers.items():
                    if args.get("junction") in (None, jid):
                        ctl.set_advice(bool(args["enabled"]))
            elif kind == "ambulance" and ambulances is not None:
                ambulances.dispatch(args["junction"], args.get("approach"), t=t)
            elif kind == "closure" and ambulances is not None:
                if problem := args["recheck"]():
                    ambulances.events.append({"kind": "closure_rejected", "detail": problem, "actor": args["actor"]})
                else:
                    ambulances.closure(args["edge"], args["status"], args["actor"], t)
            elif kind == "detour" and ambulances is not None:
                ambulances.decision(**args)
                consumed.append((args["ambulance_id"], args["route_version"]))
        return consumed

    def set_speed(self, speed: float) -> None:
        if self.speed_locked and speed != 1.0:
            raise ValueError("this run uses realtime (QNX) controllers: speed is fixed at 1x")
        self.speed = speed

    def snapshot(self, lite: bool = False) -> dict[str, Any]:
        with self._lock:
            f = dict(self.frame) if self.frame else None
            if f and lite:
                f.pop("vehicles", None)
                if "terrain" in f:
                    f["terrain"] = {key: value for key, value in f["terrain"].items() if key != "slope_deg"}
            if f and self._voted:
                f["ambulances"] = self._trips()
            return {
                "status": self.status,
                "error": self.error,
                "speed": self.speed,
                "run": dict(self.run_info),
                "run_id": self.run_id,
                "revision": self._revision,
                "frame": f,
            }

    def _trips(self) -> list[dict[str, Any]]:
        out = []
        for a in self.frame["ambulances"] if self.frame else []:
            vote = self._voted.get((a["id"], a["route_version"]))
            if vote and vote[1] == "approve":
                a = {
                    **a,
                    "proposals": [{**p, "status": "approved"} if p["id"] == vote[0] else p for p in a["proposals"]],
                }
            out.append(a)
        return out

    def history(self, run_id: str) -> dict[str, Any]:
        """One run only. History is independent of dropped WS frames and the live window."""
        with self._lock:
            if run_id != self.run_id:
                raise ValueError("The selected city run is no longer available")
            return {
                "run_id": run_id,
                "events": list(self._history.events),
                "queue_samples": list(self._history.samples),
                "ambulances": list(({**self._trip_archive, **{a["id"]: a for a in self._trips()}}).values()),
                "closures": self.frame["closures"] if self.frame else [],
                "events_dropped": self._history.seq - len(self._history.events),
            }

    # ---------------------------------------------------------------- worker thread
    def _run(self, city: str, start_hour: int, hours: int, signals: str, strategy: str, label: str) -> None:
        controllers: dict[str, SignalController] = {}
        completed = False
        try:
            cfg = load_city(city)
            d = build_dir(cfg, self.artifacts_root)
            net_path = d / f"{cfg.slug}.net.xml"
            if not net_path.exists():
                net_path, _ = build_network(cfg, self.artifacts_root)
            # Prepare the 3D SUMO input before starting any controller clocks. Keep the canonical XY
            # network for routes, detector geometry and validated signal link indices.
            network_args = driving_network(net_path)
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
            with contextlib.closing(_SignalPoller(controllers)) as poller:
                if poller.realtime:
                    self.speed, self.speed_locked = 1.0, True
                    self.run_info["realtime"] = True
                self._simulate(
                    cfg, net, network_args, routes, smart, areas, span,
                    [d / "parking.add.xml", out / VTYPES_FILE], maps, poller, label,
                    REALTIME_STEP_S if poller.realtime else 1.0,
                )  # fmt: skip
            completed = True
        except Exception as exc:  # surfaced to the UI; never silent
            with self._lock:
                self.status, self.error = "error", f"{type(exc).__name__}: {exc}"
                self._expire_commands()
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
            if completed:
                with self._lock:
                    self.status = "idle" if self._stop.is_set() else "finished"
                    self._expire_commands()

    def _simulate(
        self,
        cfg: CityConfig,
        net: sumolib.net.Net,
        network_args: list[str],
        routes: list[Path],
        smart: list[dict],
        areas: list[ParkingArea],
        span: range,
        additional: list[Path],
        maps: dict[str, SignalGroupMap],
        poller: _SignalPoller,
        label: str,
        step_s: float,
    ) -> None:
        controllers = poller.controllers
        begin, end = span.start * 3600, span.stop * 3600
        start_sumo(
            [
                binary("sumo"), *network_args, "-r", ",".join(map(str, routes)),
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
        edges = EdgeReadings(incoming, realtime=bool(poller.realtime))
        detectors = {jid: ApproachDetectors(m.approaches(), edges=edges) for jid, m in maps.items()}
        ambulances = Ambulances(net, maps, run_id=self._history.run_id) if controllers else None
        experiment_trip = None
        index = {a.id: i for i, a in enumerate(areas)}
        code: dict[str, str] = {}
        heading: dict[str, str] = {}  # vehicle -> parking area it is driving to
        parked: dict[str, str] = {}
        reserved: Counter[str] = Counter()
        occupancy: dict[str, int] = dict.fromkeys(index, 0)
        read_parking = parking_count_reader(areas, realtime=bool(poller.realtime))
        events = _StepEvents(realtime=bool(poller.realtime))
        totals = Counter()
        hotspots: list[dict[str, Any]] = []
        arrived = teleports = 0
        # Waiting, in vehicle-seconds: every driving (not parked) vehicle below 5 km/h, city-wide, and every
        # halting vehicle on the approaches of the smart crossroads, per step x step length. Modeled.
        city_wait_vs = smart_wait_vs = 0.0
        next_hotspots = 0.0
        pacer = _RealtimePacer() if poller.realtime else None
        wall0, sim0 = time.monotonic(), float(begin)
        speed_seen = -1.0  # anchor pacing after the first step (loading must not count as lag)
        while not self._stop.is_set():
            if traci.simulation.getMinExpectedNumber() <= 0:
                break
            traci.simulationStep()
            t = traci.simulation.getTime()
            events.refresh(t)
            for vid in events.read(tc.VAR_DEPARTED_VEHICLES_IDS):
                traci.vehicle.subscribe(
                    vid, (tc.VAR_POSITION, tc.VAR_SPEED, tc.VAR_ANGLE, tc.VAR_ROAD_ID, tc.VAR_SLOPE)
                )
                vtype = traci.vehicle.getTypeID(vid)
                c = code[vid] = AMBULANCE_CODE if vtype == AMBULANCE_TYPE else CODES.get(vtype.split("@")[0], "c")
                if c in _PARKERS and areas and rng.random() < opt.share_of_car_trips:
                    self._send_to_parking(vid, net, areas, occupancy, reserved, heading, totals, rng, opt)
            for vid in events.read(tc.VAR_PARKING_STARTING_VEHICLES_IDS):
                if vid in heading:
                    pa = heading.pop(vid)
                    reserved[pa] -= 1
                    parked[vid] = pa
            for vid in events.read(tc.VAR_PARKING_ENDING_VEHICLES_IDS):
                parked.pop(vid, None)
            arrivals = set(events.read(tc.VAR_ARRIVED_VEHICLES_IDS))
            for vid in arrivals:
                code.pop(vid, None)
                parked.pop(vid, None)
                if vid in heading:
                    reserved[heading.pop(vid)] -= 1
            arrived += events.read(tc.VAR_ARRIVED_VEHICLES_NUMBER)
            teleports += events.read(tc.VAR_TELEPORT_STARTING_VEHICLES_NUMBER)
            # Pace here so variable SUMO step work uses the gap before the next sample. Never sleep
            # with a decision already received, or use network/host timestamps as the display clock.
            if pacer:
                self.speed = 1.0
                if not pacer.wait(t - begin, self._stop):
                    break
            # Operator requests, then ambulances asking for preemption (requests; the controllers decide).
            consumed = self._apply_commands(controllers, ambulances, t)
            if ambulances is not None:
                if self.experiment_ambulance and experiment_trip is None and t >= self.experiment_ambulance[0]:
                    _, target, approach, priority = self.experiment_ambulance
                    experiment_trip = ambulances.dispatch(target, approach, t=t, priority=priority)
                ambulances.step(
                    t, controllers, arrived=arrivals, teleported=set(events.read(tc.VAR_TELEPORT_STARTING_VEHICLES_IDS))
                )
            # Smart crossroads: virtual detectors -> TAZYN controller (decides) -> SUMO displays the aspects.
            if pacer:
                pacer.begin_poll()
            readings = poller.step(t, int((t - begin) * 1000), detectors, maps)
            if pacer:
                pacer.published()
            if ambulances:
                ambulances.reconcile(controllers)
            if experiment_trip:
                self.experiment_result = {
                    "dispatch_s": experiment_trip.dispatch_s,
                    "route": list(experiment_trip.route),
                    "crossed_s": experiment_trip.crossed_s,
                    "completed": experiment_trip.status == "arrived",
                    "arrived_s": experiment_trip.arrived_s,
                    "status": experiment_trip.status,
                }
            occupancy.update(read_parking())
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
            queues = edges.queues()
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
                "ambulances": ambulances.report() if ambulances is not None else [],
                "closures": ambulances.closures() if ambulances else [],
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
            if cfg.slug == "taza":
                frame["terrain"] = _terrain_readings(cars, subs)
                frame["provenance"] = {
                    **frame["provenance"],
                    "terrain": "KraussPS on estimated lane gradients from Copernicus GLO-30 (30 m surface grid)",
                }
            with self._lock:
                for key in consumed:
                    self._voted.pop(key, None)
                # A selected completed trip remains inspectable after it drops out of the live window.
                for trip in frame["ambulances"]:
                    if trip["status"] in ("arrived", "unconfirmed"):
                        self._trip_archive[trip["id"]] = trip
                if ambulances:
                    for event in ambulances.events:
                        jid = event.get("junction")
                        if jid in controllers:
                            event["platform"] = controllers[jid].report()["platform"]
                        self._history.append(t, **event)
                    ambulances.events.clear()
                self._history.observe(t, frame["signals"])
                frame["events"] = list(reversed(list(islice(reversed(self._history.events), 64))))
                frame["queue_samples"] = list(reversed(list(islice(reversed(self._history.samples), 60))))
                self._revision += 1
                self.frame = frame
                # A late reply may carry an actual change. Save it and its history even if this
                # step triggers the hard stop. No client observes a partially populated frame.
                try:
                    if pacer:
                        pacer.finish(t - begin)
                except RuntimeError as exc:
                    self.status, self.error = "error", f"RuntimeError: {exc}"
                    raise
                finally:
                    frame["stats"]["realtime_stalls"] = pacer.stalls if pacer else 0
                    frame["stats"]["realtime_max_lag_s"] = round(pacer.max_stall_s, 2) if pacer else 0.0
            if self.until_s is not None and t >= self.until_s:
                break
            if pacer:
                continue
            # Simulation-clock controllers can run at an operator-selected speed.
            if self.speed != speed_seen:
                wall0, sim0, speed_seen = time.monotonic(), t, self.speed
            lag = (t - sim0) / max(self.speed, 0.1) - (time.monotonic() - wall0)
            if lag > 0:
                self._stop.wait(lag)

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
