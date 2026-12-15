# ADR-0023 — Static public demonstration

**Implemented · 2026-12-15**

## Context

Visitors need to explore a city map, see a real QNX lab trace and compare proposed routes on a shared web host. The operator API and gateway have no authentication. The developer dashboard includes controls for experiments and physical tabletop hardware.

## Decision

Build a separate visitor entry with Vite. An isolated SUMO session with five host controllers supplies vehicle positions, signal readings and modeled parking. Only the emergency replay panel uses the E11c recording. Each panel identifies its source. The AI explanation summarizes an existing local analysis. A browser can change playback and run a local route comparison. A compiled, silent tabletop video is available on demand.

Serve a fixed list of files from a versioned directory using a dedicated HTTPS virtual host. Keep simulation, model inference, control endpoints, operator sessions, live device connections and development servers off the public host.

## Consequences

Visitors can see the same scenarios without competing for control of a shared session. Changing traffic or the recorded evidence requires a fresh export. The trade-off is that dispatch, open-ended AI prompts and live data are unavailable. The local dashboard keeps its existing behavior.

See [export and verification](../hackathon/PUBLIC_DEMO.md).
