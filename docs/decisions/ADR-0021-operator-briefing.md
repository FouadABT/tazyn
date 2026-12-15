# ADR-0021 — Junction briefing and timed observations in Command

**Proposed · 2026-12-14** · Extends [ADR-0020](ADR-0020-realtime-city-polling.md).

## Context

Operators need to identify a junction, decide whether to change advice and observe what happened
without losing the map. A posted command can be queued, rejected, delayed or overtaken by a different
run. Arrival, signal priority and priority release are separate events. Queue changes alone cannot
establish that a signal plan saved time.

## Decision

```mermaid
flowchart TD
  F[Live simulated city] --> B[Briefing and queue history]
  B --> R[Review one junction]
  R --> A[Read-only assistant]
  R --> W[Observe current plan]
  R -->|Operator approves| O[Pause or resume optimizer advice]
  O --> C[Wait for later matching city report]
  C --> W
  W --> T[Compare two 60 s queue windows]
  T --> L[Optional separate host comparison]
  B -->|Operator dispatches| E[Simulated ambulance]
  E --> P[Request priority]
  P --> Q[Controller validates and decides]
  Q --> F
  E --> D[Incident route review]
  D -->|Operator approves detour| E
```

The live map uses existing APIs. All changes to signal aspects remain the responsibility of the
controller. A role preview controls which actions appear and does not authenticate a person.
The queue model, assistant and chart have no actuation path. Advice changes and dispatch
are explicit simulation actions. Route changes keep their existing approval and validation path.

* Rank currently nonempty queues by recent mean where enough observations exist. Keep a suggestion
  stable for 30 simulated seconds. Opening review fixes the junction. Latest readings continue to change.
  Nearby grades use the vehicle slopes on the simulated map. Proximity does not establish a cause.
* The optional in-browser nearest-neighbor forecast uses up to 60 consecutive five-second samples.
  Find the three closest earlier sequences of four queue counts by squared distance. Predict the
  rounded mean count 30 seconds later. Training uses only outcomes already known at each forecast
  origin. Require 18 earlier examples and 12 or more chronological evaluation points (44 total
  samples minimum). Withhold unless mean absolute error improves by at least 0.25 vehicles over
  predicting no change. Overlapping checks are descriptive. They cannot quantify confidence.
  Where available a separate one-minute linear projection is labeled as a conditional trend.
* Save the 30-second prediction when starting a passive observation. Score only the exact future
  detector timestamp. A plan change does not reuse a prediction made for an unchanged plan.
  The one-minute review uses twelve evenly spaced readings per window. Show incomplete data,
  disruptions and controller findings. Preserve completed observations across view changes
  in this browser tab until dismissed, replaced, reloaded or a new run begins.
* Start measuring an advice change only after the reported state matches on a later simulation
  tick. Do not infer watchdog mode from the acknowledgement. Expire pending requests and withhold
  actions on stale frames. Reopening a socket alone cannot refresh a retained frame.
* The dispatch endpoint returns a queued acknowledgement. Match a single new trip by junction and
  approach and pin its ID. An ambiguous match requires incident review. This heuristic cannot
  establish who dispatched a vehicle in a multi-operator race. Only a trip's own requests and
  events establish the timeline. The intervention and subsequent observation are for simulation only.

See [the operator walkthrough](../product/COMMAND.md) and [AI architecture](../architecture/INTELLIGENCE.md).
