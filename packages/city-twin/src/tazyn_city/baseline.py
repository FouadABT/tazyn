"""Headless baseline run of the whole city (no TAZYN control), summarised per hour.

All numbers are MODELED: real street network, assumed demand, slope-aware KraussPS for Taza.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path

from .demand import VTYPES_FILE
from .network import driving_network
from .sumo_env import binary, run_logged


def run_baseline(net: Path, routes: list[Path], out_dir: Path, begin_s: int, end_s: int) -> Path:
    summary = out_dir / "summary.xml"
    run_logged(
        [
            binary("sumo"),
            *driving_network(net),
            "-r", ",".join(str(r) for r in routes),
            "-a", str(out_dir / VTYPES_FILE),
            "-b", str(begin_s),
            "-e", str(end_s),
            "--no-step-log",
            "--time-to-teleport", "300",
            "--summary-output", str(summary),
            "--statistic-output", str(out_dir / "statistics.xml"),
            "--duration-log.statistics",
        ],
        out_dir / "sumo-baseline.log",
    )  # fmt: skip
    return summary


def hourly(summary: Path) -> list[dict[str, float]]:
    """Per simulated hour: mean vehicles on the network, mean halting, mean speed, vehicles arrived."""
    buckets: dict[int, list[ET.Element]] = {}
    for step in ET.parse(summary).getroot().iter("step"):  # noqa: S314 - SUMO's own local output file
        buckets.setdefault(int(float(step.get("time", "0")) // 3600), []).append(step)
    rows = []
    for h, steps in sorted(buckets.items()):
        n = len(steps)

        def mean(key: str, _steps: list[ET.Element] = steps, _n: int = n) -> float:
            return sum(float(s.get(key, "0")) for s in _steps) / _n

        speeds = [float(s.get("meanSpeed", "-1")) for s in steps if float(s.get("meanSpeed", "-1")) >= 0]
        rows.append(
            {
                "hour": h,
                "running_mean": round(mean("running"), 1),
                "halting_mean": round(mean("halting"), 1),
                "mean_speed_kmh": round(3.6 * sum(speeds) / len(speeds), 1) if speeds else 0.0,
                "arrived": int(float(steps[-1].get("arrived", "0")) - float(steps[0].get("arrived", "0"))),
                "teleports": int(float(steps[-1].get("teleports", "0"))),
            }
        )
    return rows
