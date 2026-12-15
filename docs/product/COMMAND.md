# TAZYN Command · Taza mobility

Traffic operators open on **Live map** in **3D**. Explore Taza's hills and streets before starting a run. The local simulation supplies vehicle positions, speeds and signals for ordinary traffic and emergency trips. Traffic volumes are modeled. The map needs the local dashboard and city API, with no external tile service or map key.

**Overview** retains the incident view. With no active city, use **Play replay**, **Restart replay** or the time slider to inspect the [E11c recording](../qnx/evidence/2026-12-11_qnx-e11/E11c_ambulance_samples.jsonl). It contains signal and trip readings. Queue and parking measurements are unavailable in this trace.

## Explore the live map

- Search for a street, landmark, parking area or intersection. Select a street under **Street activity** to jump to it. The summary sorts the reported streets by vehicle count.
- Drag to pan and pinch or scroll to zoom. With the map focused, use the arrow keys, **+** and **−**. **Show whole city** fits the network and **Recenter on downtown** returns to the starting view.
- In **3D**, right-drag or use the rotation and tilt buttons to look around. **Face north** resets the compass. **Street level** looks along a nearby road. Select the elevation and tilt readout for controls, data credits and **Explore the RN29 bridge**. Use **Recenter on downtown** to return.
- **Show whole city** represents simulated vehicles as moving markers where the 3D models would be too small to see. Street activity pins snap the average vehicle position to the nearest segment of the named street.
- All views center two-way pavement using the forward SUMO edge and an assumed 3.2 m per reverse lane. This is approximate on bends and narrow lanes. The map preserves the simulator's vehicle and signal coordinates.
- Select a vehicle for its type and modeled speed. Select a road for lanes, simulated speed limit and estimated capacity. In 3D, selecting the ground also shows approximate surface elevation at that point. Zoom in for individual vehicles and signal heads.
- Choose **2.5D** for a fixed tilt or **Flat** for an overhead view. Both use a lighter canvas renderer with illustrative buildings and trees. If 3D graphics or the local geography files are unavailable, choose **Open 2.5D map**. All three views share the active simulation.
- **Layers** controls vehicle and road coloring, traffic lights, signs, landmarks, parking, estimated population, buildings and trees. Hide buildings and trees to see vehicles behind them.
- **Traffic details** opens traffic trends, signals, parking and sources. Expand the traffic summary first on compact screens. The simulation clock and speed controls stay on the map. **Stop** requires confirmation because ending a run affects everyone watching.

### Review a junction

1. Open **Live map → Briefing** and select **Review options**. The briefing highlights a queue to investigate. Choose another junction to review it instead. Read the latest count, recent trend and nearby vehicle grades together. Grades alone cannot explain a queue. **Traffic** shows street activity across Taza.
2. **Ask AI** opens a question about the selected junction. Read the local analysis and its source. A model request requires **Send** and an available provider. When no model is connected, the panel identifies the local rules it uses. The assistant cannot apply a change.
3. Choose **Observe for 60 seconds** to keep the current plan. Compare average queues over the preceding and following simulation minutes. You can leave the map and return during the observation. A refresh or new run clears this browser's observation. Missing data and monitor findings can interrupt the result. A change in queue size alone cannot establish the effect of a plan.
4. Where the browser has enough uninterrupted readings, the panel can also show a 30-second prediction from similar past queues. It must beat assuming no change in recent checks. The observation scores that prediction against the matching sample. A conditional one-minute trend is a separate estimate. See [how the forecasts are evaluated](../decisions/ADR-0021-operator-briefing.md).
5. To compare fixed and adaptive plans under matching demand, use **Test both plans separately**. The comparison runs on the host. It does not restore advice that you paused in the live city.

### Improve traffic and explore road ideas

Open **Ask AI → Improve traffic here** for a selected junction, or **Improve traffic in Taza** for a citywide starting point. The local answer records the simulation time, queue and busiest measured approach. When available it includes a one-minute mean and a 30-second forecast based on similar past queues. Check alerts and any emergency priority first. **Compare signal timing** opens the separate host lab. Use **Study roads here** to keep the same junction in focus.

Open **Live map → Roads** for the whole city. You can also choose **Suggest new roads** in the briefing, a junction review or Ask AI. This study uses a separate modeled morning so it can work without a running city or a conversational model.

