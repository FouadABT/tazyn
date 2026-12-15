# Mobility intelligence for staff

The assistant explains a simulated city, a captured event or a separate experiment. The traffic controller decides every signal. A human traffic operator must authorize each simulated emergency route change through the separate city workflow. The intelligence API has no route approval or signal commands.

```mermaid
flowchart LR
    City[City snapshot and history] --> Gate{Frame, replay or comparison?}
    Trace[Recorded E11c] --> Gate
    Staff[Staff question] --> Gate
    Gate -->|None| Stop[HTTP 409 before inference]
    Gate -->|Frame or replay| Evidence[Bounded evidence]
    Gate -->|New comparison| Worker[Separate host process]
    Gate -->|Saved comparison| Evidence
    Worker -->|Paired results| Policy[Eligibility and ranking]
    Policy --> Evidence
    Evidence --> Review[Traffic analyst and mobility planner]
    Review --> Coordinator[Coordinator]
    Coordinator --> Draft[Answer with sources]
    Draft -->|Staff selects Save| Board[Advisory board]
    City --> Local[Browser queue analysis]
    Local --> Advice[Timestamped traffic suggestion]
    Advice --> Links[Local road study]
    Network[SUMO routes and mapped geography] --> Links
    Links --> Preview[3D preview and distance scenario]
    Links -->|Matching trips| Morning[Paired morning queue test]
```

## Local traffic and road questions

**Improve traffic here** and **Improve traffic in Taza** run on the dashboard with fresh simulated readings.
The citywide option uses the [same queue selection](../decisions/ADR-0021-operator-briefing.md) as the briefing.
The answer retains its observation time. A local nearest-neighbor model forecasts a queue only when it improves
on recent checks against an unchanged count. Separate rules describe a next step and flag signal history.

**Suggest new roads** uses the [local Taza catalogue and a terrain screen](../decisions/ADR-0022-road-studies.md).
The selected junction carries over from the assistant. The global briefing also offers a citywide view.
The explicit local buttons work with or without a language model. When conversational inference is unavailable,
the question box recognizes common English requests such as “How can we reduce congestion?” and “Suggest new roads”.
It labels the local action before submission. This shortcut uses phrase matching and the current map selection.
It cannot geocode free text. Other model questions still use the investigation API.

For ideas with matching trips, the slider changes both the distance estimate and the assumed diversion in the
[morning traffic test](../product/ROAD_EXPERIMENT.md). This browser model estimates how waiting could shift
from a signal to a merge. It leaves the live SUMO network, vehicle routes and QNX session unchanged.

## Ask about an event

`POST /api/intelligence/ask` takes a question, a staff role, an optional event ID and a mode. Poll `GET /api/intelligence/jobs/{id}` for progress, evidence, specialists, provider, model and final answer. Use `previous_id` for the prior exchange or `comparison_id` to explain a particular comparison. The API keeps up to 32 recent investigations in memory, accepts two at once and defaults to 30 starts per hour. Each answer is a draft. Only an explicit `POST /api/intelligence/jobs/{id}/advisory` saves a completed draft to the session board. Repeated saves of that job return its existing item.

Without a city frame, a request needs the recorded trip or a comparison. Otherwise the API returns HTTP 409
before it starts an investigation or sends the question to a model. Start a simulation, select the recording
or request a separate host comparison. A question pinned to a live event still requires its city run.

- Live evidence comes from a single city frame, showing all smart junctions, current street hotspots, available parking after incoming trips, incidents, relevant ambulance requests and recent events. An older selected event can be retrieved from that run's history. Event and observation times can differ.
- `replay:e11c` reads the complete [virtual QNX trace](../qnx/evidence/2026-12-11_qnx-e11/E11c_ambulance_samples.jsonl). The recording covers one ambulance. It lacks queue, parking and baseline measurements. A host experiment answers a separate modeling question.
- `GET /api/intelligence/monitor` flags approaching ambulances, reported closures, lost links, controller trouble, busy junctions and parking pressure. A one-minute estimate extrapolates the busiest queue's recent linear trend. It requires a running simulation, five readings spanning at least 20 seconds within the last minute and a latest reading no older than five simulated seconds. It cannot predict future incidents or validate a route.

### Checking forecasts against the next observation

The monitor returns a `backtest` for the selected junction. Each starting point uses only earlier and current observations. The score compares its one-minute projection against the actual queue exactly 60 simulated seconds later. The baseline keeps the queue unchanged. Both are scored on identical windows. A growth alert in this analysis means a predicted increase of at least one vehicle. A false alert means the observed queue stayed level or shrank. These are diagnostic counts, never a command to change timing.

