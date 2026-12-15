# ADR-0022 — Local screening of hypothetical road connections

**Proposed · 2026-12-14** · Extends [the operator briefing](ADR-0021-operator-briefing.md).

## Context

A queue alone does not tell us which vehicles could use a different street. A useful study needs evidence
of routes, a description of the terrain and a clear separation between existing traffic operations and proposed construction.

## Decision

Generate a compact set of directed Taza route alternatives offline. Evaluate them locally in Command using
the same mapped terrain and building footprints as the 3D view. The model that forecasts queues, local planning
rules and optional conversational models have distinct tasks. None can add roads or actuate signals.

```mermaid
flowchart LR
    Network[SUMO passenger edges and turns] --> Search[Bounded shortest path search]
    Trips[One modeled morning] --> Demand[Count complete matching routes]
    Search --> Demand
    Demand --> File[Local road studies]
    File --> Filter[Terrain and structure checks]
    Geography[Taza 3D map files] --> Filter
    Filter --> Ideas[Rank ideas by selected objective]
    Ideas --> Overlay[Existing route and hypothetical link]
    Share[Assumed share switching] --> Distance[Illustrative total distance]
    Ideas --> Distance
    Trips --> Arrivals[Estimated arrival times]
    Arrivals --> Pair[Paired corridor simulation]
    Ideas -->|Selected idea with matches| Pair
    Share --> Pair
    Pair --> Effect[Travel time and queues with and without the link]
    Frame[Fresh simulator readings] --> Now[Current queue and timing advice]
    Now --> Review[Optional signal timing comparison on host]
```

## Reproducing a catalogue

Generate Taza's SUMO network and an hour of seeded routes starting at 08:00 with the existing city workflow.
The catalogue requires `taza.net.xml`, `smart_junctions.json` and an explicit routed demand file. The arrival generator
also reads `signal_groups.json` and expects the route file at the path shown below. Run from the workspace root.

```powershell
uv run python tools/maps/road_studies.py --city artifacts/city/taza --routes artifacts/city/taza/run3-h08-09/h08.rou.xml
uv run python tools/maps/road_experiment.py
uv run pytest tools/maps/test_road_studies.py tests/test_road_demand.py
```

The [generator](../../tools/maps/road_studies.py) writes the [catalogue](../../apps/command-center/public/taza/road-studies.json).
The [arrival generator](../../tools/maps/road_experiment.py) then derives a separate file for the
[morning traffic test](../product/ROAD_EXPERIMENT.md). Rebuild both from the same network and demand whenever
either input changes. Source attribution follows the Taza [map](../../simulations/cities/README.md)
and [terrain](../../tools/maps/terrain.md). Raw routes remain local. Command checks the city ID, endpoints,
junction coordinates and trip counts. These checks cannot detect every possible change to the source network.

* Consider endpoint nodes 65–550 m from a monitored junction. Exclude pairs directly connected in either direction.
  Use Dijkstra search over incoming edges so that passenger turn restrictions apply. Keep loop-free shortest
  paths up to 1,600 m through the selected signal. Distances follow road geometry including junction centres.
* Require a straight link 35–1,000 m long, at least 25 m from the target junction, at least 20 m shorter and
  at least 5% shorter. These thresholds define this exploratory search. They are not engineering design requirements.
* Count a scheduled vehicle once if the complete ordered sequence of existing edges occurs consecutively in its
  itinerary. Zero matches in one hour provides weak evidence. Routes in demand data can differ from actual journeys,
  especially after a closure or rerouting. Trips may match several proposals, so never add counts across ideas.
* Keep at most 30 varied links per incoming approach. The supplied sample has 2,400 scheduled trips and 425 links
  across 15 of 17 approaches. 191 links have at least one matching trip. Display lines simplify individual road bends
  within 1 m. Metrics use the original route lengths.
* At view time, flag mapped footprints and bridge or tunnel lines touching a 4 m radius around the proposed
  centreline. Estimate peak absolute grade along the smoothed 30 m terrain mesh and signed height change from A to B.
  Ground grade is an initial screening measure. A 10% flag is a display heuristic. Land title, rights of way,
  drainage, railway crossings, other conflict points and engineered grades are unverified.
* Prefer a link with matching trips and no mapped conflicts. Rank steep links after gentler ones. Rank links
  with conflicts next, by fewer mapped structures, and zero matches last. Break ties with the selected objective,
  then trip count, individual distance difference and ID. Show at most three ideas with distinct junction and approach pairs.
* Calculate switched trips as the nearest whole number to matched trips times the selected share. Multiply by the
  A–B distance difference for a modeled total distance change. The default 50% is an editable assumption.
* For a selected idea with matches, compare two browser simulations using the same scheduled traffic. Only the
  second diverts the selected share around a fixed signal. Both include other arrivals at the downstream merge.
  Report the modeled change in travel time and queue effects separately from the catalogue ranking. This lets
  staff test whether time saved at the light could be lost at the merge.

## Consequences

This offline planning aid leaves the SUMO graph and the QNX controller session unchanged. One approach and one
merge cannot capture spillback, route choice or induced demand. Assessing wider effects would require paired
runs on a revised network with modeled junctions and turns, equal travel demand, rerouting and independent review.
The separate host timing comparison tests signal plans only.