1. Select a location and choose **Most trips** or **Most km saved**. The planner prioritizes matching demand and fewer mapped conflicts before applying the selected objective. Compare the available ideas. **See in 3D** recenters the study.
2. The solid blue line follows the existing route from A to B. The dashed purple line shows a hypothetical straight link between those endpoints. The lines sit above the terrain as annotations. Simulated vehicles remain on existing streets.
3. Check the matching trips, peak ground slope and nearby buildings. A match means that a scheduled route contains every segment of the blue path, in order. A short route with few matches may have little effect. A flagged alignment needs review.
4. For an idea with matching trips, set the switch slider to **0%**. In **Morning traffic test**, **Existing** and **With link** should agree. Now try **50%**. The slider changes both the distance estimate and which matching trips take the link in the second run.
5. Compare **Wait at light** with **Wait at B** and **Peak queue at B**. A shorter route can leave more people waiting at the merge. Try a slower **Link speed** or a longer **Merge gap at B**. Both runs use the same simulated departures and merge gap.

The [morning traffic test](ROAD_EXPERIMENT.md) models one approach and one merge. It cannot establish citywide benefits or construction feasibility. See the [screening method and limits](../decisions/ADR-0022-road-studies.md). Traffic and equipment are simulated.

### QNX and signals

In **Live map → Signals**, select a junction to see its signal groups, controller mode, checks and fallbacks. The crosshair locates it on the map. In an adaptive simulation an operator can choose **Review advice → Approve pausing advice** to test fallback at this junction. The observation waits for a later city report confirming the change. Check the actual mode under **Signals**. Advice stays paused until you choose **Approve resuming advice**. Only the controller decides the lights.

For a street-level demo, open **Briefing → Ambulance drill**. Select **RN29 × Anoual**, choose the approach and press **Send simulated ambulance** once. Wait for the new trip, then select **Follow in 3D**. Use **Behind** to see the road ahead or **Side** to see the vehicle tilt on hills. Follow the request, release and arrival on the trip timeline. **Incident details** opens that trip. If a detour needs review, inspect the proposal before approving it.

**QNX accepted** describes the request. The direction and colour alongside it come from the current signal report. An accepted request can still show red while the controller completes the previous phase. **Priority cleared** requires confirmation of the release. A controller link loss hides the last lamp in the banner. The follow camera never changes a route or a signal.

If a row shows **History**, select it. The panel distinguishes the current mode from cumulative findings. It separates the controller's own reported sequence from the signal durations the simulator displayed. Both monitors matter. The last alert includes the measured interval when available.

Read the two sources separately.

