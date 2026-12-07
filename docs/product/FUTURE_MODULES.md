# TAZYN Future Modules

> **Update 2026-12-06:** city-level prototypes (city twin, sensors, incidents, parking, signage advice) are now
> being built in simulation for Taza — see [CITY_PLATFORM_PLAN.md](CITY_PLATFORM_PLAN.md) and
> [ADR-0010](../decisions/ADR-0010-city-twin-sumo-osm.md). The rules below apply to them.

Status: **none of the modules in this document is implemented.** No code,
contracts, scenarios or tests exist for them beyond the shared extension
points listed below. This document records intent and how each module would
fit the existing architecture, so that today's design decisions do not block
them.

Every module follows the same rules as TAZYN Flow
([SAFETY_BOUNDARIES.md](../safety/SAFETY_BOUNDARIES.md)):

- Intelligence proposes; only a deterministic, validated component may act on
  physical equipment. Modules start **read-only** (monitoring and advice) and
  gain any actuation only with their own safety boundary, hazard analysis and
  tests.
- Every value carries provenance; simulated, replayed and field data are never
  mixed silently.
- Collect the minimum: aggregates rather than identities; raw sensor data
  stays at the edge.

---

## 1. Extension points that exist today

| Extension point | Location | What a new module would do with it |
|---|---|---|
| **`DataSource` provenance** | `DataSource` enum in [common.py](../../packages/domain-contracts/src/tazyn_contracts/common.py): `simulation`, `host-controller`, `qnx-controller`, `replay`, `field` | Tag every message the module produces. A new source category would be added here, never inferred. |
| **Versioned contracts** | [packages/domain-contracts](../../packages/domain-contracts/src/tazyn_contracts/): `Contract` base (strict, immutable, `schema_version`), `EntityId` (`<kind>:<slug>`), `UtcTimestamp`; generic models `InfrastructureAsset`/`AssetKind`, `Sensor`/`SensorKind`, `EdgeDevice`, `TelemetryEvent`, `Incident`, `Alert`, `AuditEvent`, `GeographicZone`; JSON Schemas exported to [packages/event-schemas/json](../../packages/event-schemas/json/) by `uv run python -m tazyn_contracts.schemas` and checked with `--check` | Add module-specific contracts as new `Contract` subclasses, register them in `MODELS` in `schemas.py`, and commit the generated schemas. |
| **`Strategy` interface** | `Strategy.propose(obs, ctx) -> Proposal \| Withheld` in [strategies.py](../../services/traffic-optimizer/src/tazyn_optimizer/strategies.py) | The pattern — propose or explicitly withhold on poor data — is reused by any advisory logic. The current interface is specific to signal timing; other modules would define their own `propose` signatures following the same contract. |
| **`Transport` interface** | `Transport.exchange()` / `close()` with `hello` provenance in [transport.py](../../edge/protocol-adapters/src/tazyn_wire/transport.py); implementations `SubprocessTransport`, `TcpTransport` | Connect to new edge devices or controllers. The `HELLO` line records which implementation and platform answered. |
| **City API modules** | [app.py](../../services/city-api/src/tazyn_api/app.py) (described in its docstring as a modular monolith; today one FastAPI app with simulation and benchmark routes) | Each module would add its own route group (for example a FastAPI router per module) behind the same, not-yet-implemented authentication and the `Permission`/`Role` contracts in [platform.py](../../packages/domain-contracts/src/tazyn_contracts/platform.py). |

---

## 2. Modules

### TAZYN Transit

- **Purpose.** Give public transport reliable, bounded priority at signals and
  show operators where service is falling behind.
- **Data sources.** Vehicle location and schedule-adherence feeds from transit
  operators (for example GTFS and GTFS Realtime), passenger-count aggregates
  where operators provide them, signal state from TAZYN Flow.
- **Plugs into.** `DataSource` for every feed; new contracts (route, trip,
  priority request) in `packages/domain-contracts`; a transit priority request
  would be a new, lower-priority command type validated by the controller in
  the same way as `EMERG` (wire-protocol version change, new controller
  validation and tests); `Transport` for vehicle-to-edge links; a `transit`
  API module.
- **Status.** Not implemented.

### TAZYN Roads

- **Purpose.** Track the condition of road assets and the effect of works
  zones and closures on traffic.
- **Data sources.** Inspection and maintenance records, road-works permits,
  vehicle-mounted or fixed condition sensors.
- **Plugs into.** `InfrastructureAsset` with `AssetKind.ROAD_SEGMENT`, the
  existing `RoadSegment` traffic contract, `Incident` and `Alert`; closures
  could feed TAZYN Flow scenarios as demand changes; a `roads` API module.
- **Status.** Not implemented.

### TAZYN Environment

- **Purpose.** Relate air quality, noise and weather to traffic conditions so
  that traffic strategies can consider them as advisory inputs.
- **Data sources.** Environmental sensor networks, weather services.
- **Plugs into.** `Sensor` with new `SensorKind` values, `TelemetryEvent`,
  `Alert`; environmental observations as additional inputs to a `Strategy`
  (still bounded by the controller); `DataSource` on every reading; an
  `environment` API module.
- **Status.** Not implemented.

### TAZYN Response

- **Purpose.** Help emergency services move faster and more safely: corridor
  priority planning along a route and shared incident awareness.
- **Data sources.** Authorised incident feeds from emergency services,
  emergency vehicle positions (with the services' consent and agreements),
  signal state.
- **Plugs into.** `Incident`, `Alert`, the existing `EmergencyPriorityRequest`
  contract and the `EMERG` / `EMERG_CLEAR` wire commands, which the controller
  already validates and serves only through clearance (INV-9). Multi-
  intersection corridors would need coordination logic that is not built.
  Authentication of priority sources (threat T-09) is a prerequisite.
- **Status.** Not implemented beyond the single-intersection `EMERG` path in
  TAZYN Flow.

### TAZYN Utilities

- **Purpose.** Monitor street lighting, water and energy assets alongside the
  transport network to spot faults and plan maintenance.
- **Data sources.** Read-only interfaces to utility monitoring systems,
  meters, street-lighting controllers.
- **Plugs into.** `InfrastructureAsset` (new `AssetKind` values),
  `EdgeDevice`, `TelemetryEvent`, `Alert`; `Transport` for edge gateways; a
  `utilities` API module. Any control of utility equipment would need its own
  deterministic controller, hazard register and certification path; none is
  planned in the near term.
- **Status.** Not implemented.

---

## 3. Preconditions before any module starts

1. TAZYN Flow Phase 1 hardening complete ([STARTUP_ROADMAP.md](STARTUP_ROADMAP.md)),
   in particular authentication (T-01, T-03) and persistent audit.
2. A hazard and threat analysis for the module, added to the documents in
   `docs/safety/`.
3. Data-protection review of every data source before it is connected.
