# ADR-0017 · Render Taza in 3D from bundled geography

- **Status** Proposed
- **Date** 2026-12-13

## Context

[ADR-0008](ADR-0008-frontend-stack.md) deferred mapping libraries until geographic data was available.
The [Taza city twin](ADR-0010-city-twin-sumo-osm.md) now supplies a street network and simulated trips.
Operators need to explore hills, crossings and traffic on a machine that may have no internet connection.

## Decision

Open the [Live map](../product/COMMAND.md) in 3D. MapLibre GL JS handles pan, zoom, bearing and pitch with
an empty local style. Three.js renders the city and traffic. Keep **2.5D** and **Flat** available through
the canvas renderer, including a manual fallback if the 3D view fails.

The [geography loader](../../apps/command-center/src/lib/geo/height.ts) checks Taza's network bounds
and offset before using bundled assets. In the scene, X is east, Y is elevation and Z points south.
The terrain mesh and height sampler share the same southwest-to-northeast diagonal in each cell.
Roads and vehicles use the same visual ramp estimates near tagged crossings. The renderer caches the
city's color and depth so moving vehicles can pass behind buildings while the camera stays still.

The [roadside camera](../../apps/command-center/src/lib/geo/roadside.ts) uses the same displayed
vehicle positions as the fleet. It stays level across the road while the vehicle pitches and rolls
on a plane fitted to wheel contact heights. Asphalt, lane paint and wheel probes share a vertical
offset. Curbs and road shading give a reference for changes in grade at normal scale.

The cached background becomes invalid when the camera follows a car. In that view the renderer
draws a [local neighborhood](../../apps/command-center/src/lib/geo/roadsideScene.ts) directly,
reusing the terrain and nearby tree instances. Foreground buildings and trees are clipped for
visibility. Street furniture and labels drawn in the normal map overlay are hidden in this view.

Both renderers consume the existing city stream and share the same vehicle playback logic.
[ADR-0018](ADR-0018-taza-road-grades.md) supersedes the original display-only use of terrain.
SUMO now uses lane elevations derived independently from the same grid. Building outlines and
estimated crossing ramps remain visual details.

## Consequences

- Local rendering needs no tile credentials. The 3D view requires WebGL and additional GPU memory.
- The app ships [terrain](../../tools/maps/terrain.md), [building outlines](../../tools/maps/buildings.md)
  and [crossing geometry](../../tools/maps/crossings.py) under their respective data terms.
  Regenerate and validate them together when the SUMO projection or city extent changes.
- The scene illustrates surface relief and estimated building heights. It cannot establish clearance,
  traffic demand or field conditions.

## Alternatives considered

- Hosted map tiles add a runtime network dependency.
- A fixed oblique canvas alone cannot show perspective changes or how hills obstruct a view.
