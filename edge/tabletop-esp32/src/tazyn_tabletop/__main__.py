"""python -m tazyn_tabletop --port COM4 [--junction junction:...] [--api http://127.0.0.1:8000] [--log FILE]

Mirrors one smart crossroad of the running city onto the ESP32 table-top model until Ctrl+C.
"""

from __future__ import annotations

import argparse
import http.client
import json
import logging
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

import serial

from tazyn_tabletop.barrier import Barrier
from tazyn_tabletop.bridge import Bridge, Port, SerialPort
from tazyn_tabletop.net import MAX_BODY, check_api, opener

DEFAULT_JUNCTION = "junction:mohammed-v-bir-anzaren"
NAMES = {"G": "GREEN", "Y": "YELLOW", "R": "RED", "F": "FLASHING RED"}


def make_fetch(api: str, allow_remote: bool = False):
    check_api(api, allow_remote)
    url = api.rstrip("/") + "/api/city/state?lite=true"
    op = opener()

    def fetch() -> dict[str, Any]:
        with op.open(url, timeout=1.0) as r:
            body = r.read(MAX_BODY + 1)
        if len(body) > MAX_BODY:
            raise ValueError("city state larger than 4 MB")
        return json.loads(body.decode("utf-8"))

    return fetch


def make_reporter(api: str, junction: str, hardware: str):
    """Heartbeat to the dashboard's device list (best effort): what the node says it shows."""
    device = "signal:" + junction.split(":", 1)[-1]
    url = f"{api.rstrip('/')}/api/devices/{urllib.parse.quote(device, safe=':')}/report"
    op = opener()

    def report(node_status: str, barrier: dict[str, Any] | None = None) -> None:
        f = dict(kv.split("=", 1) for kv in node_status.split()[1:] if "=" in kv)
        shown = f.get("shown", "")
        body: dict[str, Any] = {
            "hardware": hardware,
            "transport": "usb-serial",
            "shown": shown if len(shown) == 2 and set(shown) <= set("GYRF") else "",
            "link": f.get("link", "") if f.get("link") in ("ok", "lost") else "",
            "errors": int(f["errors"]) if f.get("errors", "").isdigit() else 0,
        }
        if barrier is not None:
            body["barrier"] = barrier
        req = urllib.request.Request(  # noqa: S310 - scheme checked by make_fetch
            url, data=json.dumps(body).encode(), headers={"content-type": "application/json"}
        )
        try:
            with op.open(req, timeout=0.5) as r:
                r.read(1024)
        except (OSError, http.client.HTTPException) as exc:
            logging.warning("device report unavailable (%s)", exc)

    return report


_STATUS = re.compile(
    rb"S seq=(?:None|[0-9]{1,16}) link=(?:ok|lost) shown=[GYRF]{2} barrier=(?:up|down) errors=[0-9]+"
    rb"(?: bseq=(?:None|[0-9]{1,16}))?"
)


def verify_node(port: Port, timeout_s: float = 4.0) -> bool:
    """Listen without transmitting. A running board may already have sent its boot greeting."""
    deadline = time.monotonic() + timeout_s
    pending = b""
    while time.monotonic() < deadline:
        *lines, pending = (pending + port.read_available()).split(b"\n")
        pending = pending[-256:]
        if any(line.strip() == b"H tazyn-tabletop 1" or _STATUS.fullmatch(line.strip()) for line in lines):
            return True
        time.sleep(0.04)
    return False


