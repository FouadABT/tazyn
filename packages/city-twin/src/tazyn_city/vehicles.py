"""Vehicle types of the city twin (SUMO vTypes). Dimensions are typical values; the mix is an assumption."""

from __future__ import annotations

from pathlib import Path

# name -> (code sent to the UI, SUMO vClass, length m, width m, height m, max speed m/s, accel, decel)
VEHICLE_TYPES: dict[str, tuple[str, str, float, float, float, float, float, float]] = {
    "car": ("c", "passenger", 4.5, 1.8, 1.5, 38.0, 2.6, 4.5),
    "taxi": ("t", "taxi", 4.3, 1.75, 1.5, 36.0, 2.6, 4.5),
    "motorcycle": ("m", "motorcycle", 2.1, 0.8, 1.4, 33.0, 3.5, 6.0),
    "van": ("v", "delivery", 5.8, 2.0, 2.4, 30.0, 2.0, 4.0),
    "truck": ("k", "truck", 9.5, 2.5, 3.4, 25.0, 1.3, 3.5),
    "bus": ("b", "bus", 12.0, 2.5, 3.2, 22.0, 1.2, 3.5),
}
CODES = {name: spec[0] for name, spec in VEHICLE_TYPES.items()}
MIX_ID = "mix"


def write_vtypes(path: Path, mix: dict[str, float]) -> Path:
    unknown = set(mix) - set(VEHICLE_TYPES)
    if unknown:
        raise ValueError(f"unknown vehicle types in vehicle_mix: {sorted(unknown)}")
    rows = []
    for name, share in mix.items():
        if share <= 0:
            continue
        _, vclass, length, width, height, vmax, accel, decel = VEHICLE_TYPES[name]
        rows.append(
            f'    <vType id="{name}" vClass="{vclass}" length="{length}" width="{width}" height="{height}" '
            f'maxSpeed="{vmax}" accel="{accel}" decel="{decel}" probability="{share}"/>'
        )
    xml = f'<additional>\n  <vTypeDistribution id="{MIX_ID}">\n' + "\n".join(rows) + "\n  </vTypeDistribution>\n"
    path.write_text(xml + "</additional>\n", encoding="utf-8")
    return path
