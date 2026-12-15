"""Record a short, host-only SUMO queue trace for an offline forecast check."""

from __future__ import annotations

import json
import os
import platform
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

from tazyn_api.city import city_controller_factory
from tazyn_api.experiments import _prepare_network
from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS, CityLive


def main() -> None:
    # Isolated process only. No real-time gateway or live API.
    os.environ["TAZYN_CITY_QNX"] = ""
    with tempfile.TemporaryDirectory(prefix="tazyn-forecast-") as temp:
        root = Path(temp)
        key = _prepare_network(root)
        live = CityLive(controller_factory=city_controller_factory)
        live.artifacts_root = root
        live.until_s = 8 * 3600 + 600
        try:
            live.start("taza", 8, 1, 1e6, "tazyn", "queue-weighted")
            start = time.monotonic()
            while live.status in ("preparing", "running") and time.monotonic() - start < 300:
                time.sleep(0.1)
            snap = live.snapshot(lite=True)
            if snap["status"] != "finished":
                raise RuntimeError(snap["error"] or "Run incomplete")
            signals = snap["frame"]["signals"]
            if len(signals) != 5 or not all(s["controller"]["platform"] == "host" for s in signals):
                raise RuntimeError("Expected five host controllers")
            history = live.history(snap["run_id"])
            trace = {
                "run_id": snap["run_id"],
                "network": key,
                "source": "Taza SUMO, modeled, host, 08:00-08:10",
                "platform": platform.platform(),
                "python": platform.python_version(),
                "seed": load_city("taza").demand.seed,
                "recorded": datetime.now(UTC).isoformat(),
                "queue_samples": history["queue_samples"],
            }
            path = ARTIFACTS / "implementation-ai" / "forecast-recording.json"
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_text(json.dumps(trace, indent=2), encoding="utf-8")
            print(len(history["queue_samples"]), "samples", path)
        finally:
            live.stop()


if __name__ == "__main__":
    main()
