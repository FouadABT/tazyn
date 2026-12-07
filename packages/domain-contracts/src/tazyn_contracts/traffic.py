"""TAZYN Flow — traffic domain contracts.

The controller (C++) is authoritative for signal state; these Python contracts
describe the same concepts for the optimizer, simulator, API and dashboard.
Field names ending in ``_ms`` are on the controller's monotonic time base.
"""

from __future__ import annotations

from enum import StrEnum

from pydantic import Field, model_validator

from .common import Contract, DataSource, EntityId, UtcTimestamp


class Compass(StrEnum):
    N = "N"
    S = "S"
    E = "E"
    W = "W"


class Movement(StrEnum):
    THROUGH = "through"
    LEFT = "left"
    RIGHT = "right"


class SignalGroupId(StrEnum):
    NS = "NS"
    EW = "EW"


class Aspect(StrEnum):
    RED = "R"
    YELLOW = "Y"
    GREEN = "G"
    RED_FLASH = "RF"


class ControllerState(StrEnum):
    INIT_ALL_RED = "INIT_ALL_RED"
    NS_GREEN = "NS_GREEN"
    NS_YELLOW = "NS_YELLOW"
    ALL_RED_AFTER_NS = "ALL_RED_AFTER_NS"
    EW_GREEN = "EW_GREEN"
    EW_YELLOW = "EW_YELLOW"
    ALL_RED_AFTER_EW = "ALL_RED_AFTER_EW"
    FAULT_ALL_RED = "FAULT_ALL_RED"


class ControllerMode(StrEnum):
    FIXED_TIME = "FIXED_TIME"
    ADAPTIVE = "ADAPTIVE"
    FALLBACK = "FALLBACK"
    FAULT = "FAULT"


class RoadSegment(Contract):
    id: EntityId
    name: str
    length_m: float = Field(gt=0)
    speed_limit_kmh: float | None = Field(default=None, gt=0)


class Lane(Contract):
    id: EntityId
    index: int = Field(ge=0, description="0 = curbside")
    movements: frozenset[Movement]


class Approach(Contract):
    id: EntityId
    heading_from: Compass
    segment_id: EntityId | None = None
    lanes: tuple[Lane, ...] = Field(min_length=1)
    signal_group: SignalGroupId


class VehicleMovement(Contract):
    id: EntityId
    from_approach: Compass
    movement: Movement
    signal_group: SignalGroupId


class ConflictMatrix(Contract):
    """Pairs of signal groups that must never show green/yellow together."""

    conflicts: frozenset[tuple[SignalGroupId, SignalGroupId]]

    def conflicting(self, a: SignalGroupId, b: SignalGroupId) -> bool:
        return (a, b) in self.conflicts or (b, a) in self.conflicts


class SignalGroup(Contract):
    id: SignalGroupId
    approaches: frozenset[Compass]


class SignalPhase(Contract):
    """A controller state with the aspects it presents."""

    state: ControllerState
    aspects: dict[SignalGroupId, Aspect]


class TimingPlan(Contract):
    """Illustrative controller timing bounds; mirrors demo_intersection.conf."""

    id: EntityId
    min_green_ms: int = Field(ge=5000)
    max_green_ms: int
    yellow_ms: int = Field(ge=3000, le=6000)
    all_red_ms: int = Field(ge=1000, le=6000)
    fixed_green_ms: dict[SignalGroupId, int]
    illustrative: bool = Field(default=True, description="True: demo values, not engineered timings")

    @model_validator(mode="after")
    def _bounds(self) -> TimingPlan:
        if self.max_green_ms < self.min_green_ms:
            raise ValueError("max_green_ms < min_green_ms")
        for g, v in self.fixed_green_ms.items():
            if not self.min_green_ms <= v <= self.max_green_ms:
                raise ValueError(f"fixed green for {g} outside bounds")
        return self


class Intersection(Contract):
    id: EntityId
    name: str
    approaches: tuple[Approach, ...]
    signal_groups: tuple[SignalGroup, ...]
    conflict_matrix: ConflictMatrix
    simulated: bool = True


class SensorStatus(StrEnum):
    OK = "ok"
    DEGRADED = "degraded"
    FAILED = "failed"


class TrafficObservation(Contract):
    """Per-approach observation as delivered to the optimizer (untrusted input)."""

    intersection_id: EntityId
    approach: Compass
    t_ms: int = Field(ge=0, description="controller time base")
    queue_vehicles: int | None = Field(default=None, ge=0, description="None when unknown")
    arrival_rate_vph: float | None = Field(default=None, ge=0)
    confidence: float = Field(ge=0.0, le=1.0)
    sensor_status: SensorStatus
    source: DataSource


class VehicleQueue(Contract):
    approach: Compass
    t_ms: int
    vehicles: int = Field(ge=0)


class OptimizationRecommendation(Contract):
    """Advisory timing proposal. NEVER authoritative: the controller validates it."""

    id: str = Field(pattern=r"^[A-Za-z0-9._:-]{1,64}$")
    seq: int = Field(ge=1)
    issued_ms: int
    ttl_ms: int = Field(gt=0)
    green_ns_ms: int
    green_ew_ms: int
    confidence: float = Field(ge=0.0, le=1.0)
    strategy: str
    reason: str = Field(description="Human-readable explanation of the proposal")


class Verdict(StrEnum):
    ACCEPTED = "ACCEPTED"
    REJECTED = "REJECTED"


class ControllerDecision(Contract):
    """The controller's verdict on a command, as recorded from its ACK."""

    command: str
    command_id: str
    t_ms: int
    verdict: Verdict
    code: str
    detail: str


class EmergencyPriorityRequest(Contract):
    id: str = Field(pattern=r"^[A-Za-z0-9._:-]{1,64}$")
    group: SignalGroupId
    issued_ms: int
    ttl_ms: int = Field(gt=0)
    requested_at: UtcTimestamp | None = None
    requester: str = Field(default="simulation", description="Authenticated principal in production")


class ControllerStatus(Contract):
    """Mirror of the controller's STATE line."""

    t_ms: int
    state: ControllerState
    mode: ControllerMode
    ns: Aspect
    ew: Aspect
    elapsed_ms: int
    green_ms: int
    plan_ns_ms: int
    plan_ew_ms: int
    cycle: int
    preempt: SignalGroupId | None
    contact_age_ms: int
    accepted: int
    rejected: int
    fallbacks: int
    fault: str | None
    late: int = Field(default=0, ge=0, description="evaluations later than max_evaluation_gap_ms")
    dropped: int = Field(default=0, ge=0, description="audit events lost to the bounded buffer")
    source: DataSource
