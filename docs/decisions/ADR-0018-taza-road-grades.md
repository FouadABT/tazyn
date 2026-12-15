# ADR-0018 · Simulate Taza traffic on estimated road grades

- **Status** Proposed
- **Date** 2026-12-13

## Context

The 3D map in [ADR-0017](ADR-0017-offline-city-map.md) shows Taza's hills. The original SUMO
network described lanes in two dimensions, so climbing a hill had no effect on acceleration.

## Decision

Use the same [local elevation grid](../../tools/maps/terrain.md) independently in the map and
the city simulator. [The network builder](../../packages/city-twin/src/tazyn_city/elevation.py)
adds elevations to a cached copy of Taza's lanes. It preserves lane lengths, connections and signal
link order. Other cities keep their original networks.

For live runs, comparisons and baselines, [driving_network](../../packages/city-twin/src/tazyn_city/network.py)
selects SUMO's slope-aware [KraussPS model](https://sumo.dlr.de/docs/Definition_of_Vehicles,_Vehicle_Types,_and_Routes.html)
and [samples slope at the vehicle centre](https://sumo.dlr.de/docs/sumo.html). This supersedes the
display-only use of terrain in ADR-0017. The controller still decides signal aspects.

## Consequences

Travel times and queues can change. Compare runs using the same terrain, demand and vehicle model.
The 30 m surface includes roofs and vegetation, so some short segments can have exaggerated grades.
[City snapshots](../architecture/EVENT_CONTRACTS.md#71-taza-road-grades) expose modeled slopes.

## Alternatives considered

Applying a speed adjustment in the browser would leave SUMO trip times unchanged. Using the
renderer's bridge and tunnel offsets could cause elevation jumps where lane directions change.
