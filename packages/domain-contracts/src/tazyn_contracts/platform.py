"""TAZYN Core — platform domain contracts.

These are deliberately thin, typed records that fix identifiers, ownership and
provenance across products. Persistence (PostgreSQL/PostGIS) is future work;
the MVP keeps them in memory. Geometry uses GeoJSON-style [lon, lat] (WGS84).
"""

from __future__ import annotations

from enum import StrEnum

from pydantic import Field

from .common import Contract, DataSource, EntityId, UtcTimestamp

LonLat = tuple[float, float]


class Municipality(Contract):
    id: EntityId
    name: str = Field(min_length=1, max_length=200)
    country_code: str = Field(pattern=r"^[A-Z]{2}$")
    timezone: str = Field(description="IANA timezone used for presentation only, e.g. 'Africa/Casablanca'")


class Tenant(Contract):
    """Isolation boundary for data and access; usually one per municipality."""

    id: EntityId
    municipality_id: EntityId
    name: str


class Permission(StrEnum):
    VIEW_DASHBOARD = "view_dashboard"
    RUN_SIMULATION = "run_simulation"
    INJECT_FAULTS = "inject_faults"  # demo/test environments only
    REQUEST_EMERGENCY_PRIORITY = "request_emergency_priority"
    APPROVE_EMERGENCY_DETOUR = "approve_emergency_detour"
    VERIFY_CLOSURE = "verify_closure"
    CHANGE_CITY_POLICY = "change_city_policy"
    RESET_CONTROLLER_FAULT = "reset_controller_fault"
    MANAGE_USERS = "manage_users"


class Role(Contract):
    id: EntityId
    name: str
    permissions: frozenset[Permission]


class User(Contract):
    id: EntityId
    tenant_id: EntityId
    display_name: str
    role_ids: frozenset[EntityId]


class City(Contract):
    id: EntityId
    municipality_id: EntityId
    name: str
    centroid: LonLat | None = None


class GeographicZone(Contract):
    id: EntityId
    city_id: EntityId
    name: str
    polygon: list[LonLat] = Field(default_factory=list, description="Closed ring, [lon, lat]")


class AssetKind(StrEnum):
    INTERSECTION = "intersection"
    ROAD_SEGMENT = "road_segment"
    SIGNAL_CABINET = "signal_cabinet"
    OTHER = "other"


class InfrastructureAsset(Contract):
    id: EntityId
    kind: AssetKind
    zone_id: EntityId | None = None
    name: str
    location: LonLat | None = None


class EdgeRuntime(StrEnum):
    QNX_8 = "qnx-8.0"
    HOST_PORTABLE = "host-portable"  # development host, not a deployment target


class EdgeDevice(Contract):
    id: EntityId
    asset_id: EntityId
    runtime: EdgeRuntime
    hardware: str = Field(description="e.g. 'qemu-x86_64', 'raspberry-pi-4'")
    simulated: bool = Field(description="True when the device or its I/O is simulated")


class SensorKind(StrEnum):
    STOPLINE_DETECTOR = "stopline_detector"
    QUEUE_ESTIMATOR = "queue_estimator"
    CAMERA_COUNT = "camera_count"


class Sensor(Contract):
    id: EntityId
    device_id: EntityId
    kind: SensorKind
    approach_id: EntityId | None = None


class TelemetryEvent(Contract):
    id: EntityId
    device_id: EntityId
    observed_at: UtcTimestamp
    source: DataSource
    name: str
    value: float | int | str | bool


class Severity(StrEnum):
    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


class Incident(Contract):
    id: EntityId
    zone_id: EntityId | None = None
    opened_at: UtcTimestamp
    closed_at: UtcTimestamp | None = None
    severity: Severity
    summary: str
    source: DataSource


class Alert(Contract):
    id: EntityId
    raised_at: UtcTimestamp
    severity: Severity
    asset_id: EntityId | None = None
    message: str
    source: DataSource
    acknowledged: bool = False


class AuditEvent(Contract):
    """Append-only record of a security- or safety-relevant action."""

    id: EntityId
    at: UtcTimestamp
    actor: str = Field(description="user id, service name, or 'controller'")
    action: str
    target: str
    outcome: str
    detail: dict[str, str | int | float | bool] = Field(default_factory=dict)
