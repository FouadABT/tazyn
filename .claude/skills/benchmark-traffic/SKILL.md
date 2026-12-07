---
name: benchmark-traffic
description: Run fixed-time vs adaptive benchmarks on identical scenarios and seeds, and produce a provenance-stamped comparison. Use when asked about performance, delay, queues, throughput or improvement claims.
argument-hint: "[scenario-id | --all]"
allowed-tools: Read Grep Glob Bash(python tools/tazyn.py *) Bash(uv run *) Bash(git rev-parse *)
---
# Benchmark traffic strategies

**Trigger:** any performance question or claim. **Scope:** simulations/scenarios, artifacts/benchmarks.

## Inputs
- `$ARGUMENTS`: one scenario id or `--all` (default `--all`).

## Steps
1. Make sure the tree state is known: `git rev-parse --short HEAD` and `git status --short` (note uncommitted changes in the report).
2. Run `python tools/tazyn.py bench $ARGUMENTS`. Outputs: artifacts/benchmarks/<scenario>-seed<seed>.{json,md,csv}.
3. Read the .md files. Report every metric for every strategy, including regressions (e.g. balanced demand).
4. Confirm all safety properties PASS and safety_invariant_violations == 0; any failure invalidates the comparison.

## Output
A table per scenario (metric, fixed-time, queue-weighted, better) and a one-paragraph interpretation that says these are MODELED results from the internal point-queue simulator, not real-world measurements, with git revision and host. Never extrapolate to real intersections.
