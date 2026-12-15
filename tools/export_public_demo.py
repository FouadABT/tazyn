"""Export static, read-only Taza demo data. Run with uv run python tools/export_public_demo.py.

An isolated SUMO run drives five local host controllers. Its frames are completely
separate from the recorded E11c QNX evidence. No lab API or gateway is contacted.
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path
from typing import Any

from tazyn_api.city import CITY_CONTROLLER_CONFIG, CITY_STEP_MS
from tazyn_api.replay import replay_data
from tazyn_city.config import load_city
from tazyn_city.live import CityLive, network_geometry
from tazyn_city.network import build_network
from tazyn_city.signs import signs_cached
from tazyn_city.sumo_env import binary
from tazyn_orchestrator import JunctionAgent, open_host_controller
from tazyn_orchestrator.paths import host_controller_binary, repo_root

ROOT = repo_root()
OUTPUT = ROOT / "artifacts" / "public-demo" / "data"
START = 8 * 3600 + 120
COUNT = 110
RN29 = "junction:rn29-anoual"
type Row = dict[str, Any]


def host_only(junction: str, strategy: str) -> JunctionAgent:
    """Do not use the API factory, which can be configured to connect to a QNX gateway."""
    config = ROOT / CITY_CONTROLLER_CONFIG
    controller = open_host_controller(config)
    try:
        return JunctionAgent(junction, controller, config, strategy, step_ms=CITY_STEP_MS)
    except BaseException:
        controller.close()
        raise


def prepare(root: Path) -> Path:
    cfg = load_city("taza")
    source = ROOT / "artifacts" / "city" / "taza"
    target = root / "city" / "taza"
    target.mkdir(parents=True)
    required = ["taza.net.xml", "smart_junctions.json"]
    if all((source / f).is_file() for f in required):
        for f in required:
            shutil.copy2(source / f, target / f)
        # Immutable inputs only. CityLive creates missing data inside this temporary tree.
        demand = ("run3-h08-09/h08.rou.xml", "run3-h08-09/vtypes.add.xml")
        if all((source / f).is_file() for f in demand):
            for f in demand:
                (target / f).parent.mkdir(exist_ok=True)
                shutil.copy2(source / f, target / f)
    else:
        build_network(cfg, root)
    return target


def pick(row: Row, fields: str) -> Row:
    return {name: row[name] for name in fields.split() if name in row}


def project(snap: Row) -> Row:
    """The public player only sees simulation data. No operator history or deployment metadata."""
    frame = snap["frame"]
    signals = frame["signals"]
    if len(signals) != 5 or any((s.get("controller") or {}).get("platform") != "host" for s in signals):
        raise ValueError("The public traffic sample requires five local host controllers")
    visible = pick(frame, "t_s clock vehicles stats terrain parking hotspots signals provenance")
    visible["ambulances"] = [
        pick(a, "id target approach status x y requests shape distance_m free_flow_s departed_s arrived_s")
        for a in frame["ambulances"]
    ]
    return {
        "run_id": "run:taza-public-host",
        "revision": frame["t_s"] - START + 1,
        "status": "running",
        "error": None,
        "speed": 1,
        "run": pick(snap["run"], "city start_hour hours signals strategy realtime"),
        "frame": visible,
    }


def record(root: Path) -> Row:
    live = CityLive(controller_factory=host_only)
    live.artifacts_root = root
    live.experiment_ambulance = (START + 4, RN29, "W", True)
    live.until_s = START + COUNT - 1
    samples: list[Row] = []
    deadline = time.monotonic() + 240
    try:
        live.start("taza", 8, 1, 6.0, "tazyn", "queue-weighted")
        while True:
            snapshot = live.snapshot()
            if snapshot["status"] == "error":
                raise RuntimeError(snapshot["error"])
            frame = snapshot["frame"]
            if frame and frame["t_s"] >= START + len(samples):
                if frame["t_s"] != START + len(samples):
                    raise RuntimeError("Missed a simulation sample. Retry on a less busy host.")
                samples.append(project(snapshot))
            if snapshot["status"] == "finished":
                break
            if time.monotonic() >= deadline:
                raise TimeoutError("Local traffic recording exceeded four minutes")
            time.sleep(0.01)
    finally:
        live.stop()
    if len(samples) != COUNT:
        raise RuntimeError("Incomplete traffic sample")
    print(f"Captured {len(samples)} samples, ambulance completed: {live.experiment_result.get('completed')}")
    return {"source": "Taza · SUMO simulation · five TAZYN host controllers", "intervalMs": 1000, "samples": samples}


def main() -> int:
    # Detect missing binaries here, before CityLive wraps worker errors as status strings.
    binary("sumo")
    if not host_controller_binary().is_file():
        raise FileNotFoundError("The configured host controller binary is unavailable.")
    with tempfile.TemporaryDirectory(prefix="tazyn-demo-") as folder:
        root = Path(folder)
        city = prepare(root)
        traffic = record(root)
        cfg = load_city("taza")
        net = city / "taza.net.xml"
        geometry = dict(network_geometry(cfg, net))
        geometry["parking"] = json.loads((city / "parking.json").read_bytes())
        signs = signs_cached(cfg, net)
        sign_data = {
            "signs": signs,
            "counts": Counter(f"{s['k']}:{s['s']}" for s in signs),
            "note": "Suggested signs are rule-based proposals for review.",
        }
        files = {"network": geometry, "signs": sign_data, "replay": replay_data(), "traffic": traffic}
        for name, data in files.items():
            text = json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
            (root / f"{name}.json").write_text(text, encoding="utf-8")
            print(f"{name}.json {len(text.encode())} bytes")
        OUTPUT.mkdir(exist_ok=True, parents=True)
        for name in files:
            shutil.copyfile(root / f"{name}.json", OUTPUT / f"{name}.json")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except FileNotFoundError as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        sys.exit(3)
