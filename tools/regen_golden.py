"""Regenerate the wire-protocol v1 golden session from golden_inputs.txt.

Run ONLY for an intentional protocol or controller-behaviour change, then review
`git diff packages/event-schemas/wire/v1/golden_session.txt` line by line.

    python tools/regen_golden.py [path/to/tazyn-controller-host]
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WIRE = ROOT / "packages" / "event-schemas" / "wire" / "v1"
HEADER = """# TAZYN controller wire protocol v1 — golden session (cross-language contract).
# Lines '> ' are inputs, '< ' are the exact expected outputs, in order.
# Controller: default TimingConfig with allow_fault_injection=true, simulation clock.
# Verified by: edge/qnx-controller/tests/test_wire.cpp and edge/protocol-adapters/tests/test_golden.py
# Regenerate ONLY for an intentional protocol/behaviour change (tools/regen_golden.py); review the diff.
"""


def main() -> int:
    exe_name = "tazyn-controller-host.exe" if sys.platform == "win32" else "tazyn-controller-host"
    exe = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "build" / "host" / exe_name
    if not exe.is_file():
        print(f"controller binary not found: {exe} (run: python tools/tazyn.py build)", file=sys.stderr)
        return 2
    inputs = [ln for ln in (WIRE / "golden_inputs.txt").read_text(encoding="utf-8").splitlines() if ln.strip()]
    proc = subprocess.Popen(
        [str(exe), "--sim", "--allow-fault-injection"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
    )
    assert proc.stdin and proc.stdout
    proc.stdout.readline()  # HELLO (not part of the processor contract)
    out = [HEADER.rstrip("\n")]
    for line in inputs:
        out.append("> " + line)
        proc.stdin.write(line + "\n")
        proc.stdin.flush()
        while True:
            r = proc.stdout.readline().rstrip("\n")
            out.append("< " + r)
            if not r.startswith("EVT "):
                break
    proc.wait(timeout=5)
    (WIRE / "golden_session.txt").write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {WIRE / 'golden_session.txt'} ({len(inputs)} inputs)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
