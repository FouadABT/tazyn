# Architecture decision records

Each ADR records one architectural decision, the context that forced it and its consequences.
ADRs are immutable once accepted: to change a decision, add a new ADR that supersedes the old one and
update the old one's status to `Superseded by ADR-NNNN`.

## Index

| ADR | Title | Status |
|---|---|---|
| [ADR-0001](ADR-0001-modular-monorepo.md) | Modular monorepo | Accepted |
| [ADR-0002](ADR-0002-safety-boundary-deterministic-controller.md) | Safety boundary: deterministic controller, advisory intelligence | Accepted |
| [ADR-0003](ADR-0003-portable-core-plus-qnx-frontend.md) | Portable C++20 core plus OS front-ends | Accepted |
| [ADR-0004](ADR-0004-line-protocol-v1.md) | Versioned ASCII line protocol v1 for the controller | Accepted |
| [ADR-0005](ADR-0005-simulation-engine.md) | Internal deterministic simulator now, SUMO via adapter later | Accepted |
| [ADR-0006](ADR-0006-qnx-native-ipc-gateway-split.md) | Separate QNX gateway process using native message passing | Accepted |
| [ADR-0007](ADR-0007-python-fastapi-modular-monolith.md) | Python FastAPI modular monolith | Accepted |
| [ADR-0008](ADR-0008-frontend-stack.md) | Frontend stack | Accepted |
| [ADR-0009](ADR-0009-license-apache-2.md) | Apache-2.0 license | Accepted |
| [ADR-0010](ADR-0010-city-twin-sumo-osm.md) | City twin on Eclipse SUMO with the real OSM street network | Accepted |
| [ADR-0011](ADR-0011-ai-agents-mcp.md) | Advisory AI agents: Claude with tools from local MCP servers | Accepted |
| [ADR-0012](ADR-0012-city-smart-signal-bridge.md) | Smart crossroads of the city twin are decided by TAZYN controllers | Accepted |
| [ADR-0013](ADR-0013-tabletop-esp32-mirror.md) | Table-top crossroad: an ESP32 mirrors one city crossroad's controller decision | Accepted |
| [ADR-0014](ADR-0014-device-hub.md) | Device hub: every smart crossroad can link a signal device and a camera | Accepted |
| [ADR-0015](ADR-0015-command-mobility.md) | Four staff homes sharing one simulation | Proposed |
| [ADR-0016](ADR-0016-emergency-coordination.md) | Approve one simulated detour at a time | Proposed |
| [ADR-0017](ADR-0017-offline-city-map.md) | Render Taza in 3D from bundled geography | Proposed |
| [ADR-0018](ADR-0018-taza-road-grades.md) | Simulate Taza traffic on estimated road grades | Proposed |
| [ADR-0019](ADR-0019-qnx-observer.md) | Observe QNX loop timing independently of city control | Proposed |
| [ADR-0020](ADR-0020-realtime-city-polling.md) | Pace real-time city samples and guard the displayed clearance | Proposed |
| [ADR-0021](ADR-0021-operator-briefing.md) | Connect junction reviews, observations and ambulance trips in Command | Proposed |
| [ADR-0022](ADR-0022-road-studies.md) | Screen hypothetical road connections locally in Command | Proposed |
| [ADR-0023](ADR-0023-public-replay.md) | Serve a read-only visitor demo from isolated static exports | Implemented |

## Process

1. Copy the template below to `ADR-NNNN-short-title.md` with the next free number.
2. Status starts as `Proposed`. The System Architect role accepts or rejects it; changes to the
   safety boundary also need the Security & Safety Reviewer.
3. State facts about the current code separately from intentions. Mark anything not implemented as
   planned.
4. Add the ADR to the index above.

## Template

```markdown
# ADR-NNNN: <title>

- **Status:** Proposed | Accepted | Rejected | Superseded by ADR-NNNN
- **Date:** YYYY-MM-DD

## Context

What problem or force requires a decision. Facts about the current code and constraints.

## Decision

What we do. Specific enough to check in code review.

## Consequences

What becomes easier or harder. Follow-up work. Known gaps.

## Alternatives considered

- **<alternative>**: why it was not chosen.
```
