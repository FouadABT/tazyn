"""Export JSON Schemas for every public contract.

uv run python -m tazyn_contracts.schemas            # write packages/event-schemas/json/
uv run python -m tazyn_contracts.schemas --check    # fail if committed schemas are stale
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from pydantic import BaseModel

from . import platform, traffic

MODELS: list[type[BaseModel]] = [
    platform.Municipality,
    platform.Tenant,
    platform.Role,
    platform.User,
    platform.City,
    platform.GeographicZone,
    platform.InfrastructureAsset,
    platform.EdgeDevice,
    platform.Sensor,
    platform.TelemetryEvent,
    platform.Incident,
    platform.Alert,
    platform.AuditEvent,
    traffic.RoadSegment,
    traffic.Lane,
    traffic.Approach,
    traffic.VehicleMovement,
    traffic.ConflictMatrix,
    traffic.SignalGroup,
    traffic.SignalPhase,
    traffic.TimingPlan,
    traffic.Intersection,
    traffic.TrafficObservation,
    traffic.VehicleQueue,
    traffic.OptimizationRecommendation,
    traffic.ControllerDecision,
    traffic.EmergencyPriorityRequest,
    traffic.ControllerStatus,
]


def default_out_dir() -> Path:
    # packages/domain-contracts/src/tazyn_contracts -> packages/event-schemas/json
    return Path(__file__).resolve().parents[3] / "event-schemas" / "json"


def render() -> dict[str, str]:
    out: dict[str, str] = {}
    for m in MODELS:
        schema = m.model_json_schema()
        schema["$id"] = f"https://tazyn.invalid/schemas/v1/{m.__name__}.schema.json"
        out[f"{m.__name__}.schema.json"] = json.dumps(schema, indent=2, sort_keys=True) + "\n"
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--out", type=Path, default=default_out_dir())
    args = ap.parse_args(argv)
    rendered = render()
    if args.check:
        stale = [
            n
            for n, txt in rendered.items()
            if not (args.out / n).is_file() or (args.out / n).read_text(encoding="utf-8") != txt
        ]
        if stale:
            print("stale or missing schemas:", ", ".join(stale), file=sys.stderr)
            print("run: uv run python -m tazyn_contracts.schemas", file=sys.stderr)
            return 1
        print(f"{len(rendered)} schemas up to date")
        return 0
    args.out.mkdir(parents=True, exist_ok=True)
    for n, txt in rendered.items():
        (args.out / n).write_text(txt, encoding="utf-8", newline="\n")
    print(f"wrote {len(rendered)} schemas to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
