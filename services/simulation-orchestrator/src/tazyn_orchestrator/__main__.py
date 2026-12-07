"""CLI: python -m tazyn_orchestrator {list,run,bench} ...

Examples:
  python -m tazyn_orchestrator list
  python -m tazyn_orchestrator run s2-unequal-demand --strategy queue-weighted
  python -m tazyn_orchestrator bench s2-unequal-demand
  python -m tazyn_orchestrator bench --all
"""

from __future__ import annotations

import argparse
import json
import sys

from tazyn_sim import load_all, load_scenario

from .benchmark import render_markdown, run_benchmark, write_outputs
from .paths import scenarios_dir
from .runner import run_scenario


def _find(name: str):  # type: ignore[no-untyped-def]
    for sc in load_all(scenarios_dir()):
        if sc.id == name or sc.source_path.endswith(f"{name}.toml"):
            return sc
    p = scenarios_dir() / name
    if p.is_file():
        return load_scenario(p)
    raise SystemExit(f"unknown scenario {name!r}; try: python -m tazyn_orchestrator list")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="tazyn_orchestrator")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    r = sub.add_parser("run")
    r.add_argument("scenario")
    r.add_argument("--strategy", default="queue-weighted")
    r.add_argument("--json", action="store_true")
    b = sub.add_parser("bench")
    b.add_argument("scenario", nargs="?")
    b.add_argument("--all", action="store_true")
    args = ap.parse_args(argv)

    if args.cmd == "list":
        for sc in load_all(scenarios_dir()):
            print(f"{sc.id:32} seed={sc.seed:<6} {sc.duration_s:>6.0f}s  {sc.title}")
        return 0

    if args.cmd == "run":
        res = run_scenario(_find(args.scenario), args.strategy)
        if args.json:
            print(json.dumps(res.to_dict(), indent=2))
        else:
            print(f"{res.scenario_id} [{res.strategy}] controller={res.controller_impl}/{res.controller_platform}")
            for k, v in res.metrics.items():
                print(f"  {k:32} {v}")
            for p in res.properties:
                print(f"  [{'PASS' if p.passed else 'FAIL'}] {p.name}: {p.detail}")
        return 0 if all(p.passed for p in res.properties) else 1

    scenarios = load_all(scenarios_dir()) if args.all else [_find(args.scenario or "")]
    failed = False
    for sc in scenarios:
        bench = run_benchmark(sc)
        paths = write_outputs(bench)
        print(render_markdown(bench))
        print("written:", *[str(p) for p in paths], sep="\n  ")
        failed |= any(not p["passed"] for r in bench["results"].values() for p in r["properties"])
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
