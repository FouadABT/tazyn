"""Optional QNX lab observations. Only a local snapshot is read, never the active controller links."""

import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from tazyn_city.config import load_city
from tazyn_wire import parse_line

MAX_BYTES = 8192


class _Observation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    observed_at: str
    controllers: dict[str, object]


class ControllerTiming(BaseModel):
    model_config = ConfigDict(extra="forbid")
    period_us: int
    budget_us: int
    samples: int
    misses: int
    late_min_us: int
    late_mean_us: int
    late_max_us: int
    hist: list[int]


class TimingSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["unavailable", "fresh", "stale"] = "unavailable"
    observed_at: datetime | None = None
    age_s: int | None = None
    stale_after_s: int = 15
    controllers: dict[str, ControllerTiming] = Field(default_factory=dict)


def _decode(raw: str) -> ControllerTiming:
    line = parse_line(raw)
    if line.verb != "STATS" or line.get("platform") != "qnx" or line.get("available") != "true":
        raise ValueError("Expected QNX STATS")
    numbers = {k: line.int(k) for k in ControllerTiming.model_fields if k != "hist"}
    hist = [int(n) for n in line.fields["hist"].split(":")]
    if any(n < 0 or n > 2**53 - 1 for n in [*numbers.values(), *hist]):
        raise ValueError("Counter outside dashboard integer range")
    row = ControllerTiming(**numbers, hist=hist)
    if (
        row.period_us == 0
        or row.budget_us == 0
        or row.misses > row.samples
        or len(hist) != 7
        or sum(hist) != row.samples
        or not row.late_min_us <= row.late_mean_us <= row.late_max_us
    ):
        raise ValueError("Inconsistent timing counters")
    return row


def read_timing() -> TimingSnapshot:
    """Missing and malformed snapshots fail closed. An invalid junction never hides its valid peers."""
    path = Path(os.getenv("TAZYN_QNX_TIMING_FILE", ""))
    result = TimingSnapshot()
    try:
        if not path.is_absolute() or not path.is_file():
            return result
        with path.open("rb") as stream:
            payload = stream.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            return result
        report = _Observation.model_validate_json(payload.decode("utf-8-sig"))
        observed = datetime.fromisoformat(report.observed_at)
        if observed.tzinfo is None:
            return result
        age = (datetime.now(UTC) - observed).total_seconds()
        if age < 0:
            return result
        for junction in load_city("taza").smart_junction:
            raw = report.controllers.get(junction.id)
            if isinstance(raw, str):
                try:
                    result.controllers[junction.id] = _decode(raw)
                except (ValueError, KeyError):
                    continue
        if result.controllers:
            result.observed_at = observed.astimezone(UTC)
            result.age_s = int(age)
            result.status = "fresh" if age < result.stale_after_s else "stale"
    except (OSError, ValueError, OverflowError):
        return TimingSnapshot()
    return result
