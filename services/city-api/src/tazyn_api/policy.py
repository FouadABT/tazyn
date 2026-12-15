"""Taza's comparison policy. Eligibility and evidence are evaluated before an option can be ranked."""

from __future__ import annotations

import math
import threading
from datetime import UTC, datetime
from typing import Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from tazyn_city.live import ARTIFACTS

Priority = Literal["wait", "trips", "side_streets", "arrival"]
# metric, label, direction (+1 = prefer larger), mandatory limit
METRICS = {
    "wait": ("city_wait_veh_h", "city waiting (vehicle-hours)", -1, "max_wait_veh_h"),
    "trips": ("trips_completed", "completed trips", 1, "min_trips"),
    "side_streets": ("max_side_wait_s", "longest side-street stop (seconds)", -1, "max_side_wait_s"),
    "arrival": ("free_flow_s", "estimated travel time without traffic (seconds)", -1, None),
}


class Limits(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, allow_inf_nan=False, strict=True)

    max_wait_veh_h: float | None = Field(default=None, ge=0)
    min_trips: int | None = Field(default=None, ge=0)
    max_side_wait_s: float | None = Field(default=None, ge=0)


class CityPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    primary: Priority = "wait"
    secondary: tuple[Priority, ...] = Field(
        default_factory=lambda data: tuple(p for p in METRICS if p not in ("arrival", data.get("primary")))
    )
    limits: Limits = Field(default_factory=Limits)

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if self.primary in self.secondary or len(set(self.secondary)) != len(self.secondary):
            raise ValueError("Each city priority must appear only once.")
        return self


_POLICY_FILE = ARTIFACTS / "intelligence" / "taza-policy.json"
_lock = threading.Lock()
_policy: CityPolicy | None = None


def city_policy() -> CityPolicy:
    global _policy
    with _lock:
        if _policy is None:
            # Invalid saved policy is a visible error. Never silently drop mandatory limits.
            _policy = (
                CityPolicy.model_validate_json(_POLICY_FILE.read_bytes()) if _POLICY_FILE.exists() else CityPolicy()
            )
        return _policy


def save_policy(policy: CityPolicy) -> None:
    global _policy
    with _lock:
        _POLICY_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = _POLICY_FILE.with_suffix(".tmp")
        tmp.write_text(policy.model_dump_json(), encoding="utf-8")
        tmp.replace(_POLICY_FILE)
        _policy = policy
        with _POLICY_FILE.with_suffix(".jsonl").open("a", encoding="utf-8") as log:
            log.write(f'{{"utc":"{datetime.now(UTC).isoformat()}","policy":{policy.model_dump_json()}}}\n')


def _measured(option: dict[str, Any], key: str) -> bool:
    val = option.get(key)
    return type(val) in (int, float) and math.isfinite(val) and val >= 0


def rank_options(options: dict[str, dict[str, Any]], policy: CityPolicy) -> dict[str, Any]:
    """Compare like-for-like alternatives only, keeping missing data distinct from zero."""
    blocked: dict[str, list[str]] = {}
    for name, option in options.items():
        issues = list(option.get("invalid", []))
        if option.get("monitor_violations") or option.get("controllers_lost"):
            issues.append("The run lost a controller or reported a monitor violation.")
        for key, label, direction, limit_name in METRICS.values():
            if limit_name is None:
                continue
            bound = getattr(policy.limits, limit_name)
            if bound is None:
                continue
            if not _measured(option, key):
                issues.append(f"Cannot verify the mandatory limit for {label}.")
            elif (option[key] - bound) * direction < 0:
                issues.append(f"Outside the required limit of {bound:g} for {label}.")
        if issues:
            blocked[name] = issues
    allowed = {name: row for name, row in options.items() if name not in blocked}
    gaps: list[str] = []
    tradeoffs: list[str] = []
    for goal in (policy.primary, *policy.secondary):
        key, label, _, _ = METRICS[goal]
        missing = [name for name, row in allowed.items() if not _measured(row, key)]
        if missing:
            gaps.append(f"Missing {label} for {', '.join(missing)}.")
        elif allowed:
            tradeoffs.append(f"{label.capitalize()} — " + ", ".join(f"{n} {r[key]:g}" for n, r in allowed.items()))
    key, label, direction, _ = METRICS[policy.primary]
    selected: str | None = None
    if not allowed:
        reason = "No eligible option. Review the blocking conditions."
    elif not all(_measured(row, key) for row in allowed.values()):
        reason = f"Cannot rank these options without comparable {label}."
    elif len(allowed) == 1:
        selected = next(iter(allowed))
        reason = f"{selected} is the only eligible option. No evidence of a relative gain."
    else:
        best = max(row[key] * direction for row in allowed.values())
        winners = [name for name, row in allowed.items() if row[key] * direction == best]
        if len(winners) == 1:
            selected = winners[0]
            reason = f"{selected} has the {'lowest' if direction == -1 else 'highest'} {label} in this model."
            if gaps:
                reason += " The comparison is incomplete."
        else:
            reason = f"Tied on {label}. No preferred option."
    return {
        "recommended": selected,
        "reason": reason,
        "gaps": gaps,
        "blocked": blocked,
        "tradeoffs": tradeoffs,
        "next_test": "Repeat with matching inputs and collect the missing measures." if gaps or not selected else None,
    }
