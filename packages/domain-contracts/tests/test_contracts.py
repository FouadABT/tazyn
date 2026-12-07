from datetime import UTC, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from tazyn_contracts import DataSource, deterministic_id
from tazyn_contracts.demo import demo_intersection
from tazyn_contracts.platform import AuditEvent
from tazyn_contracts.schemas import main as schemas_main
from tazyn_contracts.traffic import (
    OptimizationRecommendation,
    SignalGroupId,
    TimingPlan,
    TrafficObservation,
)


def test_identifiers_are_validated():
    with pytest.raises(ValidationError):
        AuditEvent(id="Bad ID", at=datetime.now(UTC), actor="x", action="a", target="t", outcome="o")


def test_timestamps_must_be_utc():
    naive = datetime(2026, 12, 5, 12, 0)
    with pytest.raises(ValidationError):
        AuditEvent(id="aud:x1", at=naive, actor="x", action="a", target="t", outcome="o")
    plus_one = datetime(2026, 12, 5, 12, 0, tzinfo=timezone(timedelta(hours=1)))
    with pytest.raises(ValidationError):
        AuditEvent(id="aud:x1", at=plus_one, actor="x", action="a", target="t", outcome="o")
    AuditEvent(id="aud:x1", at=datetime(2026, 12, 5, 12, 0, tzinfo=UTC), actor="x", action="a", target="t", outcome="o")


def test_unknown_schema_version_rejected():
    with pytest.raises(ValidationError):
        TrafficObservation(
            schema_version=2,
            intersection_id="int:demo-4way-01",
            approach="N",
            t_ms=0,
            confidence=1.0,
            sensor_status="ok",
            source=DataSource.SIMULATION,
        )


def test_extra_fields_forbidden():
    with pytest.raises(ValidationError):
        OptimizationRecommendation(
            id="r1",
            seq=1,
            issued_ms=0,
            ttl_ms=1000,
            green_ns_ms=20000,
            green_ew_ms=20000,
            confidence=0.9,
            strategy="qw",
            reason="x",
            actuate=True,
        )


def test_timing_plan_bounds():
    with pytest.raises(ValidationError):
        TimingPlan(
            id="plan:demo",
            min_green_ms=7000,
            max_green_ms=60000,
            yellow_ms=3500,
            all_red_ms=2000,
            fixed_green_ms={SignalGroupId.NS: 3000},
        )


def test_demo_intersection_conflict_matrix():
    i = demo_intersection()
    assert i.simulated is True
    assert i.conflict_matrix.conflicting(SignalGroupId.NS, SignalGroupId.EW)
    assert len(i.approaches) == 4


def test_deterministic_ids_are_stable():
    assert deterministic_id("run", "s1", 1001) == deterministic_id("run", "s1", 1001)
    assert deterministic_id("run", "s1", 1001) != deterministic_id("run", "s1", 1002)


def test_committed_json_schemas_are_current():
    assert schemas_main(["--check"]) == 0
