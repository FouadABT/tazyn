"""Authoritative, read-only source selection shared by cloud and offline analysis."""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS

from .city_compare import TARGET
from .forecast import backtest, count, estimate
from .replay import replay_data

Evidence = list[dict[str, str]]


def _row(specialist: str, source: str, detail: str) -> dict[str, str]:
    return {"specialist": specialist, "source": source, "detail": detail}


@lru_cache(maxsize=1)
def _names() -> dict[str, str]:
    return {j.id: j.name for j in load_city("taza").smart_junction}


def _parking(frame: dict[str, Any]) -> list[tuple[str, int | None, int | None]]:
    result = []
    for lot in (frame.get("parking") or {}).get("areas") or []:
        lot = lot or {}
        capacity, occupied, heading = lot.get("capacity"), lot.get("occupied"), lot.get("heading")
        known = all(count(n) for n in (capacity, occupied, heading)) and capacity > 0 and occupied <= capacity
        result.append(
            (
                lot.get("id") or "Unidentified lot",
                max(0, capacity - occupied - heading) if known else None,
                capacity if known else None,
            )
        )
    return result


def monitor(snap: dict[str, Any]) -> dict[str, Any]:
    frame = snap.get("frame") or {}
    findings: list[str] = []
    out: dict[str, Any] = {"findings": findings, "clock": frame.get("clock"), "forecast": None, "backtest": None}
    if not frame:
        return out
    for amb in frame.get("ambulances", []):
        if amb["status"] in ("driving", "dispatched"):
            target = _names().get(amb["target"], amb["target"])
            findings.append(f"Ambulance assigned to {target}. {amb.get('routing') or 'Route status unknown'}.")
    for closure in frame.get("closures", []):
        if closure["status"] != "open":
            findings.append(f"{closure['street']} — {closure['status']}.")
    signals = frame.get("signals", [])
    for signal in signals:
        c = signal.get("controller") or {}
        if c.get("lost") or c.get("mode") in ("FALLBACK", "FAULT"):
            findings.append(
                f"{_names().get(signal['id'], signal['id'])} — "
                + ("connection lost." if c.get("lost") else f"controller in {c['mode']}.")
            )
        elif c.get("monitor", {}).get("violations"):
            findings.append(f"Check the signal monitor at {_names().get(signal['id'], signal['id'])}.")
    queues = [s for s in signals if count(s.get("queue"))]
    if queues:
        top = max(queues, key=lambda s: s["queue"])
        jid = top["id"]
        if top["queue"]:
            noun = "vehicle" if top["queue"] == 1 else "vehicles"
            findings.append(f"{top['queue']} {noun} waiting at {_names().get(jid, jid)}.")
        t = frame["t_s"]
        history = [p for p in frame.get("queue_samples") or [] if p.get("t_s") is not None and p["t_s"] <= t]
        out["backtest"] = {"junction": jid, **backtest(history, jid)}
        if snap["status"] == "running":
            out["forecast"] = estimate(history, top, t)
            scores = out["backtest"]["scores"]["all"]
            if (
                out["forecast"]
                and scores["samples"]
                and (scores["trend"]["mae_vehicles"] > scores["unchanged"]["mae_vehicles"])
            ):
                out["forecast"] = None
                out["forecast_reason"] = "Recent trends were less accurate than assuming no change. Forecast withheld."
                findings.append(out["forecast_reason"])
            elif out["forecast"]:
                out["forecast"]["junction"] = _names().get(jid, jid)
    parking = _parking(frame)
    full = sum(1 for _, free, _ in parking if free == 0)
    if full:
        phrase = "parking area has" if full == 1 else "parking areas have"
        findings.append(f"{full} modeled {phrase} no remaining spaces after incoming trips.")
    if "parking" in frame and (not parking or any(free is None for _, free, _ in parking)):
        findings.append("Some parking counts are unavailable. Confirm capacity, occupancy and incoming trips.")
    return out


