# simulation-orchestrator

Runs a scenario end to end: simulator → optimizer → controller (wire protocol) → independent safety monitor →
metrics. Also benchmarks strategies on identical seeds.

```bash
uv run python -m tazyn_orchestrator list
uv run python -m tazyn_orchestrator run s2-unequal-demand --strategy queue-weighted
uv run python -m tazyn_orchestrator bench --all     # -> artifacts/benchmarks/
```
