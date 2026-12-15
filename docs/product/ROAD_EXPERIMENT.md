# Test a road idea against the same morning traffic

Open **Live map → Roads** and select an idea with matching trips. **Morning traffic test** runs two small queue simulations in the browser. The existing route passes through a signal. In the second run, a chosen share of matching vehicles uses the proposed link. The live city and its controllers stay unchanged.

1. Set the switch share to **0%**. Both columns should agree.
2. Try **50%** and then **100%**. The share applies only to trips that follow the complete existing A–B path. It rounds to whole vehicles.
3. Change **Link speed** from 30 to 20 or 40 km/h. Try a **Merge gap at B** of 4 seconds instead of 2. A shorter route can take longer or leave other drivers waiting. Check both columns before drawing a conclusion.

**Travel time** is the total change across the same distinct vehicles at the approach and merge. It includes the change in A–B time for all matching trips plus the change in waiting for everyone else. A–B averages include the matching drivers who stayed on the original road. Each wait row sums vehicle time at one queue. Peak queue counts vehicles waiting at the same instant.

```mermaid
flowchart LR
  D[Same seeded departures] --> S[Approach queue at fixed light]
  D -->|Selected matches in second run| L[Proposed link]
  S -->|Trips continuing to B| B[Shared queue at B]
  L --> B
  D -->|Other arrivals at B| B
  S --> T[Paired travel time change]
  B --> T
```

## What the model assumes

The [generator](../../tools/maps/road_experiment.py) reads the same 2,400 scheduled SUMO departures as the [road catalogue](../decisions/ADR-0022-road-studies.md), 08:00–09:00, seed 2034. It estimates arrival times from each departure, directed road lengths including junction centres and edge speeds. A stable hash of study ID and trip ordinal orders eligible diversions. Raising the share keeps previous switchers. Each study stands alone.

The [model](../../apps/command-center/src/lib/roadExperiment.ts) uses tenths of a second and serves vehicles in arrival order, breaking ties by trip ordinal. Both cases start empty and drain past 09:00 as needed.

* The selected approach has one service queue. North–south green starts at second 0 and east–west at second 25.5 of a 51-second cycle. Each 20-second green loses the first 2 seconds. Departures are at least 2 seconds apart.
* The signal delay shifts downstream arrivals. Link users travel directly from A at the assumed constant speed. All traffic reaching B shares one merge with the selected gap in both cases. Each vehicle enters each queue at most once. For repeated visits, use the matched B or the first downstream visit.

This is a **modeled corridor estimate**. The input routes come from simulated demand. Actual driver choices, other junction delays, spillback, terrain effects on speed, induced demand and construction feasibility remain unknown. One morning cannot establish citywide benefits. No revised SUMO network or QNX controller is run here.

## Reproduce

With the local network, signal groups, road catalogue and `artifacts/city/taza/run3-h08-09/h08.rou.xml` present, run the following from the repository root. The first command regenerates only the separate [arrival file](../../apps/command-center/public/taza/road-experiment.json). The tests use the bundled files.

```sh
uv run python tools/maps/road_experiment.py
npm --prefix apps/command-center run test -- src/lib/roadExperiment.test.ts src/components/RoadExperiment.test.tsx --maxWorkers=1
```
