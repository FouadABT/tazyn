# ADR-0005: Internal deterministic simulator now, SUMO via adapter later

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The MVP needs simulated traffic to drive the controller and to compare strategies. Requirements:
reproducible runs (same scenario file and seed give the same result on every platform), fast
headless execution in tests and benchmarks, no heavy external installation, and an honest
description of what the model can and cannot represent. Microscopic simulators such as SUMO are more
realistic but add installation, version and coupling complexity that the single-intersection MVP
does not need yet.

## Decision

1. Use the internal simulator `tazyn_sim` (`packages/simulation-core`), a documented point-queue
   model:
   - four single-lane approaches, `N`/`S` served by group `NS`, `E`/`W` by `EW`;
   - Bernoulli arrivals per step with `p = rate * dt / 3600`, one independent `random.Random` stream
     per approach seeded from `(seed, approach)`; exactly one draw per approach per step;
   - FIFO queue at the stop line; discharge only on green, after `startup_lost_time_s`, at one
     vehicle per `saturation_headway_s`; no discharge on yellow or red;
   - delay = departure time minus arrival time (stop-line delay only).
2. Scenarios are TOML files in `simulations/scenarios/` validated by `tazyn_sim.parse_scenario`
   (rates 0..1800 veh/h, headway 1..4 s, `step_ms` in {100, 250, 500, 1000}, known event types).
3. **No realism claims.** All outputs are labelled modeled; benchmark files state "not a real-world
   measurement" and "not validated against field data".
4. SUMO is planned behind an adapter that implements the same interface as `IntersectionModel`
   (`step(t_ms, aspects) -> StepOutput`, `set_rate`, `detector_rate_vph`, `waiting`). The internal
   model stays as the reference and test model; it is not replaced in place.

## Consequences

- Deterministic, fast runs make it possible to run six scenarios with two strategies in tests and to
  diff benchmark outputs between revisions.
- The model cannot show effects of vehicle dynamics, spillback, turning conflicts, pedestrians or
  multi-lane behaviour. Strategy comparisons are only meaningful relative to each other under this
  model. Regressions are reported, not hidden: in
  [`artifacts/benchmarks/s1-balanced-seed1001.md`](../../artifacts/benchmarks/s1-balanced-seed1001.md)
  (modeled, generated 2026-12-05, git revision `uncommitted`) `queue-weighted` has a higher average
  stop-line delay than `fixed-time` in the balanced scenario.
- Detector data is an idealised sliding-window count; sensor failure is modelled as missing data.
- The SUMO adapter does not exist; no code depends on SUMO.

## Alternatives considered

- **SUMO from the start** (via TraCI): more realistic, but adds an external installation, a
  stepping/coupling protocol and version management before the controller boundary was proven.
- **Analytical delay formulas only** (no per-vehicle simulation): cannot drive the controller step
  by step or exercise emergency and fault scenarios.
- **Commercial simulators**: licensing incompatible with an open Apache-2.0 repository and with
  reproducible public benchmarks.
