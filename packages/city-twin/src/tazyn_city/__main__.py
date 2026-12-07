"""CLI:  python -m tazyn_city <command> [city] [--hours A-B]

fetch-osm  refresh the committed OSM extract from Overpass (network access; review the diff)
build      OSM extract -> SUMO network with the city's smart junctions
run        build demand for --hours (default 6-10) and run a headless baseline; print hourly table
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from .baseline import hourly, run_baseline
from .config import load_city
from .demand import build_demand
from .network import build_dir, build_network, network_summary
from .osm import fetch_osm
from .sumo_env import version

ARTIFACTS = Path(__file__).resolve().parents[4] / "artifacts"


def _hours(args: list[str]) -> range:
    if "--hours" in args:
        a, b = args[args.index("--hours") + 1].split("-")
        return range(int(a), int(b))
    return range(6, 10)


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    cmd = argv[0]
    city = argv[1] if len(argv) > 1 and not argv[1].startswith("--") else "taza"
    cfg = load_city(city)
    if cmd == "fetch-osm":
        print("wrote", fetch_osm(cfg), "- review the diff before committing (ODbL attribution required)")
        return 0
    if cmd not in ("build", "run"):
        print(__doc__)
        return 2
    t0 = time.monotonic()
    net, junctions = build_network(cfg, ARTIFACTS)
    print(f"{version()} | network {net} built in {time.monotonic() - t0:.0f} s")
    print("network:", json.dumps(network_summary(net)))
    for j in junctions:
        print(f"  smart junction {j.id:38} -> SUMO {j.sumo_id:14} snap {j.snap_m:5.1f} m, {j.incoming} incoming")
    if cmd == "build":
        return 0
    hours = _hours(argv)
    out = build_dir(cfg, ARTIFACTS) / f"run-h{hours.start:02d}-{hours.stop:02d}"
    out.mkdir(exist_ok=True)
    routes = build_demand(cfg, net, out, hours)
    t1 = time.monotonic()
    summary = run_baseline(net, routes, out, hours.start * 3600, hours.stop * 3600 + 1800)
    rows = hourly(summary)
    (out / "hourly.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
    print(f"MODELED baseline (real OSM streets, ASSUMED demand, no TAZYN control), {time.monotonic() - t1:.0f} s:")
    print(" hour | vehicles in hour (assumed) | on network (mean) | halting (mean) | mean speed km/h | arrived")
    for r in rows:
        h = int(r["hour"])
        n = cfg.demand.vehicles_in_hour(h) if h in hours else 0
        print(
            f"  {h:02d}h | {n:26} | {r['running_mean']:17} | {r['halting_mean']:14} |"
            f" {r['mean_speed_kmh']:15} | {r['arrived']}"
        )
    print("teleports (vehicles removed after 300 s stuck):", rows[-1]["teleports"] if rows else 0)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
