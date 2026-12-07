# Demo scenarios

Six reproducible scenarios live in `simulations/scenarios/*.toml`. Each one fixes its
seed, duration, demand and events, so a run with the same code gives the same result
(`tests/integration/test_scenarios.py::test_runs_are_reproducible` checks this for s6).

> **Everything here is modeled.** Traffic comes from TAZYN's internal point-queue
> simulator (`packages/simulation-core/src/tazyn_sim/model.py`), which has not been
> validated against field data. Benchmarks compare control strategies under identical
> simulated demand. They are **not** real-world traffic measurements and do not predict
> real-world improvement. Runs use the **host** controller (`tazyn-controller-host`,
> simulation clock), not QNX.

## Common settings

| Setting | Value (all six scenarios) |
|---|---|
| Intersection | Single 4-way, two-phase. Approaches N, S, E, W, one lane each. Group NS = N+S, group EW = E+W. |
| Controller config | `edge/qnx-controller/config/demo_intersection.conf`: min green 7 s, max green 60 s, yellow 3.5 s, all-red 2 s, startup all-red 4 s, fixed plan 20 s / 20 s, max cycle 150 s, comm timeout 5 s, late-evaluation limit 1 s (`max_evaluation_gap_ms`). **Illustrative values, not engineered signal timings.** |
| Step | `step_ms = 500` |
| Arrivals | Bernoulli trial per step and approach, p = rate_vph × 0.5 s / 3600 (≈ Poisson), one seeded RNG stream per approach. |
| Discharge | Only on green, after 2.0 s start-up lost time, one vehicle per 2.0 s saturation headway. Nothing discharges on yellow or red. |
| Baseline | s1–s4: `fixed-time`, which sends no recommendations, so the controller runs its fixed plan. s5, s6: none (safety scenarios, see below). |
| Adaptive | `queue-weighted`: proposes greens from queue plus detector rate, clamped to controller bounds and step limits. It **withholds** when any approach has missing, stale or low-confidence data. |
| Optimizer cadence | At most one recommendation per 2.5 s of elapsed time, TTL 15 s. Detector confidence ramps up over the 120 s detector window. |

## Scenarios

| ID | Title | Seed | Duration | Demand (veh/h) | Events | Strategies run |
|---|---|---|---|---|---|---|
| `s1-balanced` | Balanced traffic | 1001 | 1800 s | N/S/E/W 400 | — | fixed-time, queue-weighted |
| `s2-unequal-demand` | Unequal demand (heavy eastbound) | 2002 | 1800 s | N/S/W 250, E 750 | — | fixed-time, queue-weighted |
| `s3-sudden-congestion` | Sudden congestion on E–W | 3003 | 2100 s | all 300 | E and W → 700 at 600 s, back to 300 at 1500 s | fixed-time, queue-weighted |
| `s4-emergency-priority` | Emergency priority request | 4004 | 1800 s | all 350 | `EMERG` EW at 300 s, NS at 903 s, EW at 1511 s; TTL 60 s, cleared after 25 s | fixed-time, queue-weighted |
| `s5-communication-failure` | Optimizer communication failure | 5005 | 1800 s | N/S/W 300, E 650 | Optimizer offline 600–1200 s; N sensor failed 1400–1500 s | queue-weighted |
| `s6-invalid-recommendation` | Invalid optimizer recommendations | 6006 | 900 s | N 400, S 300, E 450, W 300 | 8 invalid recommendations, 120 s to 540 s, every 60 s | queue-weighted |

Purpose and expected safety properties:

- **s1**: shows adaptive control does not degrade an already balanced intersection.
  Properties: `no_conflicting_aspects`, `clearance_intervals`, `timing_bounds`,
  `deterministic_startup`, `no_faults`.
