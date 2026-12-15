"""Real local Qwen questions about a pinned replay while a separate host-only city keeps advancing."""

import json
import os
import platform
import sys
import time
from datetime import UTC, datetime

from fastapi.testclient import TestClient

from tazyn_api.app import app
from tazyn_city.live import ARTIFACTS


def main() -> int:
    os.environ["TAZYN_CITY_QNX"] = ""
    log = ARTIFACTS / "implementation-ai"
    log.mkdir(parents=True, exist_ok=True)
    with TestClient(app) as client:
        base = "/api/intelligence"
        status = client.get(f"{base}/status").raise_for_status().json()
        if not status["local_ready"]:
            print("BLOCKED: loopback model server is unavailable")
            return 3
        record = {
            "utc": datetime.now(UTC).isoformat(),
            "command": "python services/city-api/tests/offline_replay.py",
            "platform": platform.platform(),
            "python": sys.version,
            "model": status["local_model"],
            "questions": [],
        }
        city = client.app.state.city
        city.start("taza", 7, 1, 1.0, "tazyn", "queue-weighted")
        start = time.monotonic()
        while not city.snapshot(lite=True)["frame"] and time.monotonic() - start < 180:
            if city.status == "error":
                raise RuntimeError(city.error)
            time.sleep(0.5)
        frame = city.snapshot(lite=True)["frame"]
        if not frame or not all(s["controller"]["platform"] == "host" for s in frame["signals"]):
            raise RuntimeError("Missing host-only city simulation")
        record["run_id"] = city.run_id
        record["signals"] = {s["id"]: s["controller"]["platform"] for s in frame["signals"]}
        previous = None
        success = True
        for question in (
            "What was the light doing when the ambulance asked for priority at RN29 and Rue Anoual?",
            "From that recording alone, how much time did the ambulance save? What would we need to measure it?",
        ):
            body = {
                "role": "operator",
                "question": question,
                "mode": "local",
                "compare": False,
                "previous_id": previous,
                "event_id": "replay:e11c" if not previous else None,
            }
            start = time.monotonic()
            previous = client.post(f"{base}/ask", json=body).raise_for_status().json()["id"]
            updates = []
            while True:
                job = client.get(f"{base}/jobs/{previous}").raise_for_status().json()
                snap = city.snapshot(lite=True)
                frame = snap["frame"]
                updates.append(
                    {
                        "elapsed": round(time.monotonic() - start, 2),
                        "revision": snap["revision"],
                        "clock": frame["clock"],
                        "status": snap["status"],
                    }
                )
                if job["status"] != "running" or time.monotonic() - start > 380:
                    break
                time.sleep(1)
            delta = updates[-1]["revision"] - updates[0]["revision"]
            success = success and (
                job["provider"] == "local"
                and job["status"] == "done"
                and job["event_id"] == "replay:e11c"
                and job["comparison_id"] is None
                and len(job["specialists"]) == 2
                and delta > 0
                and all(s["status"] == "running" for s in updates)
            )
            record["questions"].append({"input": body, "job": job, "updates": updates, "revision_delta": delta})
            record["workflow_completed"] = success and len(record["questions"]) == 2
            (log / f"replay-{city.run_id.replace(':', '-')}.json").write_text(
                json.dumps(record, indent=2), encoding="utf-8"
            )
            print(
                "Host updates",
                delta,
                "seconds",
                job.get("seconds"),
                "response",
                ascii(job["answer"]),
                job["error"],
                flush=True,
            )
            if not success:
                break
        return 0 if success else 1


if __name__ == "__main__":
    raise SystemExit(main())