def open_port(name: str, verify: bool = False) -> SerialPort:
    """Open the ESP32's port, retrying every second until it is plugged in."""
    while True:
        try:
            port = SerialPort(name)
        except serial.SerialException:
            time.sleep(1.0)
            continue
        if verify:
            try:
                verified = verify_node(port)
            except serial.SerialException:
                port.close()
                continue
            if not verified:
                port.close()
                raise SystemExit(f"No TAZYN tabletop greeting or status on {name}. No commands sent to this port.")
            print(f"Recognized TAZYN tabletop protocol on {name}", flush=True)
        return port


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="tazyn_tabletop", description=__doc__)
    ap.add_argument("--port", required=True, help="ESP32 serial port, e.g. COM4 or /dev/ttyUSB0")
    ap.add_argument("--junction", default=DEFAULT_JUNCTION, help="smart crossroad id to mirror")
    ap.add_argument("--api", default="http://127.0.0.1:8000", help="TAZYN city API base URL (loopback)")
    ap.add_argument("--allow-remote-api", action="store_true", help="allow a non-loopback API (lab networks only)")
    ap.add_argument("--period", type=float, default=0.25, help="seconds between commands (0.05-0.5)")
    ap.add_argument("--hardware", default="esp32", choices=["esp32", "arduino", "other"], help="board behind the port")
    ap.add_argument("--verify-node", action="store_true", help="listen for TAZYN firmware before sending any commands")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument(
        "--barrier", action="store_true", help="mirror confirmed closures affecting this junction's trips"
    )
    mode.add_argument("--barrier-edge", help="mirror one directed SUMO edge, e.g. --barrier-edge=104390873")
    ap.add_argument("--log", type=Path, help="append bridge commands and serial reports as JSON lines")
    args = ap.parse_args(argv)
    if args.barrier_edge is not None and not args.barrier_edge.strip():
        ap.error("--barrier-edge needs a directed SUMO edge ID")
    barrier = Barrier(args.barrier_edge) if args.barrier or args.barrier_edge else None
    if not 0.05 <= args.period <= 0.5:
        raise SystemExit("--period must be between 0.05 and 0.5 s (the model's watchdog is 1 s)")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    fetch = make_fetch(args.api, args.allow_remote_api)
    verify = args.verify_node or barrier is not None
    port = open_port(args.port, verify)
    logf = args.log.open("a", encoding="utf-8", buffering=1) if args.log else None
    record = (lambda rec: logf.write(json.dumps({"wall": time.time(), **rec}) + "\n")) if logf else None
    bridge = Bridge(fetch=fetch, port=port, junction_id=args.junction, record=record, barrier=barrier)
    print(f"table-top bridge: {args.junction} -> {args.port} (Ctrl+C to stop; the model then flashes red)")
    last = None
    last_barrier = None
    if barrier:
        print("model barrier enabled for", barrier.edge or "confirmed closures affecting trips to this junction")
    report = make_reporter(args.api, args.junction, args.hardware)
    report_interval = 0.4 if barrier is not None else 1.0
    next_report = 0.0
    try:
        while True:
            try:
                d = bridge.step()
                if time.monotonic() >= next_report and (status := bridge.take_status()):
                    next_report = time.monotonic() + report_interval
                    sample = bridge.barrier_report()
                    if sample:
                        state = (sample["command"], sample["reported"], sample["ack_seq"] is not None)
                        if state != last_barrier:
                            print(
                                f"barrier requested {state[0]} | board reports {state[1] or 'unknown'} | "
                                f"ack {sample['ack_seq'] or 'unconfirmed'}",
                                flush=True,
                            )
                            last_barrier = state
                    report(status, sample)
            except serial.SerialException as exc:  # cable pulled: the node is off or flashing red by itself
                print(
                    f"{time.strftime('%H:%M:%S')}  ESP32 disconnected ({exc}); waiting for {args.port} ...", flush=True
                )
                port.close()
                port = open_port(args.port, verify)
                bridge.port = port
                bridge.resync()
                last = None
                continue
            if (d.ns, d.ew, d.reason) != last:
                print(
                    f"{time.strftime('%H:%M:%S')}  NS {NAMES[d.ns]:<12} EW {NAMES[d.ew]:<12}  ({d.reason})",
                    flush=True,
                )
                last = (d.ns, d.ew, d.reason)
            time.sleep(args.period)
    except KeyboardInterrupt:
        print("stopping: model set to flashing red")
    finally:
        bridge.close()
        port.close()
        if logf:
            logf.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
