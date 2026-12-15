"""Compare who decides the smart crossroads of a city run (modeled, same demand and seed).

    uv run python -m tazyn_api.city_compare --city taza --hours 7-9

Three runs over the same simulated window:
  1. ``sumo``        SUMO's own programs at the smart crossroads (netconvert defaults),
  2. ``fixed-time``  TAZYN controllers on their fixed plan (no optimizer),
  3. ``adaptive``    TAZYN controllers with the queue-weighted optimizer (advisory).

Numbers are MODELED: SUMO with assumed demand (no real counts for Taza). They show the effect of the control
strategy inside the model, not a prediction for the real city. Regressions are reported like improvements.
Output: ``artifacts/city/<slug>/compare-hAA-BB.json`` and ``.md``.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import traci

from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS, CityLive
from tazyn_city.network import build_dir
from tazyn_orchestrator import JunctionAgent, open_host_controller
from tazyn_orchestrator.paths import repo_root

from .city import CITY_CONTROLLER_CONFIG, CITY_STEP_MS, qnx_gateways

TARGET = "junction:rn29-anoual"

VARIANTS = (
    ("sumo", "sumo", "queue-weighted"),
    ("fixed-time", "tazyn", "fixed-time"),
    ("adaptive", "tazyn", "queue-weighted"),
)


def run_variant(
    city: str,
    start: int,
    hours: int,
    signals: str,
    strategy: str,
    *,
    root: Path = ARTIFACTS,
    duration_s: int | None = None,
    priority: bool | None = None,
) -> dict[str, Any]:
    """Run only in the CLI or a dedicated worker process. TraCI has process-global state."""
    if qnx_gateways():
        raise RuntimeError("Host comparisons cannot use TAZYN_CITY_QNX.")
    side_waits: dict[str, float] = {}

    class MeasuredHost(JunctionAgent):
        def advance(self, t_ms: int, readings: Any) -> tuple[str, str]:
            if self.junction_id == TARGET and root != ARTIFACTS:
                # Sample consecutive standing time on the two side approaches, on the TraCI owner thread.
                for arm, edges in live.maps[TARGET].approaches().items():
                    if arm in ("N", "S"):
                        for edge in edges:
                            for vehicle in traci.edge.getLastStepVehicleIDs(edge):
                                wait = traci.vehicle.getWaitingTime(vehicle)
                                side_waits[arm] = max(side_waits.get(arm, 0.0), wait)
            return super().advance(t_ms, readings)

    def host_only(junction: str, strategy: str) -> JunctionAgent:
        config = repo_root() / CITY_CONTROLLER_CONFIG
        client = open_host_controller(config)
        try:
            return MeasuredHost(junction, client, config, strategy, step_ms=CITY_STEP_MS)
        except BaseException:
            client.close()
            raise

    live = CityLive(controller_factory=host_only)
    if root != ARTIFACTS:
        if not hasattr(live, "artifacts_root"):
            raise RuntimeError("This simulator cannot isolate experiment files.")
        live.artifacts_root = root
    if priority is not None:
        live.experiment_ambulance = (start * 3600 + 60, TARGET, "W", priority)
    live.until_s = start * 3600 + (duration_s or hours * 3600)
    live.start(city, start, hours, 1e6, signals, strategy)  # unpaced: as fast as SUMO runs
    t0 = time.monotonic()
    try:
        while live.status in ("preparing", "running"):
            if root != ARTIFACTS and (root / "cancel").exists():
                raise InterruptedError("Comparison cancelled.")
            if time.monotonic() - t0 > 600:
                raise TimeoutError("Host comparison exceeded ten minutes.")
            time.sleep(0.1)
        snap = live.snapshot(lite=True)
    finally:
        live.stop()
    if snap["status"] == "error" or not snap["frame"]:
        raise RuntimeError(f"{signals}/{strategy} run failed: {snap['error']}")
    f = snap["frame"]
    if duration_s and f["t_s"] != live.until_s:
        raise RuntimeError("The simulation ended before the requested comparison window.")
    s = f["stats"]
    ctl = [x["controller"] for x in f["signals"] if x["controller"]]
    if any(c["clock"] != "simulation" for c in ctl):
        raise RuntimeError("a realtime controller took part; comparison results would be meaningless")
    if signals == "tazyn" and (
        len(ctl) != len(load_city(city).smart_junction) or any(c["platform"] != "host" for c in ctl)
    ):
        raise RuntimeError("Incomplete set of host controllers.")
    ambulance = live.experiment_result if priority is not None else {}
    crossed = ambulance.get("crossed_s")
    digits = 6 if duration_s else 1
    return {
        "end_clock": f["clock"],
        "wall_s": round(time.monotonic() - t0, 1),
        "trips_completed": s["arrived"],
        "smart_wait_veh_h": round(s["smart_wait_vs"] / 3600, digits),
        "city_wait_veh_h": round(s["city_wait_vs"] / 3600, digits),
        "unfinished": s["on_network"] + f["parking"]["parked"],
        "side_waits_s": side_waits,
        "max_side_wait_s": max(side_waits.values(), default=None),
        "ambulance_crossing_s": crossed - ambulance["dispatch_s"] if crossed is not None else None,
        "ambulance": ambulance,
        "teleports": s["teleports"],
        "monitor_checks": sum(c["monitor"]["checks"] for c in ctl),
        "monitor_violations": sum(c["monitor"]["violations"] for c in ctl),
        "recommendations": {k: sum(c["recommendations"][k] for c in ctl) for k in ("accepted", "rejected", "withheld")},
        "controllers_lost": sum(1 for c in ctl if c["lost"]),
        "platforms": sorted({c["platform"] for c in ctl}),
    }


def _pct(new: float, base: float) -> str:
    if base == 0:
        return "n/a"
    return f"{(new - base) / base * 100:+.1f} %"


def render(result: dict[str, Any]) -> str:
    r = result["runs"]
    base = r["sumo"]
    lines = [
        f"# {result['city']}: who decides the smart crossroads — {result['window']} (MODELED)",
        "",
        "Same network, demand and seed for every run. SUMO model with **assumed** demand; not a prediction for",
        "the real city. Lower waiting is better; changes are relative to SUMO's own programs.",
        "",
        "| Run | Waiting at the 5 smart crossroads (veh·h) | Waiting city-wide (veh·h) | Trips completed |"
        " Stuck vehicles removed | Monitor violations |",
        "|---|---|---|---|---|---|",
    ]
    names = {"sumo": "SUMO programs", "fixed-time": "TAZYN, fixed plan", "adaptive": "TAZYN, adaptive (advisory)"}
    for k, v in r.items():
        lines.append(
            f"| {names[k]} | {v['smart_wait_veh_h']} ({_pct(v['smart_wait_veh_h'], base['smart_wait_veh_h'])}) "
            f"| {v['city_wait_veh_h']} ({_pct(v['city_wait_veh_h'], base['city_wait_veh_h'])}) "
            f"| {v['trips_completed']} | {v['teleports']} | {v['monitor_violations'] if k != 'sumo' else '—'} |"
        )
    a = r["adaptive"]["recommendations"]
    lines += [
        "",
        f"Adaptive run: {a['accepted']} recommendations accepted, {a['rejected']} rejected, {a['withheld']} withheld "
        f"by the optimizer; {r['adaptive']['monitor_checks']} independent monitor checks.",
        f"Controllers: {', '.join(r['adaptive']['platforms'])} (host = not QNX). Environment: {result['environment']}.",
    ]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--city", default="taza")
    ap.add_argument("--hours", default="7-9", help="window A-B in hours of the day, e.g. 7-9")
    args = ap.parse_args(argv)
    if qnx_gateways():
        # Realtime controllers keep state between runs and cannot be run faster than real time: a comparison
        # against them would be meaningless (safety review F2/F10). Host builds only.
        ap.error("unset TAZYN_CITY_QNX: the comparison runs host controllers on the simulation clock only")
    a, b = (int(x) for x in args.hours.split("-"))
    if not 0 <= a < b <= 24:
        ap.error("--hours must be A-B with 0 <= A < B <= 24")
    runs = {}
    for name, signals, strategy in VARIANTS:
        print(f"running {name} ...", flush=True)
        runs[name] = run_variant(args.city, a, b - a, signals, strategy)
        print(f"  {runs[name]}", flush=True)
    result = {
        "city": args.city,
        "window": f"{a:02d}:00-{b:02d}:00",
        "generated_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "modeled": True,
        "environment": (
            f"{platform.system()} {platform.release()}, Python {sys.version.split()[0]}, Eclipse SUMO 1.29.0"
        ),
        "runs": runs,
    }
    out = build_dir(load_city(args.city), ARTIFACTS) / f"compare-h{a:02d}-{b:02d}"
    out.with_suffix(".json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    out.with_suffix(".md").write_text(render(result), encoding="utf-8")
    print(render(result))
    print(f"written: {out}.json / .md")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
