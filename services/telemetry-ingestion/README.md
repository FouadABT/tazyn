# telemetry-ingestion (placeholder)

**Status: not implemented.** In the MVP, telemetry flows in-process: the orchestrator reads controller `STATE`/`EVT`
lines and the API streams frames over `/ws/telemetry`.

Planned responsibility: accept versioned `TelemetryEvent` messages (`packages/domain-contracts`) from edge devices,
validate schema version and provenance (`DataSource`), and persist them (PostgreSQL/PostGIS, ADR-0007). It must never
forward commands to controllers.
