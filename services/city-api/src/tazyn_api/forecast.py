"""Queue trend diagnostics. Both validation and the dashboard use the same causal one-minute projection."""

from __future__ import annotations

import math
from typing import Any

HORIZON = 60
INTERVAL = 5


def count(value: Any) -> bool:
    return type(value) is int and value >= 0


def _points(rows: list[dict[str, Any]], jid: str) -> dict[float, int | None]:
    points = {}
    for row in rows:
        t = row.get("t_s")
        if type(t) not in (float, int) or not math.isfinite(t):
            continue
        value = (row.get("queues") or {}).get(jid)
        points[t] = value if count(value) else None
    return points


def _trend(points: dict[float, int | None], now: float, queue: int) -> tuple[int, float] | None:
    past = [(t - now, q) for t, q in points.items() if 0 <= now - t <= HORIZON and q is not None]
    if len(past) < 5:
        return None
    first = min(t for t, _ in past)
    last = max(t for t, _ in past)
    if last - first < 20 or last < -INTERVAL:
        return None
    # Small time offsets keep the least-squares regression numerically stable.
    mean = sum(t for t, _ in past) / len(past)
    slope = sum((t - mean) * q for t, q in past) / sum((t - mean) ** 2 for t, _ in past)
    return max(0, round(queue + HORIZON * slope)), last - first


def estimate(rows: list[dict[str, Any]], signal: dict[str, Any], now: float) -> dict[str, Any] | None:
    if not count(signal.get("queue")) or (signal.get("controller") or {}).get("lost"):
        return None
    prediction = _trend(_points(rows, signal["id"]), now, signal["queue"])
    if not prediction:
        return None
    projected, window = prediction
    arms = {}
    for name, obs in (signal.get("approaches") or {}).items():
        arm = obs or {}
        rate = arm.get("rate_vph")
        arms[name] = {
            "queue_now": arm["queue"] if count(arm.get("queue")) else None,
            "arrivals_vph": rate if type(rate) in (int, float) and math.isfinite(rate) and rate >= 0 else None,
        }
    return {
        "junction": signal["id"],
        "queue_now": signal["queue"],
        "queue_in_60s": projected,
        "window_s": window,
        "approaches": arms,
        "departures_vph": None,
        "limits": "Measured departures unavailable. Only the total queue trend is projected.",
    }


def backtest(rows: list[dict[str, Any]], jid: str) -> dict[str, Any]:
    """Evaluate exact 60-second targets. Missing anchors, targets and insufficient history stay distinct."""
    points = _points(rows, jid)
    samples: dict[str, list[tuple[int, int, int]]] = {k: [] for k in ("all", "growing", "clearing", "steady")}
    omitted = {"missing_current": 0, "missing_target": 0, "insufficient_history": 0}
    if points:
        start = min(points)
        # The recorder samples on a five-second grid. Never train on a future observation.
        n = math.floor((max(points) - start - HORIZON) / INTERVAL) + 1
        for i in range(n):
            t = start + i * INTERVAL
            current = points.get(t)
            actual = points.get(t + HORIZON)
            if current is None:
                omitted["missing_current"] += 1
                continue
            if actual is None:
                omitted["missing_target"] += 1
                continue
            past = {t - d: points.get(t - d) for d in range(0, HORIZON + 1, INTERVAL)}
            predicted = _trend(past, t, current)
            if not predicted:
                omitted["insufficient_history"] += 1
                continue
            group = "growing" if actual > current else "clearing" if actual < current else "steady"
            for bucket in ("all", group):
                samples[bucket].append((current, predicted[0], actual))
    return {
        "horizon_s": HORIZON,
        "omitted": omitted,
        "missing_readings": sum(1 for q in points.values() if q is None),
        "scores": {group: score(triples) for group, triples in samples.items()},
    }


def score(triples: list[tuple[int, int, int]]) -> dict[str, Any]:
    """A growth alert predicts a larger queue after one minute. These are evaluation counts only."""
    size = len(triples)

    def metrics(index: int) -> dict[str, Any]:
        errors = [abs(row[index] - row[2]) for row in triples]
        return {
            "mae_vehicles": round(sum(errors) / size, 3) if size else None,
            "alerts": sum(row[index] > row[0] for row in triples),
            "false_alerts": sum(row[index] > row[0] >= row[2] for row in triples),
            "missed_growth": sum(row[index] <= row[0] < row[2] for row in triples),
        }

    return {"samples": size, "trend": metrics(1), "unchanged": metrics(0)}


if __name__ == "__main__":
    import json

    from tazyn_city.live import ARTIFACTS

    root = ARTIFACTS / "implementation-ai"
    trace = json.loads((root / "forecast-recording.json").read_bytes())
    history = trace.pop("queue_samples")
    ids = sorted({key for observation in history for key in observation["queues"]})
    results = {jid: backtest(history, jid) for jid in ids}
    (root / "forecast-results.json").write_text(json.dumps({**trace, "backtests": results}, indent=2), encoding="utf-8")
    print(json.dumps({jid: report["scores"]["all"] for jid, report in results.items()}))