The monitor suppresses the trend when its recent mean absolute error exceeds the unchanged baseline, and returns `forecast_reason`. Before any complete scoring windows exist, an estimate is an unvalidated extrapolation. Its `approaches` include available simulated queues and measured arrival rates. Departures are unavailable. The forecast uses total queue history and never infers departures from a change in the queue. Missing approach readings stay unknown.

For parking, capacity, occupancy and incoming vehicles must all be available. A missing reading is neither a full lot nor an empty lot. A remaining space count says nothing about whether a driver can reach a lot, whether a closure affects its entrance or whether a space is guaranteed.

## Providers and offline operation

Start the dashboard and API as described in the project README. By default the API reaches a model on its own loopback interface. Prepare model files and dependencies before going offline.

| Setting | Behavior |
|---|---|
| `TAZYN_LOCAL_AI_URL` | Defaults to `http://127.0.0.1:18080/v1`. Only numeric loopback or localhost is allowed. No proxy, redirects or authentication headers are used. |
| `TAZYN_WINDOWS_AI` | Set to `1` in the WSL API process to use a model on the Windows host. Leave the local URL at its default. The Windows transport requires `127.0.0.1:18080`. |
| `TAZYN_LOCAL_AI_MODEL` | Set the alias exposed by a llama.cpp server. The inference default is `qwen3-4b`. The server needs OpenAI-compatible models and chat completions endpoints. |
| `TAZYN_AGENT_MODEL` | Overrides the existing Claude model selection. The new assistant checks `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` for automatic cloud routing. |
| `TAZYN_OFFICIAL_TOKEN` | A separate local credential for the Taza policy editor. A missing credential disables policy writes. |

With `mode=local`, all inference stays on the loopback server. With `mode=auto`, a configured cloud provider receives the question, previous exchange and selected evidence. A provider availability failure moves the remaining work to local inference. An explicit model refusal ends the investigation. All providers receive the same recorded facts. Two short specialist assessments feed a coordinator. Local generation uses a 120-second timeout per call. The status check probes model listing only. A successful listing cannot guarantee sufficient context or a timely generation.

```mermaid
flowchart LR
    Request[Model call] -->|Auto with credentials| Cloud[Cloud provider]
    Request -->|Local or no cloud credentials| Local{Windows interop enabled?}
    Cloud -->|Unavailable| Local
    Cloud -->|Refused| Stop[End investigation]
    Local -->|No| Direct[API host loopback]
    Local -->|Yes| Curl[Windows curl.exe via WSL]
    Curl --> Win[Windows loopback port 18080]
```

For a WSL API and Windows model server, run `export TAZYN_WINDOWS_AI=1` in the WSL shell before starting
the API. This setting changes only the local transport. Choose `mode=local` to keep the question off the cloud.
The [adapter](../../services/city-agents/src/tazyn_agents/inference.py) requires WSL interoperability and
`/mnt/c/Windows/System32/curl.exe`. It lists models via `GET /v1/models` and sends chat requests via
`POST /v1/chat/completions`, passing the JSON body through standard input. It opens no new listener.
Missing interop or a failed loopback request leaves the local provider unavailable.

The intelligence workflow exposes no tools to either model. It recognizes explicit simulation requests and can be forced on or off using `compare`. Its experiment payloads have a fixed schema. Questions and model output are never executable commands. Keep the API on loopback. Only use simulated data and never enter credentials or personal data into a question. A staff role selects presentation and does not authenticate a user. The legacy MCP service is a separate interface.

## Host comparisons

`POST /api/intelligence/comparisons` accepts `kind`, `start_hour`, `hours`, `duration_s`, optional `event_id` and an optional idempotency key `request_id`. The event links context only. A fresh SUMO run begins at the selected hour on the Taza map. Defaults are 07:00 for five simulated minutes. A request can cover up to two hours. Use `GET /api/intelligence/comparisons/{id}` to read a comparison, or `POST /api/intelligence/comparisons/{id}/cancel` to cancel it.

| Kind | Paired scenarios |
|---|---|
| `timing` | Fixed timing and adaptive queue-weighted advice with identical seeded demand. |
| `priority` | Adaptive timing with and without the simulated priority request. Dispatch from the west at RN29 and Rue Anoual after 60 seconds. The same route and dispatch time must be confirmed. |

