# domain-contracts (`tazyn_contracts`)

Pydantic v2 contracts for the platform (Municipality … AuditEvent) and traffic (Intersection … EmergencyPriorityRequest)
domains, schema version 1. Conventions: `<kind>:<slug>` IDs, UTC timestamps, `*_ms` controller time base, explicit
`DataSource` provenance. Export JSON Schemas: `uv run python -m tazyn_contracts.schemas` (CI checks freshness with `--check`).
