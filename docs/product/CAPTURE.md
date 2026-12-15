# Recording a 3D Taza demonstration

The recorder produces a silent 1280 × 720 clip of the [3D city](COMMAND.md) with English captions
for the simulated traffic and the RN29 × Rue Anoual junction. It uses the browser's local canvas
and video APIs. It captures no desktop, browser chrome, control panels, microphone or camera.
The recorder makes no network requests. The city uses its existing simulation feed.

## Capture a clip

1. Open the 3D map in a landscape window, ideally at least 1280 × 720. Start a simulation and
   confirm that RN29 is reporting the intended source. A QNX source label relies on the gateway.
2. Centre the action in the middle of the map. The recorder crops to 16:9 and places the
   simulation clock above the scene and the RN29 readings below it.
3. Start recording and keep this tab visible. Stop when the scene is complete. Leaving 3D,
   hiding the document or reaching 160 seconds ends capture automatically.
4. Download the clip before starting another recording, discarding it or reloading the page.
   Each clip lives in browser memory. The recorder prefers MP4 and falls back to WebM. Actual
   frame rate and codec depend on the browser, GPU and host load.
5. Check framing, source labels and playback before editing. When combining with phone footage,
   keep the attribution footer visible. Add narration separately. The clip has no audio track.

```mermaid
flowchart LR
    T[Rendered Three.js city] --> C[Local 16 by 9 canvas]
    L[Projected map labels] --> C
    F[Latest simulated city frame] --> R[RN29 readings and source]
    R --> C
    C --> E[MediaRecorder up to 20 fps]
    E --> B[In-memory MP4 or WebM]
    B --> D[Operator download]
```

## Reading the evidence

* The junction readout stays on RN29 even if the camera follows another road. The lamps use
  the actual SUMO link states and mapped heads. Unknown states remain unknown. The alert total
  combines RN29 controller and display monitor violations in the current simulation run.
* An ambulance request, acceptance and release are distinct events. Priority refers to the
  selected trip's current route at RN29. Closure counts cover the whole city. The overlay uses
  the latest telemetry while the map interpolates vehicle motion between observations.
* Five seconds without a new simulation time marks the feed stale and removes current readings.
  The recorder cannot prove hard real-time performance, emergency time savings or field safety.
  Use [target evidence](../qnx/QNX_VALIDATION.md) for QNX execution claims. Encoding adds host
  load, so retain timing and monitor evidence for the run shown.

The footer credits OpenStreetMap contributors, Overture Maps, Microsoft Global ML Building
Footprints and the bundled Copernicus elevation data. See [NOTICE](../../NOTICE) for sources
and licence references.
