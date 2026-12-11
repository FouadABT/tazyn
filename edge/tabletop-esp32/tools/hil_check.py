"""Hardware-in-the-loop check of the ESP32 table-top node (real board, real firmware).

    uv run python edge/tabletop-esp32/tools/hil_check.py --port COM4 [--out artifacts/tabletop]

Checks, from the node's own status lines and its REPL:
1. boot state is "link lost" (flashing red);
2. valid commands are shown;
3. a conflicting pair (G G) is refused and the node drops to flashing red;
4. a replayed sequence number is refused;
5. the link watchdog reports "lost" within 1.5 s after commands stop (status lines every 0.5 s);
6. when the program is stopped (Ctrl-C), the lamps are left in the safe state (both reds on, greens off).
Writes a timestamped log. Exit 0 = all checks passed, 1 = a check failed. Uses no city/API.
"""

from __future__ import annotations

import argparse
import platform
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import serial


class Node:
    def __init__(self, port: str) -> None:
        s = serial.Serial()
        s.port, s.baudrate, s.timeout = port, 115200, 0
        s.dtr, s.rts = False, False
        s.open()
        self.s = s
        self.log: list[str] = []
        self.buf = b""

    def note(self, text: str) -> None:
        line = f"{time.monotonic():10.3f}  {text}"
        self.log.append(line)
        print(line, flush=True)

    def lines(self, wait: float = 0.0) -> list[str]:
        end = time.monotonic() + wait
        out: list[str] = []
        while True:
            self.buf += self.s.read(self.s.in_waiting or 1)
            *done, self.buf = self.buf.split(b"\n")
            for raw in done:
                text = raw.decode("ascii", "replace").strip()
                if text:
                    self.note(f"<- {text}")
                    out.append(text)
            if time.monotonic() >= end:
                return out
            time.sleep(0.02)

    def send(self, text: str) -> None:
        self.note(f"-> {text}")
        self.s.write((text + "\n").encode("ascii"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", required=True)
    ap.add_argument("--out", type=Path, default=Path("artifacts/tabletop"))
    args = ap.parse_args()
    n = Node(args.port)
    results: list[tuple[str, bool]] = []
    seq = int(time.time() * 1000)

    def check(name: str, ok: bool) -> None:
        results.append((name, ok))
        n.note(f"CHECK {'PASS' if ok else 'FAIL'}: {name}")

    n.note(f"host: {platform.platform()} / Python {platform.python_version()} / port {args.port}")
    boot = n.lines(1.5)
    check("boot state is link lost (flashing red)", any("link=lost" in x for x in boot))

    for ns, ew in [("G", "R")] * 4 + [("Y", "R")] * 4:
        seq += 1
        n.send(f"A {seq} {ns} {ew}")
        n.lines(0.25)
    check("valid command shown", any("link=ok shown=YR" in x for x in n.lines(0.6)))

    seq += 1
    n.send(f"A {seq} G G")
    out = n.lines(0.7)
    check("conflicting G G refused", any(x.startswith("E conflicting") for x in out))
    check("after refusal: link lost (flashing red)", any("link=lost" in x for x in out))

    seq += 1
    n.send(f"A {seq} R R")
    n.send(f"A {seq} G R")
    out = n.lines(0.6)
    check("replayed seq refused", any(x.startswith("E stale") for x in out))

    for _ in range(4):
        seq += 1
        n.send(f"A {seq} R G")
        n.lines(0.25)
    stop = time.monotonic()
    n.note("commands stopped")
    lost_at = None
    while time.monotonic() - stop < 3.0 and lost_at is None:
        for x in n.lines(0.05):
            if "link=lost" in x:
                lost_at = time.monotonic() - stop
    n.note(f"watchdog: link lost reported {lost_at if lost_at is None else round(lost_at, 2)} s after last command")
    check("watchdog reports lost within 1.5 s", lost_at is not None and lost_at <= 1.5)

    for _ in range(4):  # put a green on, then stop the program with Ctrl-C
        seq += 1
        n.send(f"A {seq} R G")
        n.lines(0.2)
    n.note("-> Ctrl-C (stop the program)")
    n.s.write(b"\x03")
    n.lines(1.0)
    n.s.write(b"from machine import Pin\r\n")
    n.s.write(b"print('PINS', [Pin(g).value() for g in (25, 26, 27, 16, 17, 18)])\r\n")
    pins = next((x for x in n.lines(1.5) if x.startswith("PINS")), "")
    check("stopped program leaves both reds on, others off", pins == "PINS [1, 0, 0, 1, 0, 0]")
    n.note("-> Ctrl-D (soft reset: firmware restarts)")
    n.s.write(b"\x04")
    n.lines(1.5)
    n.s.close()

    ok = all(r for _, r in results)
    args.out.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    path = args.out / f"hil-{stamp}.log"
    summary = [f"RESULT {'PASS' if ok else 'FAIL'} ({sum(r for _, r in results)}/{len(results)} checks)"]
    path.write_text("\n".join(n.log + summary) + "\n", encoding="utf-8")
    print(summary[0], "->", path)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
