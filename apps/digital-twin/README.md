# TAZYN Twin — digital twin (placeholder)

**Status: not implemented as a separate app.** The MVP digital-twin view lives in TAZYN Command
(`apps/command-center/src/views/DigitalTwin.tsx`): an SVG rendering of the single simulated intersection with
per-approach queues, departing vehicles and live signal aspects, driven by the telemetry WebSocket.

A standalone twin becomes worthwhile when there is (a) real geometry/geodata (MapLibre) or (b) multi-intersection
corridors where 3D context (Three.js) materially helps. See ADR-0008 and [FUTURE_MODULES](../../docs/product/FUTURE_MODULES.md).
