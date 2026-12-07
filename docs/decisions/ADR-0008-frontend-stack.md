# ADR-0008: Frontend stack

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

TAZYN Command (`apps/command-center`) is an operations-style dashboard for one simulated
intersection: live signal state, queues, optimizer decisions, safety and audit events, fault
injection controls and benchmark comparison. It must show provenance on every view, be accessible
(colour never the only signal, keyboard-usable tabs) and run locally against the API.

The MVP has a single synthetic intersection without geographic data.

## Decision

| Concern | Choice (from `package.json`) |
|---|---|
| UI library | React 19 (`react`, `react-dom`) |
| Language | TypeScript (~5.9) |
| Build/dev server | Vite, dev server on `127.0.0.1:5310` (`strictPort`), proxying `/api` and `/ws` to `127.0.0.1:8000` |
| Styling | Tailwind CSS 4 via `@tailwindcss/vite` |
| Accessible primitives | Radix UI, currently only `@radix-ui/react-tabs` for the five tabs |
| Tests | Vitest with jsdom and Testing Library |
| Lint | ESLint with `typescript-eslint` and `eslint-plugin-react-hooks` |

Visualisations (intersection view, queue history) are hand-written SVG in React components; no
charting library.

**Deferred**: MapLibre (maps) and Three.js (3D). The MVP has one synthetic intersection with no
geodata, so a map or 3D scene would add dependencies and imply a geographic realism the data does
not have. They will be reconsidered when real geometry (PostGIS, [ADR-0007](ADR-0007-python-fastapi-modular-monolith.md))
or multi-intersection scenarios exist.

## Consequences

- Small dependency set: three runtime dependencies.
- The telemetry type `Frame` in `src/lib/types.ts` is hand-maintained and must be changed together
  with `Runner.frame()`; there is no code generation from the Python side.
- `ProvenanceBanner` is rendered on every view; the footer states the system is a prototype, not
  certified, and must never be connected to public traffic signals.
- No routing library: tabs are deep-linkable via URL hash (`#twin`, `#safety`, ...).

## Alternatives considered

- **Next.js or another SSR framework**: no server rendering need for a local dashboard; would add a
  second server next to the API.
- **Component suites (MUI, Ant Design)**: heavier and opinionated styling; Radix primitives plus
  Tailwind keep control of a restrained control-room look.
- **MapLibre / Three.js now**: deferred for the reasons above.
