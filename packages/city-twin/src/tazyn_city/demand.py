"""Simulated city-wide traffic demand from the city's hourly profile (an ASSUMPTION, see city.toml).

For each simulated hour h, `profile[h] * peak_vehicles_per_hour` random trips are generated between
random streets with SUMO's randomTrips (seeded by `seed + h`, so every run is reproducible), and routed
on the real street network. One route file per hour; SUMO loads them together.
"""

from __future__ import annotations

import sys
from pathlib import Path

from .config import CityConfig
from .sumo_env import run_logged, tool
from .vehicles import MIX_ID, write_vtypes

VTYPES_FILE = "vtypes.add.xml"


def build_demand(cfg: CityConfig, net: Path, out_dir: Path, hours: range) -> list[Path]:
    d = cfg.demand
    files: list[Path] = []
    vtypes = write_vtypes(out_dir / VTYPES_FILE, d.vehicle_mix)
    for h in hours:
        n = d.vehicles_in_hour(h)
        if n == 0:
            continue
        trips, routes = out_dir / f"h{h:02d}.trips.xml", out_dir / f"h{h:02d}.rou.xml"
        run_logged(
            [
                sys.executable,
                tool("randomTrips.py"),
                "-n", str(net),
                "-o", str(trips),
                "-r", str(routes),
                "-b", str(h * 3600),
                "-e", str((h + 1) * 3600),
                "-p", f"{3600 / n:.4f}",
                "--fringe-factor", str(d.fringe_factor),
                "--min-distance", str(d.min_trip_m),
                "--seed", str(d.seed + h),
                "--prefix", f"h{h:02d}_",
                "--trip-attributes", f'type="{MIX_ID}" departLane="best" departSpeed="max"',
                "--additional-files", str(vtypes),
                "--validate",
            ],
            out_dir / f"h{h:02d}.demand.log",
        )  # fmt: skip
        # duarouter copies the vType definitions into every hourly file; SUMO rejects duplicates when several
        # files are loaded together, so keep them only in vtypes.add.xml (loaded once as an additional file).
        text = routes.read_text(encoding="utf-8")
        kept = [ln for ln in text.splitlines() if "<vType " not in ln]
        routes.write_text("\n".join(kept) + "\n", encoding="utf-8")
        files.append(routes)
    return files
