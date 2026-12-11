"""A signal node for any board that runs Python and can reach the TAZYN API (Raspberry Pi, a PC, ...).

    python -m tazyn_tabletop.http_node --device signal:rn29-anoual --driver print
    python -m tazyn_tabletop.http_node --device signal:rn29-anoual --driver gpiozero --hardware raspberry-pi

It polls `POST /api/devices/<id>/command` in a worker thread (about 6 Hz, so one slow reply does not look like
silence) and applies the same node rules as the ESP32 firmware (`node_logic`: watchdog -> flashing red, refusal
of conflicting or replayed commands). The main loop refreshes the lamps every 50 ms whatever the network does,
so a slow or dead API cannot hold a green: the 1 s watchdog always acts. The node decides nothing.

Drivers: `print` (console, for trying it on a PC) and `gpiozero` (Raspberry Pi GPIO; reference wiring below,
NOT yet run on real hardware; expect the lamps to go dark when the process exits). Model lamps only: never
real traffic equipment.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import queue
import sys
import threading
import time
import urllib.parse
import urllib.request
from collections.abc import Callable
from typing import Any, Protocol

from tazyn_tabletop.net import MAX_REPLY, check_api, opener
from tazyn_tabletop.node_logic import Logic

Lamps = tuple[tuple[bool, bool, bool], tuple[bool, bool, bool]]
# BCM pins for --driver gpiozero: NS red/yellow/green, EW red/yellow/green (each LED with its own resistor).
PI_PINS = ((17, 27, 22), (5, 6, 13))
REFRESH_S = 0.05


class Driver(Protocol):
    def show(self, lamps: Lamps) -> None: ...


class PrintDriver:
    def __init__(self) -> None:
        self.last: Lamps | None = None

    def show(self, lamps: Lamps) -> None:
        if lamps != self.last:
            ns, ew = ("".join(c if on else "-" for c, on in zip("RYG", g, strict=True)) for g in lamps)
            print(f"{time.strftime('%H:%M:%S')}  NS [{ns}]  EW [{ew}]", flush=True)
            self.last = lamps


class GpioZeroDriver:
    def __init__(self) -> None:
        from gpiozero import LED  # only on the Raspberry Pi

        self.leds = tuple(tuple(LED(pin) for pin in group) for group in PI_PINS)

    def show(self, lamps: Lamps) -> None:
        for leds, group in zip(self.leds, lamps, strict=True):
            for led, on in zip(leds, group, strict=True):
                led.value = 1 if on else 0


class Api:
    def __init__(self, base: str, device: str, hardware: str, allow_remote: bool) -> None:
        check_api(base, allow_remote)
        self.url = f"{base.rstrip('/')}/api/devices/{urllib.parse.quote(device, safe=':')}"
        self.hardware = hardware
        self.opener = opener()

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        req = urllib.request.Request(  # noqa: S310 - scheme checked by check_api
            self.url + path, data=json.dumps(body).encode(), headers={"content-type": "application/json"}
        )
        with self.opener.open(req, timeout=0.8) as r:
            return json.loads(r.read(MAX_REPLY).decode("utf-8"))

    def command(self, after: int | None) -> str:
        return str(self._post("/command", {"hardware": self.hardware, "after": after}).get("line", ""))

    def report(self, body: dict[str, Any]) -> None:
        self._post("/report", body)


class Node:
    """The lamp side: owns the node rules. Only the main loop touches `logic`."""

    def __init__(self, driver: Driver, clock: Callable[[], float] = time.monotonic) -> None:
        self.logic, self.driver, self.clock = Logic(), driver, clock
        self.inbox: queue.Queue[str] = queue.Queue(maxsize=8)
        self.applied = threading.Event()  # set by refresh() once received lines are applied and status is fresh
        self.status: dict[str, Any] = {"after": None, "shown": "FF", "link": "lost", "errors": 0}

    def refresh(self) -> None:
        """Apply received lines, drive the lamps, publish the status (called every 50 ms)."""
        now_ms = int(self.clock() * 1000)
        with contextlib.suppress(queue.Empty):
            while True:
                self.logic.handle(self.inbox.get_nowait(), now_ms)
        self.driver.show(self.logic.outputs(now_ms))
        ok = self.logic.link_ok(now_ms)
        shown = "FF" if self.logic.shown is None or not ok else self.logic.shown[0] + self.logic.shown[1]
        self.status = {
            "after": self.logic.last_seq,
            "shown": shown,
            "link": "ok" if ok else "lost",
            "errors": self.logic.errors,
        }
        self.applied.set()


def network_loop(api: Api, node: Node, period: float, stop: threading.Event) -> None:
    """Worker thread: poll commands and report. Any failure simply means no command arrives."""
    last_report = 0.0
    while not stop.is_set():
        st = node.status
        with contextlib.suppress(Exception):
            line = api.command(st["after"])
            if line:
                node.applied.clear()
                with contextlib.suppress(queue.Full):
                    node.inbox.put_nowait(line)
                node.applied.wait(0.3)  # so the next poll reports the sequence number actually applied
        if time.monotonic() - last_report >= 1.0:
            last_report = time.monotonic()
            with contextlib.suppress(Exception):
                api.report(
                    {
                        "hardware": api.hardware,
                        "transport": "http-pull",
                        "shown": st["shown"],
                        "link": st["link"],
                        "errors": st["errors"],
                    }
                )
        stop.wait(period)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="tazyn_tabletop.http_node", description=__doc__)
    ap.add_argument("--device", required=True, help="device id, e.g. signal:rn29-anoual (see GET /api/devices)")
    ap.add_argument("--api", default="http://127.0.0.1:8000")
    ap.add_argument("--allow-remote-api", action="store_true")
    ap.add_argument("--hardware", default="pc", choices=["esp32", "raspberry-pi", "arduino", "pc", "other"])
    ap.add_argument("--driver", default="print", choices=["print", "gpiozero"])
    ap.add_argument("--period", type=float, default=0.15, help="seconds between polls (0.1-0.5)")
    args = ap.parse_args(argv)
    if not 0.1 <= args.period <= 0.5:
        raise SystemExit("--period must be between 0.1 and 0.5 s (the node's watchdog is 1 s)")
    driver: Driver = GpioZeroDriver() if args.driver == "gpiozero" else PrintDriver()
    api = Api(args.api, args.device, args.hardware, args.allow_remote_api)
    node = Node(driver)
    stop = threading.Event()
    threading.Thread(target=network_loop, args=(api, node, args.period, stop), daemon=True).start()
    print(f"TAZYN node {args.device} ({args.hardware}, {args.driver}) polling {args.api}; Ctrl+C to stop")
    try:
        while True:
            node.refresh()
            time.sleep(REFRESH_S)
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        driver.show(((True, False, False), (True, False, False)))  # both reds while the process is still alive
    return 0


if __name__ == "__main__":
    sys.exit(main())