A single worker runs up to three submitted comparisons in sequence. Request IDs are deduplicated within the 32 retained session jobs. Each worker uses a fresh process, a private directory and a restricted environment. The worker can only open host controllers and rejects any configured QNX gateway. Only a checksummed network and junction map are cached across jobs. The cache key includes the city configuration, map extract, network builder and SUMO version. The two runs within a job reuse the same generated demand. Cancellation asks the simulation thread to close its own resources before the worker exits. Completed reports are saved under `artifacts/intelligence/comparisons`. The API's in-memory job index resets on restart.

On first access after restart, the latest valid local host comparison is restored with `archived=true` and the original generation time. Running or failed jobs are never restored. A new request can always start a fresh comparison.

The reports include completed trips, vehicles still driving or parked at the cutoff, simulator teleports, monitor violations and controller loss. City delay accumulates simulated driving vehicles below 5 km/h. The side-street measure is the longest observed continuous stop on either north or south approach to RN29 and Rue Anoual. It does not measure all side streets. A missing observation stays unknown. Crossing time runs from dispatch to confirmed crossing. A missing crossing or arrival disqualifies a priority run. These are modeled outcomes under assumed demand. Neither a single seed nor a favorable result establishes real-world benefit.

For measured comparisons, the traffic and planning models select relevant observations from verified sentences. A coordinator uses those selections to choose the next test. The API supplies the measured values, direction of change and policy ruling. The model cannot insert a new percentage or reverse a measured improvement into a regression. General questions use free-form model reasoning and require staff review.

## City policy and limits

`PUT /api/intelligence/policy` requires `X-Tazyn-Official`. The prototype stores Taza's current policy and local change history under `artifacts/intelligence`. The default favors lower modeled city delay and reports trips and side-street stops. Officials can choose `wait`, `trips` or `side_streets` and set mandatory limits. These limits apply to the chosen experiment window. Compare equivalent windows.

The `arrival` option ranks valid emergency detours by estimated travel time without traffic. That estimate excludes queues and signal delay. The general host timing and priority experiments do not measure that route-specific quantity. They remain unranked on this goal. No detour inherits citywide metrics from an unrelated host experiment.

1. Exclude invalid options, controller losses and monitor violations. Missing or failed mandatory limits block an option.
2. Compare the primary measure across eligible options. Missing primary evidence or a tie gives no preferred option. One surviving option carries no claim of relative gain.
3. Show known secondary trade-offs, explicitly list gaps and suggest the next measurement. Missing secondary evidence never counts as zero.
4. Reading an existing comparison recomputes its ranking under current policy. The saved experiment contains the policy at completion.

This ranking has no effect on the optimizer's independent withholding rules for missing, stale or low-confidence measurements. See [INV-10](../safety/SAFETY_BOUNDARIES.md).

## Verification

From an initialized workspace with the host controller built, run the following checks.

```sh
uv run pytest services/city-api/tests/test_intelligence.py services/city-agents/tests
uv run python services/city-api/tests/offline_walkthrough.py
uv run python services/city-api/tests/offline_replay.py
```

The optional walkthrough requires an actual local model. It requests a fresh priority experiment, asks the two specialists and coordinator for a local explanation and saves the result under `artifacts/implementation-ai`. Missing inference prerequisites return exit code 3. Check the generated answer against the matched records before quoting it. Passing workflow checks do not establish model accuracy, QNX execution or certification.

The second optional script asks about E11c and follows up using the previous job ID. It disables comparisons and starts a separate host-controlled Taza simulation. The log includes each question, its evidence, latency and sampled city frame revisions. A reviewer should verify that the assistant identifies the existing green and does not claim time saved from the recording.

### Local verification on 13 December 2026

These checks used Windows 11, Python 3.12.6, Eclipse SUMO 1.29.0 and the host controller build configured with Clang 22.1.8. Node 22.21.0 was present. Inference used a local Qwen3-4B server. No external AI service was contacted. The reports below are local files under the ignored `artifacts/implementation-ai/` directory.

The command `.venv\Scripts\python.exe -I services/city-api/tests/offline_walkthrough.py` completed in 96.56 seconds. The traffic analyst and planner selected measured outcomes. The coordinator requested a longer side-street observation. See `e0b8f5ccb5ea430b8c48a93697cafe51.json`. In the modeled 07:00–07:05 pair, seed 2026, simulated ambulance crossing time fell from 77 to 67 seconds and the longest observed side-street stop fell from 9 to 0 seconds. Both runs completed 20 trips and had 151 driving or parked vehicles at cutoff. Both recorded zero teleports and zero monitor violations. These numbers describe this single host pair only.