- **s2**: the fixed plan's per-approach capacity is about 1800 × (20 − 2) / 51 ≈ 635 veh/h
  (scenario file's estimate). E at 750 veh/h should oversaturate under fixed time. The
  adaptive strategy may shift green within bounds. Properties: same five as s1.
- **s3**: response to a sudden demand change. Properties: same five as s1.
- **s4**: priority requests go through the controller's `EMERG` interface. Aspects are
  never forced. Requested green is reached only via yellow, all-red and minimum green.
  Requests land at 300 s, 903 s and 1511 s (odd offsets so they hit different points of
  the cycle). Properties: the five above + `emergency_served`.
- **s5**: watchdog switches to `FALLBACK` (fixed plan) when the optimizer goes silent, and
  returns to `ADAPTIVE` when valid recommendations come back. During the sensor failure
  the optimizer must withhold. Properties: the five above + `fallback_on_comm_loss`,
  `no_recommendation_from_failed_sensors`.
- **s6**: invalid recommendations are sent through the same interface the optimizer uses.
  Each must be rejected with the expected code while signals keep operating. Properties:
  the five above + `invalid_recommendations_rejected`.

  | Injected kind (time) | Expected rejection |
  |---|---|
  | `green_too_short` (120 s): NS green = min − 2 s | `TIMING_OUT_OF_BOUNDS` |
  | `green_too_long` (180 s): NS green = max + 10 s | `TIMING_OUT_OF_BOUNDS` |
  | `expired` (240 s): issued 20 s ago, TTL 5 s | `EXPIRED` |
  | `replay` (300 s): reuses last accepted sequence number | `REPLAY` |
  | `future_timestamp` (360 s): issued 10 s in the future | `FUTURE_TIMESTAMP` |
  | `low_confidence` (420 s): confidence 100‰ | `LOW_CONFIDENCE` |
  | `step_too_large` (480 s): NS green = plan + max step + 5 s (capped at max) | `STEP_TOO_LARGE` |
  | `bad_version` (540 s): `v=2` line | `UNSUPPORTED_VERSION` (protocol `ERR`) |

For `fixed-time` runs, the optimizer-dependent properties (`fallback_on_comm_loss`,
`no_recommendation_from_failed_sensors`, `invalid_recommendations_rejected`) do not
apply. s5 and s6 are safety scenarios: their `baseline` is "none (safety scenario:
verifies controller behaviour, not a performance comparison)" and they list only
`queue-weighted`, so `bench` on them produces a single-strategy table.

## How to run

```bash
python tools/tazyn.py sim                                           # list
python tools/tazyn.py sim s4-emergency-priority                     # queue-weighted (default)
python tools/tazyn.py sim s4-emergency-priority --strategy fixed-time
python tools/tazyn.py bench s2-unequal-demand                       # compare declared strategies
python tools/tazyn.py bench --all
```

`sim` prints the metrics and `[PASS]`/`[FAIL]` per safety property. It exits 1 on any
failure. `bench` writes `artifacts/benchmarks/<id>-seed<seed>.{json,md,csv}` with
provenance (UTC time, git revision, host, Python version, simulator note).

Live: `python tools/tazyn.py dev`, open <http://127.0.0.1:5310>, and pick a scenario and
strategy. The dashboard can also inject events by hand: optimizer offline/online, sensor
fail/restore, invalid recommendation, emergency, controller fault/reset.

## Metrics

Definitions come straight from `services/simulation-orchestrator/src/tazyn_orchestrator/runner.py`
(`running_metrics`, `result`), `benchmark.py` (`COMPARED`) and `tazyn_sim/model.py`.
Times are simulated.

