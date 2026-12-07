"""Benchmark: run the SAME scenario and seed with each strategy and compare.

Outputs (under artifacts/benchmarks/, git-ignored):
  <scenario>-seed<seed>.json  full results incl. decisions and safety checks
  <scenario>-seed<seed>.md    human-readable comparison with provenance
  <scenario>-seed<seed>.csv   metric table
"""

from __future__ import annotations

import csv
import json
import platform
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from tazyn_sim import Scenario

from .paths import artifacts_dir, repo_root
from .runner import RunResult, run_scenario

COMPARED = [
    ("avg_delay_s", "Average stop-line delay (s)", "lower"),
    ("max_delay_s", "Maximum delay of a served vehicle (s)", "lower"),
    ("mean_queue_total_veh", "Mean total queue, all approaches (veh)", "lower"),
    ("max_queue_approach_veh", "Max queue on any approach (veh)", "lower"),
    ("throughput_vph", "Throughput (veh/h)", "higher"),
    ("stops", "Vehicles that stopped", "lower"),
    ("unserved_at_end", "Vehicles still queued at end", "lower"),
    ("rejected_commands", "Rejected controller commands", "info"),
    ("fallback_occurrences", "Fallback activations", "info"),
    ("safety_invariant_violations", "Safety invariant violations", "must be 0"),
]


def _git_rev() -> str:
    try:
        return subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=repo_root(),
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "uncommitted"


def provenance() -> dict[str, Any]:
    return {
        "generated_at_utc": datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "git_revision": _git_rev(),
        "host": f"{platform.system()} {platform.release()} {platform.machine()}",
        "python": platform.python_version(),
        "simulator": "tazyn_sim internal point-queue model (not validated against field data)",
    }


def run_benchmark(scenario: Scenario, strategies: list[str] | None = None) -> dict[str, Any]:
    strategies = strategies or list(scenario.strategies)
    results: dict[str, RunResult] = {s: run_scenario(scenario, s) for s in strategies}
    return {
        "scenario": {
            "id": scenario.id,
            "title": scenario.title,
            "seed": scenario.seed,
            "duration_s": scenario.duration_s,
            "file": scenario.source_path,
        },
        "provenance": provenance(),
        "results": {s: r.to_dict() for s, r in results.items()},
    }


def render_markdown(bench: dict[str, Any]) -> str:
    sc, prov, res = bench["scenario"], bench["provenance"], bench["results"]
    strategies = list(res)
    ctrl = next(iter(res.values()))["controller"]
    lines = [
        f"# Benchmark — {sc['title']} (`{sc['id']}`, seed {sc['seed']})",
        "",
        "> **Modeled results** from the internal point-queue simulator. They compare control strategies",
        "> under identical simulated demand; they are **not** real-world traffic measurements.",
        "",
        f"- Generated: {prov['generated_at_utc']} · git `{prov['git_revision']}` · {prov['host']}",
        f"- Controller: `{ctrl['impl']}` platform=`{ctrl['platform']}` clock=`{ctrl['clock']}`",
        f"- Duration: {sc['duration_s']} s simulated · Scenario file: `{sc['file']}`",
        "",
        "| Metric | " + " | ".join(strategies) + " | Better |",
        "|---|" + "---|" * len(strategies) + "---|",
    ]
    for key, label, better in COMPARED:
        vals = [res[s]["metrics"].get(key) for s in strategies]
        lines.append(f"| {label} | " + " | ".join("—" if v is None else str(v) for v in vals) + f" | {better} |")
    lines += ["", "## Safety properties", ""]
    for s in strategies:
        for p in res[s]["properties"]:
            lines.append(f"- [{'PASS' if p['passed'] else 'FAIL'}] `{s}` · {p['name']}: {p['detail']}")
    lines += ["", "Metric definitions: docs/hackathon/DEMO_SCENARIOS.md#metrics", ""]
    return "\n".join(lines)


def write_outputs(bench: dict[str, Any], out_dir: Path | None = None) -> list[Path]:
    out = out_dir or artifacts_dir() / "benchmarks"
    out.mkdir(parents=True, exist_ok=True)
    stem = f"{bench['scenario']['id']}-seed{bench['scenario']['seed']}"
    jp, mp, cp = out / f"{stem}.json", out / f"{stem}.md", out / f"{stem}.csv"
    jp.write_text(json.dumps(bench, indent=2), encoding="utf-8")
    mp.write_text(render_markdown(bench), encoding="utf-8")
    with cp.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        strategies = list(bench["results"])
        w.writerow(["metric", *strategies])
        for key, _, _ in COMPARED:
            w.writerow([key, *[bench["results"][s]["metrics"].get(key) for s in strategies]])
    return [jp, mp, cp]
