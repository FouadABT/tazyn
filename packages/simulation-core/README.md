# simulation-core (`tazyn_sim`)

Deterministic single-intersection **point-queue** simulator and TOML scenario loader. One RNG stream per approach,
seeded from (seed, approach); no wall-clock dependence. Not validated against field data — all outputs are *modeled*.
SUMO integration is planned behind the same model interface (ADR-0005).
