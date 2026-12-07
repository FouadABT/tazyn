---
name: traffic-scenario
description: Create or modify a reproducible TAZYN traffic scenario (simulations/scenarios/*.toml) and verify it loads, runs and satisfies its declared safety properties. Use when asked to add a scenario, demand pattern, fault event or emergency case.
argument-hint: "<scenario-id> [short description]"
allowed-tools: Read Grep Glob Write Edit Bash(uv run *) Bash(python tools/tazyn.py *)
---
# Traffic scenario

**Trigger:** new or changed scenario. **Scope:** simulations/scenarios/ and docs/hackathon/DEMO_SCENARIOS.md.

## Inputs
- Scenario id and intent from `$ARGUMENTS`.

## Steps
1. Copy the closest existing scenario (s1..s6) as a template. Required keys: id, title, description (with arrival assumptions), seed (unique), duration_s, step_ms, controller_config, baseline, strategies, [traffic] with arrival_rate_vph for N,S,E,W (0..1800), [expect] safety + metrics.
2. Events allowed: demand_change, optimizer_offline (at_s, end_s), sensor_failure (at_s, end_s, approach), invalid_recommendation (kind), emergency (group, ttl_s, clear_after_s). Validation: packages/simulation-core/src/tazyn_sim/scenario.py.
3. Declare every safety property that must hold (no_conflicting_aspects, clearance_intervals, timing_bounds, no_faults, plus event-specific ones).
4. Run `uv run python -m tazyn_orchestrator run <id> --strategy queue-weighted` and the fixed-time baseline.
5. Run it twice and confirm identical metrics (reproducibility).
6. Add a row to docs/hackathon/DEMO_SCENARIOS.md.

## Output
The TOML file, both run summaries (metrics + PASS/FAIL per property) and the documentation row. Label all metrics as modeled.
