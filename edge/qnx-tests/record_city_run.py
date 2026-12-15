# SPDX-License-Identifier: Apache-2.0
"""Record a live city run for evidence E10: sample ``/api/city/state`` once a second and summarise.

    python edge/qnx-tests/record_city_run.py --minutes 11 --out artifacts/evidence/E10

Writes ``<out>_samples.jsonl`` (one line per second: clock, and for every smart crossroad the controller's
platform, state, mode, aspects, the displayed SUMO state and the monitor counters) and ``<out>_summary.txt``.
Exit code 0 only if every sample was a running 1x realtime run with all ``--expect`` crossroads present, each
reporting platform ``qnx``, no controller lost, monitor counters that never went down (no restart inside the
recording) and zero violations from both monitors (controller rules, display). It only reads the loopback API.

The platform is what each gateway reports about itself (unauthenticated, threat T-19); the proof that the
controllers run on QNX is the on-target log of ``deploy_city.sh`` taken before and after the recording.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path


def fetch(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=5) as r:  # noqa: S310 - fixed loopback URL
        return json.load(r)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--minutes", type=float, default=11.0)
    ap.add_argument("--out", default="artifacts/evidence/E10")
    ap.add_argument("--api", default="http://127.0.0.1:8000")
    ap.add_argument("--expect", type=int, default=5, help="smart crossroads that must be present in every sample")
    args = ap.parse_args()
    url = urllib.parse.urlsplit(args.api)
    if (
        url.scheme != "http"
        or url.hostname not in ("127.0.0.1", "localhost")
        or url.username
        or url.path not in ("", "/")
    ):
        ap.error("--api must be the loopback API")

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    started = datetime.now(UTC)
    end = time.monotonic() + args.minutes * 60
    per: dict[str, dict] = {}
    samples = missed = bad_samples = 0
    run: dict = {}
    stats: dict = {}
    with Path(f"{out}_samples.jsonl").open("w", encoding="utf-8", newline="\n") as f:
        while time.monotonic() < end:
            tick = time.monotonic()
            try:
                snap = fetch(args.api + "/api/city/state?lite=true")
            except (OSError, ValueError) as exc:
                missed += 1
                f.write(json.dumps({"utc": datetime.now(UTC).isoformat(), "error": str(exc)}) + "\n")
                time.sleep(1.0)
                continue
            frame = snap.get("frame") or {}
            run, stats = snap.get("run") or {}, frame.get("stats") or {}
            row = {
                "utc": datetime.now(UTC).isoformat(timespec="milliseconds"),
                "status": snap.get("status"),
                "speed": snap.get("speed"),
                "clock": frame.get("clock"),
                "signals": {},
            }
            sigs = frame.get("signals") or []
            live = snap.get("status") == "running" and snap.get("speed") == 1.0 and bool(run.get("realtime"))
            if not live or len([x for x in sigs if x.get("controller")]) != args.expect:
                bad_samples += 1
            for s in frame.get("signals") or []:
                c = s.get("controller") or {}
                m = c.get("monitor") or {}
                row["signals"][s["id"]] = {
                    "platform": c.get("platform"),
                    "state": c.get("state"),
                    "mode": c.get("mode"),
                    "ns": c.get("ns"),
                    "ew": c.get("ew"),
                    "lost": c.get("lost"),
                    "sumo": s.get("state"),
                    "checks": m.get("checks"),
                    "violations": m.get("violations"),
                    "display_violations": m.get("display_violations"),
                }
                p = per.setdefault(
                    s["id"],
                    {
                        "platforms": set(),
                        "states": {},
                        "modes": set(),
                        "lost": 0,
                        "last": None,
                        "rec": {},
                        "max": {},
                        "resets": 0,
                    },
                )
                p["platforms"].add(str(c.get("platform")))
                p["states"][c.get("state")] = p["states"].get(c.get("state"), 0) + 1
                p["modes"].add(str(c.get("mode")))
                p["lost"] += 1 if c.get("lost") else 0
                for k in ("checks", "violations", "display_violations"):
                    v = m.get(k) or 0
                    if v < p["max"].get(k, 0):
                        p["resets"] += 1
                    p["max"][k] = max(v, p["max"].get(k, 0))
                p["last"] = m
                p["rec"] = c.get("recommendations") or {}
            f.write(json.dumps(row) + "\n")
            samples += 1
            time.sleep(max(0.0, 1.0 - (time.monotonic() - tick)))

    ok = samples > 0 and missed == 0 and bad_samples == 0 and len(per) == args.expect
    lines = [
        "E10 - Taza smart crossroads decided by TAZYN controllers reached through the QNX target's gateways",
        "platform is gateway-reported (unauthenticated); see the on-target logs for proof of QNX execution",
        f"recorded_utc={started.isoformat(timespec='seconds')} .. {datetime.now(UTC).isoformat(timespec='seconds')}",
        f"samples={samples} missed_polls={missed} bad_samples={bad_samples} run={json.dumps(run)}",
        f"city_stats={json.dumps(stats)}",
    ]
    for jid, p in sorted(per.items()):
        last = p["last"] or {}
        good = (
            p["platforms"] == {"qnx"}
            and p["lost"] == 0
            and p["resets"] == 0
            and p["max"].get("violations") == 0
            and p["max"].get("display_violations") == 0
            and p["max"].get("checks", 0) > 0
        )
        ok = ok and good
        lines.append(
            f"{jid}: platform={sorted(p['platforms'])} lost_samples={p['lost']} counter_resets={p['resets']} "
            f"modes={sorted(p['modes'])} "
            f"monitor_checks={last.get('checks')} violations={last.get('violations')} "
            f"display_checks={last.get('display_checks')} display_violations={last.get('display_violations')} "
            f"recommendations={json.dumps(p['rec'])} states_seen={json.dumps(p['states'])} "
            f"=> {'PASS' if good else 'FAIL'}"
        )
    lines.append(f"RESULT e10={'PASS' if ok else 'FAIL'}")
    Path(f"{out}_summary.txt").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print("\n".join(lines))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
