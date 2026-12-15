# ADR-0019 · Observe QNX loop timing independently of city control

- **Status** Proposed
- **Date** 2026-12-14

## Context

Operators need wake-up timing for five Taza junctions. Each gateway serves one client at a time.
The city simulation already uses that connection. A separate state query can consume controller
events before the monitor reads them.

## Decision

The [lab observer](../../edge/qnx-tests/observe_city_timing.py) runs the guest's read-only
`status` command over SSH. It collects `STATS v=1` lines and publishes an atomic JSON snapshot
with a UTC observation time and junction IDs. The [city API](../../services/city-api/src/tazyn_api/qnx_timing.py)
reads this optional file on demand. The [map](../product/COMMAND.md#qnx-and-signals) keeps timing
freshness separate from the status of the city stream.

## Consequences

An observer failure leaves the control connection untouched. After 15 seconds the panel hides old
counters. The operator must [configure the observer](../qnx/QNX_QEMU.md#92-optional-qnx-timing)
for the same guest as the city API. Junction IDs alone cannot verify the guest or associate
controller-lifetime counters with a particular run.

## Alternatives considered

Polling the active gateway from the dashboard would compete with the city client. Adding timing
requests to the simulation loop would put optional monitoring work in the control path.
