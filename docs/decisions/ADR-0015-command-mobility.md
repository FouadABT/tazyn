# ADR 0015 · Four staff homes sharing one simulation

**Status** Proposed, 2026-12-13

## Context

Taza staff need different answers from one incident. A live simulation, a saved QNX run and a matched host comparison provide different kinds of evidence. A staff view must never imply that a recorded request is active or that selecting a different view grants permission.

## Decision

Command subscribes once to the current city and shares its run, selected trip, crossing, source, clock and events among staff views. The browser remembers only the preferred view. The API serves a read-only projection of the reviewed E11c recording while the city is idle. Its original timestamps and replies stay intact. The replay never sends commands.

Operator controls require a running city and a connected stream. Server-side credentials protect route decisions and the official's city priorities. A role switch only changes presentation. Technical tools remain available under Systems, including the independent single-intersection exercise.

The assistant uses the same run and event identifiers. Cloud and local analysis can start an isolated host comparison. That comparison has its own ID, source, timing and seed. Saving an explanation requires an explicit action. The simulation accepts no model-generated signal aspects or detour approvals.

## Consequences

People can inspect the same event across roles and return to the underlying measurements. A forecast, a single observation and a measured comparison need distinct labels. Missing recordings or models leave the other tools usable. The operator and official credentials cover specific mutations. The rest of the prototype still depends on a trusted, loopback-only environment.

## Alternatives considered

Separate role-specific dashboards would duplicate city connections and allow staff to review different simulation instants unknowingly. A single combined engineering screen would require every staff member to interpret controller logs.

See [the Command guide](../product/COMMAND.md), [intelligence](../architecture/INTELLIGENCE.md) and [emergency coordination](../architecture/EMERGENCY.md).
