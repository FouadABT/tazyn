"""Optional real local inference check. Requires llama-server, an installed SUMO and the host controller."""

import json
import platform
import sys
import time
from datetime import UTC, datetime

from fastapi.testclient import TestClient

from tazyn_api.app import app
from tazyn_city.live import ARTIFACTS


def main() -> int:
    log = ARTIFACTS / "implementation-ai"
    log.mkdir(parents=True, exist_ok=True)
    with TestClient(app) as client:
        base = "/api/intelligence"
        status = client.get(f"{base}/status").raise_for_status().json()
        if not status["local_ready"]:
            print("BLOCKED: loopback model server is unavailable")
            return 3
        start = time.monotonic()
        body = {
            "event_id": "replay:e11c",
            "role": "planner",
            "mode": "local",
            "compare": True,
            "question": "Compare the ambulance with and without priority. Did it cross sooner? "
            "Give one measured trade-off. Separate the recorded event from the new simulation.",
        }
        jid = client.post(f"{base}/ask", json=body).raise_for_status().json()["id"]
        record = {
            "utc": datetime.now(UTC).isoformat(),
            "command": "python services/city-api/tests/offline_walkthrough.py",
            "platform": platform.platform(),
            "python": sys.version,
            "model": status["local_model"],
            "input": body,
        }
        while True:
            job = client.get(f"{base}/jobs/{jid}").raise_for_status().json()
            cid = job["comparison_id"]
            comparison = client.get(f"{base}/comparisons/{cid}").raise_for_status().json()
            if job["status"] != "running" or time.monotonic() - start > 500:
                break
            time.sleep(1)
        passed = (
            job["status"] == "done"
            and len(job["specialists"]) == 2
            and job["provider"] == "local"
            and comparison["status"] == "done"
            and bool(job["answer"])
        )
        record.update(job=job, comparison=comparison, seconds=time.monotonic() - start, workflow_completed=passed)
        (log / f"{jid}.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
        print(jid, comparison["status"], job["status"], job["error"], ascii(job["answer"]))
        print("Workflow completed. Check the model's claims against the saved measures." if passed else "FAILED")
        return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
