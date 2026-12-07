# benchmarks

Benchmark outputs are generated, not committed: `python tools/tazyn.py bench --all` writes
`artifacts/benchmarks/<scenario>-seed<seed>.{json,md,csv}` with provenance (UTC time, git revision, host).
The reviewed baseline summary is in [docs/research/BENCHMARK_BASELINE.md](../../docs/research/BENCHMARK_BASELINE.md).
