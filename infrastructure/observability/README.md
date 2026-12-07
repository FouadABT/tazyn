# observability

Implemented:
- **Controller audit trail** — every transition, mode change, accepted/rejected command, watchdog, fault and late
  evaluation is an `EVT` line (wire protocol v1) with controller time; losses are counted (`dropped=` in `STATE`).
- **Structured API logs** — JSON lines with UTC timestamps (`python -m tazyn_api`).
- **Timing statistics** — `STATS` command: wake-up lateness histogram and deadline misses of the realtime loop
  (host realtime mode and QNX front-end).

Planned: OpenTelemetry tracing around orchestrator steps and API requests (OTLP exporter, off by default), and
correlation IDs from recommendation `id` through controller `ACK`/`EVT`. No collector is required for the MVP.
