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
from typing import Any

from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS, CityLive
from tazyn_city.network import build_dir

from .city import city_controller_factory, qnx_gateways

VARIANTS = (
    ("sumo", "sumo", "queue-weighted"),
    ("fixed-time", "tazyn", "fixed-time"),
    ("adaptive", "tazyn", "queue-weighted"),
)


def run_variant(city: str, start: int, hours: int, signals: str, strategy: str) -> dict[str, Any]:
    live = CityLive(controller_factory=city_controller_factory)
    live.until_s = (start + hours) * 3600
    live.start(city, start, hours, 1e6, signals, strategy)  # unpaced: as fast as SUMO runs
    t0 = time.monotonic()
    while live.status in ("preparing", "running"):
        time.sleep(0.5)
    snap = live.snapshot(lite=True)
    live.stop()
    if snap["status"] == "error" or not snap["frame"]:
        raise RuntimeError(f"{signals}/{strategy} run failed: {snap['error']}")
    f = snap["frame"]
    s = f["stats"]
    ctl = [x["controller"] for x in f["signals"] if x["controller"]]
    if any(c["clock"] != "simulation" for c in ctl):
        raise RuntimeError("a realtime controller took part; comparison results would be meaningless")
    return {
        "end_clock": f["clock"],
        "wall_s": round(time.monotonic() - t0, 1),
        "trips_completed": s["arrived"],
        "smart_wait_veh_h": round(s["smart_wait_vs"] / 3600, 1),
        "city_wait_veh_h": round(s["city_wait_vs"] / 3600, 1),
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