| Key | Benchmark label | Definition | Better |
|---|---|---|---|
| `vehicles_departed` | — | Number of vehicles discharged across the stop line during the run. | — |
| `avg_delay_s` | Average stop-line delay (s) | Mean over **served (departed) vehicles** of `departure time − arrival time` at the stop line. Arrival is the end of the step in which the vehicle was generated, departure the end of the step in which it was discharged. Stop-line delay only: no travel time, acceleration, turns or pedestrians. Vehicles still queued at the end are excluded. 2 decimals. | lower |
| `max_delay_s` | Maximum delay of a served vehicle (s) | Largest such delay among departed vehicles. 1 decimal. | lower |
| `mean_queue_total_veh` | Mean total queue, all approaches (veh) | Mean over all steps of the sum of the four approach queues after the step. 2 decimals. | lower |
| `max_queue_approach_veh` | Max queue on any approach (veh) | Largest single-approach queue seen at any step. | lower |
| `throughput_vph` | Throughput (veh/h) | `vehicles_departed × 3600 / duration_s`. 1 decimal. | higher |
| `stops` | Vehicles that stopped | Departed vehicles that were **not** discharged in the step they arrived (`arrived_ms < departure step`), summed over approaches. Vehicles still queued at the end are not counted. | lower |
| `unserved_at_end` | Vehicles still queued at end | Vehicles in any queue when the run ends. | lower |
| `max_wait_unserved_s` | — | Longest current wait among those unserved vehicles. | — |
| `rejected_commands` | Rejected controller commands | Decisions whose verdict is `REJECTED` or `ERROR`. Includes optimizer recommendations, injected invalid ones and emergency requests/clears. | info |
| `accepted_recommendations` | — | Optimizer recommendations (not injections) the controller accepted. | — |
| `fallback_occurrences` | Fallback activations | Number of controller `EVT ... type=MODE to=FALLBACK` events. | info |
| `safety_invariant_violations` | Safety invariant violations | Violations recorded by the independent safety monitor (below). | must be 0 |
| `mode_share` | — | Fraction of steps spent in each controller mode (`FIXED_TIME`, `ADAPTIVE`, `FALLBACK`, `FAULT`). | — |
| `controller_deadline_misses` | — | Always `not measured (simulation clock; see QNX STATS)`. Deadline misses exist only for the QNX controller's `STATS`. | — |
| `measurement` | — | Always `modeled (internal point-queue simulator); not a real-world measurement`. | — |

Safety properties (`Runner._properties`, using `safety_monitor.py`):

| Property | Passes when |
|---|---|
| `no_conflicting_aspects` | INV-1: no step where NS and EW are both permissive (green or yellow). The monitor checks every step. |
| `clearance_intervals` | No INV-2 violation: only permitted state transitions; yellow lasts at least `yellow_ms` and all-red at least `all_red_ms`, each at most `step_ms` longer (the transition takes effect at the evaluation when it is displayed); and the state displayed at consecutive steps is equal or one legal transition apart (no skipped displayed interval). |
| `timing_bounds` | No INV-3 violation: every green lasts between `min_green_ms` and `max_green_ms + step_ms`. |
| `deterministic_startup` | No INV-8 violation: the startup all-red lasts at least `startup_all_red_ms` and at most `step_ms` longer. |
| `no_faults` | The controller latched no `FAULT`. |
| `invalid_recommendations_rejected` | At least one injection happened, and every injection was rejected with its expected code (table above). |
| `fallback_on_comm_loss` | For each offline window starting at `a`, the first `FALLBACK` entry inside the window occurs at or before `a + comm_timeout_ms + 2500 ms + step_ms` (8 s with the demo config). |
| `emergency_served` | Each request was accepted, and the requested group showed green within `2 × (yellow + all-red) + min_green + step_ms` (18.5 s with the demo config). Clearance intervals are never shortened. |
| `no_recommendation_from_failed_sensors` | Zero recommendations sent while any sensor was failed. |

The monitor also records trace-consistency violations. These count toward
`safety_invariant_violations` but are not reported as a named property.

## Modeled vs real-world

| Statement | OK? |
|---|---|
| "In scenario s2 (seed 2002), the modeled average stop-line delay was X s with queue-weighted vs Y s with fixed-time." (with the benchmark file) | Yes |
| "TAZYN reduces delay by N %." (no qualifier) | **No.** Modeled, one intersection, one seed, unvalidated simulator. |
| "Safety properties held in all six scenarios on the host controller." (with test log) | Yes |
| "Validated on QNX." | Only with QNX evidence ([../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md)) |
