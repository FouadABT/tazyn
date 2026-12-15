# SPDX-License-Identifier: Apache-2.0
"""Publish optional, read-only wake-up measurements for the Taza map from a private lab guest.

The active simulation owns the gateway sockets and event stream. Run the deployment's STATS-only
status command over authenticated SSH instead. A failed poll never refreshes the old timestamp.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

GUEST_DIR = "/tmp/tazyn"  # noqa: S108 - existing remote deployment path, never a local temporary directory

# Service names in city_on_target.sh map to the full IDs in simulations/cities/taza/city.toml.
JUNCTIONS = {
    "mohammed_v_bir_anzaren",
    "ibn_khaldoun_11_janvier",
    "sidi_mohamed_el_wahda",
    "rn29_anoual",
    "sidi_mohamed_north",
}


def status_command(host: str, directory: str, user: str) -> list[str]:
    ip = ipaddress.IPv4Address(host)
    if not any(ip in ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("Use the isolated lab guest's private IPv4 address")
    if not re.fullmatch(re.escape(GUEST_DIR) + r"(?:-[A-Za-z0-9_-]{1,64})?", directory) or not re.fullmatch(
        r"[a-z_][a-z0-9_-]*", user
    ):
        raise ValueError("Invalid QNX lab directory or user")
    return [
        "ssh",
        "-n",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ConnectTimeout=3",
        f"{user}@{ip}",
        "sh",
        f"{directory}/city_on_target.sh",
        directory,
        "status",
    ]


def measurements(text: str) -> dict[str, str]:
    if not text.rstrip().endswith("\nRESULT city_status=PASS"):
        raise ValueError("No successful city status result")
    slug = ""
    result: dict[str, str] = {}
    for line in text.splitlines():
        if line.startswith("== "):
            slug = line.removeprefix("== tazyn_")
        elif line.startswith("STATS v=1 "):
            key = "junction:" + slug.replace("_", "-")
            if slug not in JUNCTIONS or key in result or len(line) > 1024:
                raise ValueError("Ambiguous STATS response")
            result[key] = line
            slug = ""
    if len(result) != len(JUNCTIONS):
        raise ValueError("Incomplete city status")
    return result


def observe(command: list[str], destination: Path) -> None:
    when = datetime.now(UTC).isoformat()
    raw = subprocess.run(command, timeout=8, text=True, stdout=subprocess.PIPE, check=True)  # noqa: S603
    payload = {"observed_at": when, "controllers": measurements(raw.stdout)}
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".observer-") as temp:
        staged = Path(temp) / "sample.json"
        staged.write_text(json.dumps(payload) + "\n", encoding="utf-8")
        staged.replace(destination)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", help="Private IPv4 address of the dedicated QNX guest")
    parser.add_argument("--guest-dir", default=GUEST_DIR)
    parser.add_argument("--user", default=os.getenv("TAZYN_QNX_USER", "qnxuser"))
    parser.add_argument("--out", type=Path, required=True, help="Directory for qnx-timing.json")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    try:
        command = status_command(args.target, args.guest_dir, args.user)
    except ValueError as exc:
        parser.error(str(exc))
    args.out.mkdir(parents=True, exist_ok=True)
    path = args.out.resolve() / "qnx-timing.json"
    print(f"TAZYN_QNX_TIMING_FILE={path}", flush=True)
    while True:
        try:
            observe(command, path)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            print(f"{datetime.now(UTC).isoformat()} observation failed: {exc}", file=sys.stderr, flush=True)
            if args.once:
                return 1
        else:
            if args.once:
                return 0
        time.sleep(5)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
