# SPDX-License-Identifier: Apache-2.0
"""Evidence E11: trigger one failure case in a live QNX city run and record what the crossroads did.

    python3 edge/qnx-tests/record_fault_demo.py --case advice    --out artifacts/evidence/E11_advice
    python3 edge/qnx-tests/record_fault_demo.py --case link      --target <qnx-ip> --out artifacts/evidence/E11_link
    python3 edge/qnx-tests/record_fault_demo.py --case ambulance --junction junction:rn29-anoual --out ...

Needs a running city at 1x with the crossroads on the QNX target (E10 setup) that has been running long enough for
the controllers to be ADAPTIVE (about 3 minutes after start). Reads and drives only the loopback API; the link case
also runs ``deploy_city.sh <target> link-cut | link-restore | status`` (ssh to the lab target).

Cases and pass rules (all cases also: no displayed conflicting pair, no new monitor violation, controller rules
or display, on any crossroad):

* ``advice``: advice paused for every crossroad -> each controller's own watchdog moves it to FALLBACK; advice
  back -> each returns to ADAPTIVE.
* outside ``link``: no fail-safe cut and no link loss either.
* ``link``: the gateway ports are blocked on the target (pf) -> every crossroad is reported lost and displayed all
  red while lost; ports open again -> every crossroad reconnects and, after its re-sync, follows its controller
  again. The controllers' own STATS before and after show they kept running. Fail-safe cuts (a green or yellow
  cut short by the all-red display) are reported, not counted as violations (see display_monitor.py).
* ``ambulance``: a simulated ambulance is sent to ``--junction`` -> that controller ACCEPTS the preemption request,
  reports the ambulance's group in ``preempt`` for that request, and the request is cleared once the ambulance is
  past. Dispatch one trip at a time. Earlier completed trips are excluded, including on the first post-dispatch poll.

Writes ``<out>_samples.jsonl`` and ``<out>_summary.txt``; the last summary line is ``RESULT e11_<case>=PASS|FAIL``.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

PERMISSIVE = {"G", "Y"}


class Rec:
    def __init__(self, api: str, out: Path) -> None:
        self.api = api
        self.f = Path(f"{out}_samples.jsonl").open("w", encoding="utf-8", newline="\n")  # noqa: SIM115
        self.lines: list[str] = []
        self.ok = True
        self.conflicts = 0
        self.missed = 0
        self.base: dict[str, dict[str, int]] = {}
        self.last: dict[str, Any] = {}

    # --------------------------------------------------------------- api
    def get(self) -> dict[str, Any] | None:
        try:
            with urllib.request.urlopen(self.api + "/api/city/state?lite=true", timeout=5) as r:  # noqa: S310
                return json.load(r)
        except (OSError, ValueError) as exc:
            self.missed += 1
            self.f.write(json.dumps({"utc": now(), "error": str(exc)}) + "\n")
            return None

    def post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        req = urllib.request.Request(  # noqa: S310 - loopback API only (checked in main)
            self.api + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=10) as r:  # noqa: S310
            out = json.load(r)
        self.note(f"POST {path} {json.dumps(body)} -> {json.dumps(out)}")
        return out

    # --------------------------------------------------------------- sampling
    def sample(self, phase: str) -> dict[str, dict[str, Any]]:
        snap = self.get()
        if snap is None:
            return {}
        frame = snap.get("frame") or {}
        sigs: dict[str, dict[str, Any]] = {}
        for s in frame.get("signals") or []:
            c = s.get("controller") or {}
            m = c.get("monitor") or {}
            sigs[s["id"]] = {
                "platform": c.get("platform"),
                "state": c.get("state"),
                "mode": c.get("mode"),
                "ns": c.get("ns"),
                "ew": c.get("ew"),
                "lost": c.get("lost"),
                "preempt": c.get("preempt"),
                "advice": c.get("advice"),
                "fallbacks": c.get("fallbacks"),
                "link": c.get("link"),
                "last_emergency": c.get("last_emergency"),
                "controller_violations": m.get("controller_violations", 0),
                "display_violations": m.get("display_violations", 0),
                "failsafe_cuts": m.get("failsafe_cuts", 0),
                "last_violation": m.get("last_violation"),
            }
            if c.get("ns") in PERMISSIVE and c.get("ew") in PERMISSIVE:
                self.conflicts += 1
        row = {
            "utc": now(),
            "phase": phase,
            "status": snap.get("status"),
            "error": snap.get("error"),
            "run_id": snap.get("run_id"),
            "speed": snap.get("speed"),
            "realtime": (snap.get("run") or {}).get("realtime"),
            "clock": frame.get("clock"),
            "stats": {k: (frame.get("stats") or {}).get(k) for k in ("realtime_stalls", "realtime_max_lag_s")},
            "ambulances": frame.get("ambulances") or [],
            "signals": sigs,
        }
        self.f.write(json.dumps(row) + "\n")
        self.last = row
        if phase != "pre" and (row["status"] != "running" or set(sigs) != set(self.base)):
            self.check(False, f"invalid sample at {phase}, status={row['status']} error={row['error']}")
        return sigs

    def watch(self, phase: str, seconds: float, until=None) -> float | None:  # type: ignore[no-untyped-def]
        """Sample every 0.5 s for up to ``seconds``; return the elapsed time when ``until(sigs)`` first holds."""
        t0 = time.monotonic()
        while time.monotonic() - t0 < seconds:
            tick = time.monotonic()
            sigs = self.sample(phase)
            if self.last.get("status") == "error":
                return None
            if until is not None and sigs and until(sigs):
                return round(time.monotonic() - t0, 1)
            time.sleep(max(0.0, 0.5 - (time.monotonic() - tick)))
        return None

    def note(self, line: str) -> None:
        print(line, flush=True)
        self.lines.append(line)

    def check(self, cond: bool, line: str) -> None:
        self.ok = self.ok and bool(cond)
        self.note(f"{line} => {'PASS' if cond else 'FAIL'}")

    def counters(self, sigs: dict[str, dict[str, Any]]) -> dict[str, dict[str, int]]:
        keys = ("controller_violations", "display_violations", "failsafe_cuts", "fallbacks")
        out = {j: {k: int(s.get(k) or 0) for k in keys} for j, s in sigs.items()}
        for j, s in sigs.items():
            out[j]["losses"] = int((s.get("link") or {}).get("losses") or 0)
        return out


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def deploy(rec: Rec, target: str, *cmd: str) -> bool:
    argv = ["/bin/sh", "edge/qnx-tests/deploy_city.sh", target, *cmd]  # deploy_city.sh validates the IPv4 target
    out = subprocess.run(argv, capture_output=True, text=True, check=False)  # noqa: S603 - fixed script, argv list
    rec.note(f"target {cmd[0]}:\n{(out.stdout + out.stderr).strip()}")
    rec.check(out.returncode == 0, f"target {cmd[0]} exited {out.returncode}")
    return out.returncode == 0


def new_trip(row: dict[str, Any], prior: set[str], junction: str) -> dict[str, Any] | None:
    """The dispatch API queues a command. Its first poll may still contain only the previous trip."""
    trips = [a for a in row["ambulances"] if a.get("id") and a["id"] not in prior]
    if not trips:
        return None
    if len(trips) != 1 or trips[0].get("target") != junction:
        raise ValueError("ambiguous or unexpected dispatch")
    return trips[0]


def reported_priority(signal: dict[str, Any], request: dict[str, Any]) -> bool:
    event = signal.get("last_emergency") or {}
    return (
        bool(request.get("id"))
        and event.get("id") == request["id"]
        and event.get("cmd") == "EMERG"
        and event.get("verdict") == "ACCEPTED"
        and event.get("group") == signal.get("preempt") == request.get("group")
        and request.get("group") in {"NS", "EW"}
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", required=True, choices=("advice", "link", "ambulance"))
    ap.add_argument("--out", required=True)
    ap.add_argument("--api", default="http://127.0.0.1:8000")
    ap.add_argument("--target", help="QNX target IPv4 (link case)")
    ap.add_argument("--junction", default="junction:rn29-anoual", help="ambulance case")
    ap.add_argument("--approach", choices=("N", "S", "E", "W"))
    ap.add_argument("--cut-s", type=int, default=30, help="link case: how long the ports stay blocked")
    ap.add_argument("--allow-host", action="store_true", help="dry run against host controllers (NOT evidence)")
    args = ap.parse_args()
    url = urllib.parse.urlsplit(args.api)
    loopback = url.hostname in ("127.0.0.1", "localhost") and not url.username and url.path in ("", "/")
    if url.scheme != "http" or not loopback:
        ap.error("--api must be the loopback API")
    if args.case == "link" and not args.target:
        ap.error("--case link needs --target")

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    r = Rec(args.api, out)
    r.note(f"E11 {args.case} - started {now()}")
    sigs = r.sample("pre")
    run_ok = r.last.get("status") == "running" and r.last.get("speed") == 1.0 and bool(r.last.get("realtime"))
    platforms = {s["platform"] for s in sigs.values()}
    r.check(run_ok or args.allow_host, f"precondition: running, 1x, realtime ({r.last.get('status')})")
    r.check(len(sigs) == 5 and (platforms == {"qnx"} or args.allow_host), f"precondition: 5 crossroads {platforms}")
    r.check(all(not s["lost"] for s in sigs.values()), "precondition: no crossroad lost")
    if not r.ok:
        return finish(r, args.case, out)
    base = r.base = r.counters(sigs)

    if args.case == "advice":
        r.check(all(s["mode"] == "ADAPTIVE" for s in sigs.values()), "precondition: every crossroad ADAPTIVE")
        if not r.ok:
            return finish(r, args.case, out)
        r.watch("baseline", 5)
        r.post("/api/city/advice", {"enabled": False})
        t = r.watch("advice_paused", 60, lambda s: all(x["mode"] == "FALLBACK" for x in s.values()))
        r.check(t is not None, f"every controller in FALLBACK after advice paused (after {t} s)")
        r.watch("paused_hold", 10)
        r.post("/api/city/advice", {"enabled": True})
        t = r.watch("advice_back", 60, lambda s: all(x["mode"] == "ADAPTIVE" for x in s.values()))
        r.check(t is not None, f"every controller ADAPTIVE again after advice resumed (after {t} s)")

    elif args.case == "link":
        if not deploy(r, args.target, "status"):
            return finish(r, args.case, out)
        r.watch("baseline", 5)
        if not deploy(r, args.target, "link-cut", str(args.cut_s + 60)):
            return finish(r, args.case, out)
        t = r.watch("cut", 15, lambda s: all(x["lost"] for x in s.values()))
        r.check(t is not None, f"every crossroad reported lost after the cut (after {t} s)")
        lost_red = [True]

        def all_red_while_lost(s: dict[str, dict[str, Any]]) -> bool:
            lost_red[0] = lost_red[0] and all((x["ns"], x["ew"]) == ("R", "R") for x in s.values() if x["lost"])
            return False

        r.watch("cut_hold", max(args.cut_s - (t or 0), 5), all_red_while_lost)
        r.check(lost_red[0], "every lost crossroad displayed all red for the whole cut")
        if not deploy(r, args.target, "link-restore"):
            return finish(r, args.case, out)
        t = r.watch(
            "restored",
            90,
            lambda s: all(
                not x["lost"] and x["link"]["reconnects"] >= 1 and not x["link"]["resyncing"] for x in s.values()
            ),
        )
        r.check(t is not None, f"every crossroad reconnected and re-synchronised (after {t} s)")
        t = r.watch("after", 60, lambda s: all(x["mode"] == "ADAPTIVE" for x in s.values()))
        r.check(t is not None, f"every controller ADAPTIVE again (after {t} s)")
        deploy(r, args.target, "status")

    else:
        run_id = r.last["run_id"]
        prior = {a["id"] for a in r.last["ambulances"]}
        if any(a["status"] in ("driving", "dispatched") for a in r.last["ambulances"]):
            r.check(False, "another simulated ambulance is active")
            return finish(r, args.case, out)
        body: dict[str, Any] = {"junction": args.junction}
        if args.approach:
            body["approach"] = args.approach
        r.post("/api/city/ambulance", body)

        amb: dict[str, Any] = {}

        def done(_s: dict[str, dict[str, Any]]) -> bool:
            nonlocal amb
            if r.last["run_id"] != run_id:
                r.check(False, "city run changed during the ambulance drill")
                return True
            try:
                trip = new_trip(r.last, prior, args.junction)
            except ValueError as exc:
                r.check(False, str(exc))
                return True
            if trip is None:
                return False
            if amb and amb["id"] != trip["id"]:
                r.check(False, "ambulance identity changed during the drill")
                return True
            amb = trip
            return str(amb.get("status", "")).startswith(("arrived", "failed", "unconfirmed"))

        t = r.watch("ambulance", 240, done)
        r.note(f"ambulance: {json.dumps(amb)}")
        r.check(amb.get("status") == "arrived", f"ambulance arrived (after {t} s)")
        at = [q for q in amb.get("requests", []) if q["junction"] == args.junction]
        r.check(bool(at) and at[0]["verdict"] == "ACCEPTED", "the crossroad's controller ACCEPTED the request")
        r.check(bool(at) and at[0]["state"] == "cleared", "the request was cleared once the ambulance was past")
        seen = False
        r.f.flush()
        with Path(f"{out}_samples.jsonl").open(encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                s = (row.get("signals") or {}).get(args.junction)
                if s and at and row.get("phase") == "ambulance" and row.get("run_id") == run_id:
                    seen |= reported_priority(s, at[0])
        r.check(seen, f"controller reported preempt={at[0]['group'] if at else '?'} for this request")

    sigs = r.sample("end")
    end = r.counters(sigs)
    for j in sorted(base):
        d = {k: end.get(j, {}).get(k, 0) - base[j][k] for k in base[j]}
        # Fail-safe cuts and link losses are expected only when the link is cut on purpose; in the other cases
        # they would mean something went wrong (safety review E11, finding 2).
        unexpected = args.case != "link" and (d["failsafe_cuts"] or d["losses"])
        r.check(
            d["controller_violations"] == 0 and d["display_violations"] == 0 and not unexpected,
            f"{j}: new controller-rule violations={d['controller_violations']} display violations="
            f"{d['display_violations']} (fail-safe cuts={d['failsafe_cuts']}, link losses +{d['losses']}, "
            f"fallbacks +{d['fallbacks']})",
        )
    r.check(r.conflicts == 0, f"displayed conflicting pairs={r.conflicts}")
    r.check(r.missed == 0, f"missed API polls={r.missed}")
    r.note(f"city stats: {json.dumps(r.last.get('stats'))}")
    return finish(r, args.case, out)


def finish(r: Rec, case: str, out: Path) -> int:
    r.f.close()
    r.note(f"RESULT e11_{case}={'PASS' if r.ok else 'FAIL'}")
    Path(f"{out}_summary.txt").write_text("\n".join(r.lines) + "\n", encoding="utf-8", newline="\n")
    return 0 if r.ok else 1


if __name__ == "__main__":
    sys.exit(main())
