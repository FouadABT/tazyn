"""Rehearse a simulated RN29 closure with an identified USB model and five QNX reports.

The operator explicitly requests this exercise. No route is accepted, and no aspect is commanded here.
Never run against field equipment. The API and operator credential stay on the local machine.
"""

import argparse
import http.client
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

TARGET = "junction:rn29-anoual"
EDGE = "104390873"


def request(port: int, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {"Content-Type": "application/json"}
        if path == "city/closure":
            headers["X-Tazyn-Operator"] = os.environ["TAZYN_OPERATOR_TOKEN"]
        conn.request("GET" if body is None else "POST", "/api/" + path, json.dumps(body) if body else None, headers)
        resp = conn.getresponse()
        data = json.loads(resp.read())
        if resp.status != 200:
            raise RuntimeError(f"{path} returned {resp.status}")
        return data
    finally:
        conn.close()


def demo(port: int, out: Path) -> None:
    def state() -> dict[str, Any]:
        return request(port, "city/state?lite=true")

    def board() -> dict[str, Any]:
        return next(s for s in request(port, "devices")["signals"] if s["junction_id"] == TARGET)

    start = state()
    run = start["run_id"]
    if start["status"] != "running" or start["speed"] != 1 or not start["run"]["realtime"]:
        raise RuntimeError("Start the real-time city at 1x first.")
    first = start["frame"]
    existing = {a["id"] for a in first["ambulances"]}
    if any(a["status"] in ("driving", "dispatched") for a in first["ambulances"]):
        raise RuntimeError("Wait for existing trips to finish.")
    if any(c["status"] != "open" for c in first["closures"]):
        raise RuntimeError("Clear existing closures before this exercise.")
    if len(first["signals"]) != 5 or any(
        not (c := s.get("controller")) or c["platform"] != "qnx" or c["mode"] != "ADAPTIVE" or c.get("lost")
        for s in first["signals"]
    ):
        raise RuntimeError("Wait for all five QNX controllers to be adaptive.")
    if not os.getenv("TAZYN_OPERATOR_TOKEN"):
        raise RuntimeError("Configure the operator credential first.")

    def observation() -> tuple[dict, dict]:
        city = state()
        if city["run_id"] != run or city["status"] != "running":
            raise RuntimeError("City changed or stopped.")
        f, d = city["frame"], board()
        if not (
            d["mode"] == "external"
            and d["hardware"] == "esp32"
            and d["transport"] == "usb-serial"
            and d["connected"]
            and d["link"] == "ok"
            and not d["conflict"]
            and d.get("controller_platform") == "qnx"
            and (d.get("barrier") or {}).get("run_id") == run
        ):
            raise RuntimeError("The live USB model or its current run cannot be verified.")
        return f, d

    def record(f: dict, d: dict) -> None:
        data = {
            "utc": datetime.now(UTC).isoformat(),
            "run": run,
            "clock": f["clock"],
            "t_s": f["t_s"],
            "board": d,
            "closures": [{k: c[k] for k in ("edge", "status", "affected")} for c in f["closures"]],
            "trips": [
                {
                    "id": a["id"],
                    "status": a["status"],
                    "version": a["route_version"],
                    "routing": a["routing"],
                    "proposals": [p["status"] for p in a.get("proposals", [])],
                }
                for a in f["ambulances"]
            ],
            "monitors": {s["id"]: s["controller"]["monitor"]["violations"] for s in f["signals"]},
        }
        with out.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(data) + "\n")

    f, d = observation()
    if d["barrier"]["reported"] != "up" or d["barrier"]["state"] != "clear":
        raise RuntimeError("Expected a clear approach and an up report before dispatch.")
    record(f, d)
    print(
        "Dispatch", run, f["clock"], request(port, "city/ambulance", {"junction": TARGET, "approach": "W"}), flush=True
    )
    until = time.monotonic() + 16
    while time.monotonic() < until:
        time.sleep(0.55)
        f, d = observation()
        record(f, d)
        trips = [a for a in f["ambulances"] if a["id"] not in existing]
        if (
            len(trips) == 1
            and trips[0]["target"] == TARGET
            and trips[0]["approach"] == "W"
            and trips[0]["status"] in ("driving", "dispatched")
            and EDGE in trips[0]["remaining"][1:]
        ):
            trip_id = trips[0]["id"]
            break
    else:
        raise RuntimeError("No matching trip with Rue Anoual ahead. The road remains unchanged.")

    def closure(status: str) -> None:
        print(
            "Operator exercise",
            status,
            request(port, "city/closure", {"edge": EDGE, "status": status, "run_id": run}),
            flush=True,
        )

    seen = set()
    try:
        closure("closed")
        until = time.monotonic() + 12
        while time.monotonic() < until:
            time.sleep(0.7)
            f, d = observation()
            record(f, d)
            if (
                d["barrier"]["command"] == "down"
                and d["barrier"]["reported"] == "down"
                and d["barrier"]["edge"] == EDGE
                and d["barrier"]["state"] == "closed"
                and any(
                    c["edge"] == EDGE and c["status"] == "closed" and trip_id in c["affected"] for c in f["closures"]
                )
            ):
                seen.add("down")
    finally:
        closure("open")
    until = time.monotonic() + 12
    while time.monotonic() < until:
        time.sleep(0.55)
        f, d = observation()
        record(f, d)
        if (
            d["barrier"]["reported"] == "up"
            and d["barrier"]["command"] == "up"
            and d["barrier"]["state"] == "clear"
            and any(c["edge"] == EDGE and c["status"] == "open" for c in f["closures"])
        ):
            seen.add("up")
            break
    print("Reported model settings", sorted(seen), flush=True)
    if seen != {"down", "up"}:
        raise RuntimeError("One or both model settings unconfirmed. Verify the simulated street and model.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--run-model-drill", action="store_true", required=True)
    args = parser.parse_args()
    if args.out.exists():
        sys.exit("Use a new path to preserve the earlier run.")
    demo(args.port, args.out)