def replay_evidence() -> Evidence:
    capture = replay_data()
    samples = capture["samples"]
    first, last = samples[0], samples[-1]
    signal = [sample["signals"][TARGET] for sample in samples]
    junctions = first["signals"].keys()
    if not all(s["platform"] == "qnx" for s in first["signals"].values()):
        raise ValueError("Recording does not identify the expected controller platform.")
    accepted = next(
        i
        for i, s in enumerate(signal)
        if s["preempt"] == "EW" and (s.get("last_emergency") or {}).get("verdict") == "ACCEPTED"
    )
    cleared = next(
        i
        for i, s in enumerate(signal)
        if i > accepted
        and s["preempt"] == "none"
        and (s.get("last_emergency") or {}).get("cmd") == "EMERG_CLEAR"
        and s["last_emergency"]["verdict"] == "ACCEPTED"
    )
    delta = {
        key: sum(last["signals"][j][key] - first["signals"][j][key] for j in junctions)
        for key in ("controller_violations", "display_violations", "failsafe_cuts")
    }
    amb = last["ambulances"][0]
    before = signal[accepted - 1]["state"]
    return [
        _row(
            "Emergency response",
            "E11c · replay:e11c",
            f"Recorded virtualized QNX run {first['clock']} to {last['clock']} across {len(junctions)} junctions. "
            f"One simulated ambulance at RN29 / Rue Anoual from {amb['approach']}. Reported status {amb['status']}.",
        ),
        _row(
            "Controller review",
            f"E11c · {samples[accepted]['clock']} to {samples[cleared]['clock']}",
            f"Previous state {before}. "
            + ("The east-west light was already green. " if before == "EW_GREEN" else "")
            + f"Controller ACCEPTED east-west priority at {samples[accepted]['clock']}, "
            f"held east-west green and accepted the clear at {samples[cleared]['clock']}. "
            f"Final signal state {signal[-1]['state']}.",
        ),
        _row("Monitoring", capture["source"], f"Changes across the recorded interval: {json.dumps(delta)}."),
        _row(
            "Planning",
            "E11c coverage",
            "No queue counts, parking occupancy, closure, second ambulance or matched baseline were recorded here. "
            "Time saved and side-street impacts are unknown. Compare the same trip with and without priority.",
        ),
    ]


def _parking_names() -> dict[str, str]:
    try:
        rows = json.loads((ARTIFACTS / "city" / "taza" / "parking.json").read_bytes())
        return {row["id"]: row["name"] for row in rows}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def city_evidence(snap: dict[str, Any], event_id: str | None) -> Evidence:
    if event_id == "replay:e11c":
        return replay_evidence()
    frame = snap.get("frame")
    if not frame:
        return [_row("Traffic", "City session", "No simulated city frame is available. Current traffic is unknown.")]
    source = f"{snap.get('run_id') or 'Taza'} · {frame['clock']} · {snap['status']}"
    events = frame.get("events", [])
    matches = [event for event in events if event["id"] == event_id]
    units = frame.get("ambulances", [])
    if event_id and not matches and not any(a["id"] == event_id for a in units):
        raise ValueError("The pinned event is unavailable in this run. Refresh the timeline and select it again.")
    stat = frame["stats"]
    out = [
        _row(
            "Traffic",
            source,
            f"Simulated vehicles on roads {stat['on_network']}, stopped {stat['stopped']}, "
            f"mean {stat['mean_speed_kmh']} km/h, arrived {stat['arrived']}, teleports {stat['teleports']}.",
        )
    ]
    for s in frame["signals"]:
        c = s.get("controller") or {}
        arms = ", ".join(
            f"{key} queue {(r or {}).get('queue')}, arrivals {(r or {}).get('rate_vph')} veh/h"
            for key, r in (s.get("approaches") or {}).items()
        )
        out.append(
            _row(
                "Junctions",
                _names().get(s["id"], s["id"]),
                f"Queue {s['queue']} ({arms or 'directions unavailable'}). {c.get('platform', 'SUMO')} "
                f"{c.get('state', '')} {c.get('mode', '')}, priority {c.get('preempt', 'unknown')}, "
                f"monitor violations {c.get('monitor', {}).get('violations', 'unknown')}.",
            )
        )
    for h in frame["hotspots"][:5]:
        out.append(
            _row("Street traffic", source, f"{h['street']} — {h['stopped']} stopped of {h['vehicles']} vehicles.")
        )
    for event in matches or events[-3:]:
        out.append(_row("Event log", event["id"], f"At simulated second {event['t_s']}: {event['detail'][:220]}"))
    for unit in units:
        if (
            unit["status"] in ("driving", "dispatched")
            or unit["id"] == event_id
            or any(event.get("ambulance_id") == unit["id"] for event in matches)
        ):
            requests = [
                f"{r['junction']} {r['group']} {r['state']} {r['verdict']} clear {r.get('clear_verdict', 'unknown')}"
                for r in unit.get("requests", [])[-3:]
            ]
            out.append(
                _row(
                    "Emergency response",
                    unit["id"],
                    f"{unit['status']}, target {unit['target']} from {unit['approach']}. "
                    f"{unit.get('routing') or 'Route status unknown'}. " + " ".join(requests),
                )
            )
            for detour in unit.get("proposals", [])[:3]:
                out.append(
                    _row(
                        "Routing",
                        unit["id"],
                        f"Option {detour['id']} {detour['status']}. {detour['distance_m']} m. "
                        f"Free-flow estimate {detour['free_flow_s']}s excludes queues. "
                        f"Shared junctions {len(detour.get('shared_junctions', []))}. "
                        "Every change requires operator approval and route revalidation.",
                    )
                )
    summary = monitor(snap)
    for finding in summary["findings"][:6]:
        out.append(_row("Monitoring", source, finding))
    if summary.get("backtest"):
        out.append(
            _row(
                "Detector coverage",
                source,
                "No measured departures. Queue changes alone cannot separate arrivals from departures.",
            )
        )
    if summary["forecast"]:
        out.append(
            _row(
                "Forecast",
                "Recent queue trend",
                f"Linear extrapolation if trend continues, no guarantee: {json.dumps(summary['forecast'])}",
            )
        )
    if summary.get("backtest"):
        scores = summary["backtest"]["scores"]["all"]
        if scores["samples"]:
            out.append(
                _row(
                    "Forecast validation",
                    source,
                    f"Recent same-junction one-minute tests {json.dumps(scores)}. "
                    "Check error against unchanged queue before relying on a trend.",
                )
            )
    names = _parking_names()
    lots = [
        f"{names.get(identifier, identifier)} — " + (f"{free} of {capacity}" if free is not None else "unknown")
        for identifier, free, capacity in _parking(frame)
    ]
    out.append(
        _row(
            "Parking",
            source,
            "Modeled spaces after incoming trips, assumed capacities. No reachable routes have been verified. "
            "Space counts cannot establish access or guarantee a space. "
            + ("; ".join(lots) if lots else "No parking readings available."),
        )
    )
    return out


