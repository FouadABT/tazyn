# ADR-0010: City twin on Eclipse SUMO with the real OpenStreetMap street network

- **Status:** Accepted
- **Date:** 2026-12-06
- **Amends:** [ADR-0005](ADR-0005-simulation-engine.md) ("SUMO via adapter later"): SUMO is now used for the
  city layer. The internal point-queue simulator stays the reference model for the single-intersection
  controller tests, benchmarks and the golden session.

## Context

The maintainer wants TAZYN to model a whole real city (first: the urban commune of Taza, Morocco): all
streets, time-of-day traffic with rush hours, incidents such as a blocked road, a city-wide sensor network,
parking management and sign recommendations. The internal simulator models one four-arm intersection and
cannot represent a street network, routing or spillback. Facts gathered on 2026-12-06:

- OpenStreetMap has Taza's drivable network: 2,184 ways, about 410 km (most of it residential), 13
  roundabouts, **no mapped traffic signals**, and sparse tags (name, lanes, maxspeed on about 5 % of ways).
- No public urban traffic counts for Taza were found; national counts (2019) cover inter-city roads only.
- Eclipse SUMO 1.29.0 installs from PyPI (`eclipse-sumo`, `sumolib`, `traci`) on Windows and Linux without
  system changes, imports the OSM extract (`netconvert`), and simulated a 4-hour morning rush in Taza
  (6,840 vehicles) in about 30 s on the development machine.

## Decision

1. New workspace package `packages/city-twin` (`tazyn_city`), pinned to Eclipse SUMO 1.29.0 (+ `sumolib`,
   `traci`, `pyproj`). It is an external simulation tool; no SUMO code is copied into the repository.
2. City definition in `simulations/cities/<city>/city.toml` (strict validation): OSM area, road classes,
   smart junctions by latitude/longitude, demand profile. The OSM extract is **committed** next to it for
   reproducible offline builds (ODbL attribution in [simulations/cities/README.md](../../simulations/cities/README.md));
   it is refreshed only on purpose (`python tools/tazyn.py city fetch-osm`). Generated networks and routes go
   to `artifacts/` (git-ignored).
3. Network build in two passes: OSM → SUMO network with **no guessed signals**; then each smart junction is
   snapped to the nearest real crossroads (≤ `max_snap_m`) and only those get a signal program.
4. **Demand is an assumption and labelled so everywhere:** `peak_vehicles_per_hour × profile[hour]` random
   trips per hour (seeded), routed on the real network.
5. **Safety boundary unchanged** ([ADR-0002](ADR-0002-safety-boundary-deterministic-controller.md)): at smart
   junctions the signal aspects will come from a TAZYN controller instance per junction (host or QNX) through
   the existing wire protocol; the city twin only *applies* those aspects to the simulated signal. SUMO's own
   signal programs are placeholders. City-level modules (signage, parking, incidents, sensors) start
   **advisory and read-only** as required by [FUTURE_MODULES.md](../product/FUTURE_MODULES.md).

## Consequences

- TAZYN can show a whole real city with time-of-day traffic, and later incidents and rerouting, which the
  point-queue model cannot.
- Heavier dependency: the SUMO wheels are about 430 MB installed; first `uv sync` is slower. A slim deployment
  can omit `tazyn-city`.
- Results depend on SUMO's driver and routing models plus an **assumed** demand: they are modeled, comparable
  between strategies on the same seed, and never measurements.
- Two simulators exist; each result must name which one produced it.

## Alternatives considered

- **Extend the internal simulator to networks:** routing, lane changes and spillback would take far longer
  than the hackathon window and would be less credible than an established tool.
- **CityFlow / MATSim:** CityFlow has weaker OSM import and maintenance; MATSim targets day-long agent plans
  (Java), heavier to couple step by step to a signal controller.
- **SUMO from Ubuntu apt or a PPA:** older version (apt) or a system-wide third-party repository (PPA); the pip
  wheels are newer, pinned per project and work on Windows too.
