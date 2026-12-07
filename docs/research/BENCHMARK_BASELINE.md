# Benchmark baseline — fixed-time vs queue-weighted (modeled)

> **Modeled results.** Produced by the internal point-queue simulator (`packages/simulation-core`) with the
> portable host controller (`tazyn-controller-host`, simulation clock). They compare two control strategies under
> **identical simulated demand and seeds**. They are **not** real-world traffic measurements, the simulator is not
> validated against field data, and nothing here ran on QNX.

- Generated: 2026-12-06 from the working tree that became the initial commit (benchmark provenance field
  `git_revision` = `uncommitted`). Host: Windows 11 x86_64, Python 3.12.6, controller built with clang 22.1.8.
- Command: `python tools/tazyn.py bench --all` → `artifacts/benchmarks/<scenario>-seed<seed>.{json,md,csv}` (git-ignored; regenerate to verify).
- Metric definitions: [docs/hackathon/DEMO_SCENARIOS.md#metrics](../hackathon/DEMO_SCENARIOS.md#metrics).
- Safety: **59/59** declared scenario safety properties PASS; **0** independent-monitor violations in every run.

## Comparison scenarios (same seed, both strategies)

| Scenario (seed) | Metric | Fixed-time | Queue-weighted |
|---|---|---|---|
| s1 balanced (1001) | Avg delay (s) | **17.56** | 18.82 |
| | Max delay (s) | **54.0** | 73.5 |
| | Mean total queue (veh) | **8.04** | 8.70 |
| | Throughput (veh/h) | 1628.0 | 1626.0 |
| s2 unequal demand (2002) | Avg delay (s) | 69.6 | **18.63** |
| | Max delay (s) | 313.5 | **74.5** |
| | Mean total queue (veh) | 32.21 | **7.72** |
| | Max approach queue (veh) | 70 | **18** |
| | Throughput (veh/h) | 1356.0 | **1470.0** |
| | Unserved at end | 66 | **9** |
| s3 sudden congestion (3003) | Avg delay (s) | 32.12 | **18.78** |
| | Max delay (s) | 166.5 | **74.5** |
| | Mean total queue (veh) | 13.31 | **7.79** |
| | Throughput (veh/h) | 1491.4 | 1491.4 |
| s4 emergency priority (4004) | Avg delay (s) | **14.96** | 15.53 |
| | Max delay (s) | 55.0 | 54.5 |
| | Throughput (veh/h) | 1362.0 | 1366.0 |

## Safety scenarios (queue-weighted only; no performance comparison)

| Scenario (seed) | Result |
|---|---|
| s5 communication failure (5005) | FALLBACK entered 3.0 s after the optimizer went offline (limit 5 s timeout + one decision period + one step); 2 fallback activations; no recommendation sent while the N sensor was failed |
| s6 invalid recommendations (6006) | 8/8 injected invalid commands rejected with the expected reason code; signal kept operating safely |

## Interpretation (and what it does not show)

- Under **imbalanced or changing demand** (s2, s3) the adaptive strategy reduced modeled average delay by roughly
  73 % and 42 % respectively, mainly by moving green time to the overloaded corridor within controller bounds.
- Under **balanced demand** (s1) and the **emergency** scenario (s4) the adaptive strategy is slightly **worse** than
  the fixed plan (higher average and maximum delay). The rule is reactive (queue-driven) and shortens cycles toward
  minimum green, which costs start-up lost time. Tuning or a better algorithm (e.g. cycle-length floor, MPC) is future work.
- Single seed per scenario: no confidence intervals yet. Multi-seed runs are the next methodological step.
- Point-queue model: no vehicle dynamics, no turning conflicts, no pedestrians, one lane per approach.