- **Junctions** uses the current city stream. Check the source on each row, including **Host** or **SUMO**. A **QNX** label comes from the gateway. If city updates stop, the panel hides live signal readings until updates resume.
- **QNX timing** uses the [optional lab observer](../qnx/QNX_QEMU.md#92-optional-qnx-timing). **Period** is the scheduled loop interval. **Max late** is the longest delay waking up. **Misses** counts wake-ups later than the displayed budget. The counters cover the controller process lifetime and can span several simulations.

The panel checks the timing API every four seconds. **Separate feed** shows the observation age. At 15 seconds the panel shows **Stale** and hides the counters. **Unavailable** means the selected junction lacks a usable reading. Neither state means zero misses. A fresh observation can exist while the city link is down. For target identity and test evidence use the [QNX validation records](../qnx/QNX_VALIDATION.md).

### What the 3D map can tell you

| Feature | Source and limits |
|---|---|
| Streets and crossings | The [OpenStreetMap network](../../simulations/cities/README.md) provides road geometry. The bundled extract contains 11 tagged bridge ways and two tunnel ways. Deck heights, depths, ramps and clearances are visual estimates. |
| Elevation | The [Copernicus surface model](../../tools/maps/terrain.md) is resampled to a 30 m grid and lightly smoothed. The center reading estimates metres above sea level. Trees and roofs can influence the surface. Use it for regional relief, never for engineering measurements. |
| Buildings | The [Overture extract](../../tools/maps/buildings.md) contains 11,287 outlines from Microsoft and OpenStreetMap. Heights are estimated. Some outlines are missing or misaligned, and the renderer skips outlines that overlap major roads. |
| Vegetation and appearance | Tree locations, land colors, façades and shadows are illustrative. |

### How hills affect traffic

Taza uses the local elevation grid for both the 3D map and the [SUMO driving model](../decisions/ADR-0018-taza-road-grades.md). Cars accelerate differently climbing and descending. This can change trip times and queues in any view. The camera, map colors, buildings and illustrative bridge and tunnel offsets have no effect on driving or controller decisions.

1. Select **Watch hills in 3D** in the traffic summary. It switches to 3D and follows a moving vehicle on a grade. Without a qualifying vehicle, it shows Avenue Mohammed V from the side. The summary counts include stopped vehicles on grades of at least 3%. Road coloring is optional under **Layers → Road colors → Road slope**.
2. **Side** keeps the horizon level so you can compare the front and rear wheel heights. **Wide** shows the slope and nearby streets at an angle. **Behind** looks down the road in the direction of travel. The camera stays with the same vehicle as the road flattens or turns. Select **Back to map** or press Escape to leave.
3. Select any vehicle and choose **Follow in 3D**, or use **Watch uphill** and **Watch downhill** to switch to other moving vehicles. These shortcuts look across the city for a reported grade of at least 3% at 5 km/h or more. They favor sustained inclines using terrain ahead of the vehicle. They cannot predict the next turn.
4. Select a road and choose **3D side view** for a fixed viewpoint, or **Look uphill** and **Look downhill** to face along it. The selection estimates the local height change over 30 m. A 10% grade means 3 m of rise over 30 horizontal metres, about 5.7°. The small profile on segments at least 30 m long uses equal horizontal and vertical scales.

The camera uses the same scale for vertical and horizontal metres. It hides foreground buildings, trees and map labels in the roadside views. Vehicles tilt according to the terrain and estimated ramp heights under the wheels. The SUMO reading at the vehicle center can differ from this visual angle, particularly near crests, bridges and tunnels.

The simulator interpolates heights at intervals of at most 15 m along lanes. This cannot resolve details missing from the 30 m surface model. Use surveyed road data to confirm a particular steep stretch.

### How the map shows motion

The map animates vehicles between simulator samples. In 3D, nearby buildings and hills can hide vehicles. At 1× the host produces one step per second. The renderer targets one update interval plus a 220 ms reserve so uneven delivery does not repeatedly stop the animation. It estimates turns and changes of speed between observations and holds the last position if the next update is late. At high simulation speeds the path between samples is approximate.

Choose **Layers → Vehicle motion** to control playback in this browser. **System** follows the device's reduced-motion preference. **Smooth** animates between updates even when the device requests reduced motion. **Step by step** draws each new sample directly. In System mode with reduced motion enabled, the map offers a **Smooth vehicle motion** shortcut during a run. The browser remembers this choice for the local dashboard address. Camera zoom and ambulance beacons still follow the device preference.

**Layers → Show frame rate** displays the number of traffic layer draws per second averaged over two seconds. A stationary view in a 1× host run typically draws once per second in stepped mode. Smooth mode aims to draw on each browser animation frame while samples are available. The counter measures canvas draws, which can differ from physical display refreshes.

Signal indications, the clock, the ordinary vehicle detail readout and summary numbers use the latest reported frame. The drawn vehicles can therefore trail those readings. While following a vehicle, the card samples the displayed speed and wheel-based pitch so it stays in step with the visible climb. These display settings have no effect on signal decisions or simulation pacing.

```mermaid
flowchart LR
  O[Traffic operator] --> L[Live map]
  N[Local Taza street network] --> G[3D terrain and streets]
  F[Bundled footprints and crossings] --> G
  E[Copernicus elevation grid] --> G
  E --> H[Estimated lane heights]
  N --> H
  H --> K[SUMO KraussPS driving model]
  K --> S
  N --> B[2.5D or Flat canvas]
  G --> L
  G --> R[Road surface under each wheel]
  R --> P[3D vehicle pitch and roll]
  P --> L
  B --> L
  S[City simulation stream] --> M{Vehicle motion}
  S -->|Vehicle slopes and counts| L
  M -->|Smooth| V[Buffered vehicle positions]
  V --> C[Roadside follow camera]
  M -->|Step by step| C
  C --> L
  M -->|Step by step| L
  V -->|Interpolate at display refresh| L
  S -->|Latest signal states and metrics| L
  S -->|Junction reports| Q[Signals]
  S --> J[Briefing]
  J --> W[Review options]
  W --> AI[Read-only analysis]
  AI --> RP[Local traffic recommendation]
  RP --> RS[Hypothetical road study]
  J --> RS
  RS -->|Annotation only| G
  RS -->|Matching trips and switch share| RT[Morning traffic test]
  RD[Same simulated departures] --> RT
  RT --> RC[Compare travel time and queues]
  W --> U[Compare queue windows]
  W -->|Operator approval| H1[Pause or resume advice]
  H1 -->|Later report confirms change| U
  J -->|Operator dispatch| AM[Ambulance drill]
  AM --> C
  AM --> I[Incident details]
  Guest[QNX lab guest] -->|STATS via SSH| T[Lab observer]
  T --> File[Local timing snapshot]
  File -->|Read-only timing API| Q
  Q --> L
  S --> D[Traffic details]
  L --> D
  D -->|Locate on map| L
  O --> A[Overview]
  Trace[E11c recording when idle] --> A
```

## Start locally

Use the [repository setup](../../README.md) to install project dependencies and build the portable controller. Run `python tools/tazyn.py dev` from the root, then open [Command](http://127.0.0.1:5310). Use `python tools/tazyn.py stop` to stop those development servers. The Vite development proxy accepts `TAZYN_DEV_API_PORT` for a second local API. The default is 8000.

On **Live map**, the default run starts at 08:00 and lasts three simulated hours at 1× with adaptive timing. Open **Simulation settings** before starting to change the start hour, duration, signal provider or timing strategy. **Start simulation** on **Overview** creates a two-hour scenario starting at 07:00 with the queue-weighted strategy. Both views share the active run. Leave the QNX gateway variables unset for a local host demonstration. Real-time sessions stay at 1×. Never attach real field equipment.

To exercise approvals in PowerShell 7, set separate credentials before starting the API. Use strong, unique values and keep them out of source, screenshots and recordings.

```powershell
$env:TAZYN_OPERATOR_TOKEN = Read-Host -MaskInput "Local operator credential"
$env:TAZYN_OFFICIAL_TOKEN = Read-Host -MaskInput "Local official credential"
python tools/tazyn.py dev
```

Enter the corresponding credential in the operator or priorities form. Closing the view clears it. Missing credentials leave the relevant changes disabled on the server. The role picker changes the home screen. Most simulation endpoints remain unauthenticated, so the entire deployment must stay on trusted loopback with any QNX gateway on an isolated lab network.

## Follow one incident

| Staff view | First action | What to check |
|---|---|---|
| Traffic operator | Select a crossing or ambulance on the map. Open **Incidents**. | Read the request and clearance separately. A queued request may still fail. |
| City official | Read the briefing. Open **Priorities**. | Compare the main goal with side effects. A missing mandatory measurement excludes an option. |
| Urban planner | Choose **Ambulance priority on vs off** and run a comparison. | Inspect the seed, observation window, unfinished trips and effect on nearby streets. A host comparison is a separate modeled experiment. |
| Engineer | Open **Systems**, then expand the event history. | Check the controller source, transition times, fallback counter and both monitors. Match request IDs to the trace. |

The picker remembers the last staff role in this browser. Select **Overview → Parking** to inspect capacity, occupancy and incoming vehicles. A nearby option uses straight-line proximity and known remaining space. It does not reserve a space. Use **Systems** for devices, street detail, the independent single-junction exercise, timing suggestions, safety diagnostics and benchmarks.

### Review a blocked route

1. Start a TAZYN simulation, choose **Incidents**, select RN29 and dispatch from west and north. Select each trip to see its own route. Timing and the current road matter.
2. With the operator credential, choose an explicit road ahead. **Report** records a possible problem. **Confirm closure** changes the simulated network. The operator can reopen a reported or closed road.
3. **Compare detours** checks the current proposals against the city's goals. Distance and free-flow time cannot establish actual emergency arrival or citywide delay. Unknown main measures produce no winner. Review the expiry, affected crossings, alternatives and missing measurements.
4. Enter a reason on the chosen proposal. Approve or decline that specific change. Wait for an applied or rejected event. Approval alone never proves the vehicle changed route. If there is no viable route, inspect the closure and reopen it when appropriate.
5. Review arrival and controller clearance independently. For a repeatable exercise including a second closure and a missing route, see [emergency coordination](../architecture/EMERGENCY.md).

## Run analysis offline

On Windows x64, prepare the optional model once from the project root while online. This downloads the pinned Qwen3-4B Q4_K_M model and a portable llama.cpp CPU runtime into ignored `artifacts/local-ai`. The PowerShell script verifies both SHA-256 digests before extracting the runtime. No system install is required.

```powershell
.\tools\local_ai.ps1 -Download -PrepareOnly
.\tools\local_ai.ps1
```

Keep the second command running in its own terminal. The local model serves only on 127.0.0.1:18080 and stops with Ctrl+C. Start the API and dashboard separately. In **Ask AI**, select **Local only** and ask “Was the light already green at RN29?” Follow up with “Can this trip establish how much time priority saved?” Open **Evidence** and compare the answer with the event history. Use **Simulations** for a new paired test. Select **Save suggestion** only after reviewing the answer.

Without a model the replay, city, event evidence, policy calculations and independent comparisons remain available. An answer can take over a minute on CPU. The city continues separately. For cloud configuration, provider fallback and limitations, see [mobility intelligence](../architecture/INTELLIGENCE.md). For the QNX demonstration use the [virtual target guide](../qnx/QNX_QEMU.md) and [evidence](../qnx/QNX_VALIDATION.md). A test run does not certify this prototype.