def comparison_evidence(job: dict[str, Any]) -> Evidence:
    source = f"Host experiment {job['id']}"
    if job["status"] != "done":
        return [_row("Planner", source, f"{job['kind']} comparison {job['status']}. No result available yet.")]
    result = job["result"]
    out = [
        _row("Planner", source, f"{result['scope']} {result['window']}. Separate modeled run, not a live prediction.")
    ]
    for name, row in result["runs"].items():
        stats = {
            k: row.get(k)
            for k in (
                "city_wait_veh_h",
                "trips_completed",
                "max_side_wait_s",
                "ambulance_crossing_s",
                "unfinished",
                "teleports",
                "monitor_violations",
            )
        }
        out.append(_row("Comparison", name, json.dumps(stats)))
    priority = job["kind"] == "priority"
    names = ("without-priority", "with-priority") if priority else ("fixed-time", "adaptive")
    a, b = (result["runs"][key] for key in names)
    left, right = ("without priority", "with priority") if priority else ("with fixed timing", "with adaptive timing")
    if priority and not job["ranking"]["blocked"]:
        before = a.get("ambulance_crossing_s")
        after = b.get("ambulance_crossing_s")
        if before is not None and after is not None:
            effect = (
                f"{abs(after - before):g} seconds {'sooner' if after < before else 'later'}"
                if before != after
                else "unchanged"
            )
            out.append(
                _row(
                    "Verified result",
                    source,
                    f"On the host simulator the ambulance crossed {effect} with priority "
                    f"({before:g}s without, {after:g}s with). The QNX recording alone cannot measure that difference.",
                )
            )
    for key, label, unit in [
        ("city_wait_veh_h", "Citywide waiting", " vehicle-hours"),
        ("max_side_wait_s", "The longest observed side-street stop", " seconds"),
        ("trips_completed", "Trips completed", ""),
        ("unfinished", "Vehicles still driving or parked at cutoff", ""),
    ]:
        if a.get(key) is not None and b.get(key) is not None:
            out.append(
                _row(
                    "Verified result",
                    source,
                    f"{label} in the model — {a[key]:g}{unit} {left}, {b[key]:g}{unit} {right}.",
                )
            )
    ranking = job["ranking"]
    detail = ranking["reason"].replace("with-priority", "Priority").replace("without-priority", "No priority")
    if ranking["gaps"]:
        detail += " " + " ".join(ranking["gaps"])
    if ranking["blocked"]:
        detail += " Excluded options — " + ", ".join(ranking["blocked"]) + "."
    out.append(_row("Decision", source, detail))
    out.append(_row("Next check", source, "Repeat at a busier hour to see whether the same result holds."))
    out.append(_row("Next check", source, "Extend the simulation to check unfinished trips and later queues."))
    out.append(_row("Next check", source, "Inspect both side streets over a longer window before drawing conclusions."))
    out.append(_row("Policy review", source, json.dumps(job["ranking"], ensure_ascii=False)))
    return out