Two earlier trial logs explain the design changes. The first, `147753d72e6546dfb95d0d9c2aac04d2.json`, failed during local inference. The second, `da98e62f46294edbab29a1e7a17c26f9.json`, produced an incorrect percentage and reversed a comparison in free-form prose. This prompted the move to measured fact selection for comparative answers. Do not use that earlier generated answer as evidence.

The command `.venv\Scripts\python.exe -I services/city-api/tests/offline_replay.py` ran a separate host-only city at normal speed throughout two local questions. Both stayed pinned to E11c with comparisons disabled. See `replay-run-c3d2fa9c3c524f6c904089d6e418ec8a.json`.

| Question | Local model latency | Concurrent host city | Answer review |
|---|---|---|---|
| What was the light doing when the ambulance requested priority? | 101.78 s | 102 revisions, 07:00:02 to 07:01:44 | Correctly identified an existing east-west green and the recorded clearance at 07:02:49. |
| How much time did that recording show was saved? | 81.97 s | 82 revisions, 07:01:44 to 07:03:06 | Made no numerical claim and asked for the same trip with and without priority. It also mentioned missing queue data. Queue data alone cannot establish a time saving. |

Every sampled host city status remained running. These observations show continued updates during inference on this machine. They do not measure QNX deadlines. On this CPU the response delay is substantial. Let staff continue inspecting the evidence while an answer is pending.

PowerShell `Get-Process -Name llama-server` recorded model server memory in `model-memory-start.json` and `model-memory-end.json`. Working set rose from 5.71 GiB to 5.85 GiB. The process lifetime peak at the last reading was 5.85 GiB. The measurements include the already loaded model and exclude the city API and SUMO.

The following test runs overlap. The counts are independent results.

| Command from the workspace root | Result | Local report |
|---|---|---|
| `.venv\Scripts\python.exe -m pytest services/city-api/tests/test_intelligence.py services/city-agents/tests -o addopts="" --tb=short -v` | 28 passed, including an isolated host pair and cancellation checks | `focused-tests.log` |
| `.venv\Scripts\python.exe -m pytest services/city-api/tests/test_intelligence.py services/city-agents/tests -m "not needs_controller" -o addopts="" --tb=short -v` | 31 passed, one host case deselected. Added checks include archive recovery, explicit timing requests and model selection of verified results. | `advisory-tests.log` |
| `.venv\Scripts\python.exe -m pytest services/city-agents/tests/test_inference.py -o addopts="" --tb=short -v` | 11 passed, including a simulated cloud interruption after a specialist replied, local unavailability and terminal refusals | `provider-tests.log` |
| `.venv\Scripts\python.exe -m pytest services/city-api/tests/test_forecast.py services/city-api/tests/test_intelligence.py::test_monitor_uses_recent_samples_only -o addopts="" --tb=short -v` | 14 passed, including growing, clearing, reversing, missing and stale queue histories and missing parking data | `forecast-tests.log` |

### Modeled queue backtest on 13 December 2026

The command `.venv\Scripts\python.exe -I services/city-api/tests/forecast_recording.py` recorded 120 samples per junction at five-second intervals in a separate ten-minute SUMO host run starting at 08:00, with adaptive timing and seed 2026. The command `.venv\Scripts\python.exe -I -m tazyn_api.forecast` scored these samples. The local source and results are `forecast-recording.json` and `forecast-results.json` in the same verification directory. No AI provider or QNX target participated.

At RN29 and Rue Anoual, 104 windows were scorable. Four initial windows lacked enough history, the final minute lacked future observations and no detector readings were missing. Errors are mean absolute errors in vehicles. The categories use the observed direction of change over each minute.

| Observed change | Windows | Trend error | Unchanged error | Trend false alerts | Trend missed growth |
|---|---:|---:|---:|---:|---:|
| Growing | 7 | 1.143 | 1.143 | 0 | 7 |
| Clearing | 6 | 1.833 | 1.167 | 4 | 0 |
| Steady | 91 | 0.044 | 0 | 4 | 0 |
| All windows | 104 | 0.221 | 0.144 | 8 | 7 |

**The trend performed worse than the unchanged baseline at all five junctions in this run.** The unchanged baseline produced no alerts and missed all seven growth cases at RN29. Overlapping windows from a short, single-seed host run cannot establish general accuracy. Use the forecast as an exploratory signal only.
