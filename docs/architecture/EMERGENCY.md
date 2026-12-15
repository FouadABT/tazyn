# Simulated emergency coordination in Taza

TAZYN tracks up to three simultaneous ambulance trips in a shared SUMO session. It can suggest a detour around a confirmed obstruction and apply it after a traffic operator's decision. All vehicles, closures and field equipment are simulated. Never connect this prototype to real traffic equipment.

## Following a trip

```mermaid
sequenceDiagram
  participant UI as Staff views
  participant API as Loopback city API
  participant W as SUMO worker
  participant C as Controller per junction
  UI->>API: Dispatch simulated ambulance
  API->>W: Queue at next step
  W->>C: Request emergency priority
  C-->>W: Verdict and signal state
  W-->>API: Run, trip, request and queue observations
  API-->>UI: Shared history and live frame
  UI->>API: Verify a road closure as operator
  API->>W: Apply closure to simulated lanes
  W-->>UI: Via API, propose paths to original destination
  UI->>API: Decide one proposal with reason and operator credential
  API->>W: Reserve decision for that run and route version
  W->>W: Check credential, policy, path, position and expiry
  alt Approved and still feasible
    W->>W: Set SUMO route once and read it back
    W-->>API: Applied or unconfirmed
  else Declined or stale
    W-->>API: Preserve route and record reason
  else Run ended with a queued decision
    W-->>API: Expire outstanding proposals and record the actor
  end
  W->>C: Clear only obsolete priority request IDs
  C-->>W: Independent cancellation replies
  API-->>UI: Updated vehicle timeline
```

Each launch has a new `run_id`. Treat a vehicle or incident ID as local to that run. A controller request ID incorporates a run suffix, vehicle ID, route version and sequence. An event ID includes the run identifier. A refresh retains the request ID. Live frames contain active trips, up to 12 recent finished or failed trips, 64 events, and 60 queue samples. Each queue sample counts stopped vehicles at each instrumented junction every five simulated seconds. Controller state, mode, preemption or monitor-count changes create additional observations. The API keeps up to 40,000 events, 18,000 queue samples and a record of completed trips for the current run in memory. `events_dropped` counts events lost from that buffer.

Use `GET /api/city/history?run_id=…` to recover a selected event after it leaves the live window. A different run returns HTTP 409. The WebSocket includes run identity, revision, speed, status and error when detecting changes, including a final frame at an unchanged simulation timestamp. `t_s` counts seconds from simulated midnight. `observed_at` is the UTC observation timestamp and `controller_ms` uses that controller's own monotonic clock. They are separate time bases. Starting a new run or restarting the API discards the in-memory history. Preserve test logs separately for any evidence claim.

## Operator setup

At shutdown, every outstanding proposal expires. The terminal frame and history record an expiration event for each queued decision that lacked a confirmed result. Previously confirmed route changes keep their original verdicts.

The host controller and SUMO tools start with an allowlist of operating system paths, temporary directories and locale variables. SUMO also receives its installed package directory. The API keeps operator, official and model credentials in its own process.

For local development set `TAZYN_OPERATOR_TOKEN` in the API host process to a unique, high-entropy credential for the Taza operator. Alternatively provide `TAZYN_OPERATORS` as a JSON object mapping distinct staff IDs to separate secret strings. The named list takes precedence. Use different credentials for city officials. Keep secrets outside the repository, prompts, evidence files and client storage. Restart the server after changing its environment.

The API accepts one operator credential through the `X-Tazyn-Operator` header. It looks up the actor locally and checks permissions for Taza. The dashboard role selector grants no permission. A credential fingerprint is checked again on the simulation thread. Closure verification and detour decisions are separate permissions from emergency priority requests and city policy changes. Both dedicated endpoints reject unknown request fields. Existing simulation start, dispatch and advice endpoints remain open for loopback demonstrations. Keep the API on loopback and any QNX gateway on an isolated lab network. This local credential check does not authenticate the whole API, controller IPC or gateway.

| Endpoint | Input and behavior |
|---|---|
| `POST /api/city/ambulance` | Supply a smart `junction` and optional `approach` of N, S, E or W. The worker creates the SUMO trip. |
| `POST /api/city/closure` | Supply `run_id`, a directed SUMO `edge` from a trip, proposal or tracked closure and `status` of `reported`, `closed` or `open`. Requires the operator header. |
| `POST /api/city/detours/review` | Supply `run_id`, `ambulance_id` and `route_version` with the operator header. Returns the current options, city goal, ranking, trade-offs and missing evidence. Does not queue an action. |
| `POST /api/city/detour` | Supply `run_id`, `ambulance_id`, `route_version`, `proposal_id`, `decision` of `approve` or `decline`, and a short `reason`. Requires the operator header. The server owns the proposed path. |
| `GET /api/city/state?lite=true` | Returns the latest snapshot without individual ordinary vehicle positions. Includes closures, ambulance trips, suggested paths and the recent event window. |

The API reserves a single decision per vehicle revision while it is queued. A duplicate, a competing decision, or a stale selection returns HTTP 409. Queue saturation returns 429. Successful approval means the decision is queued. Only a matching SUMO route readback and route validity check produce `applied`. If confirmation fails, the trip requires review. A changed closure, superseded trip, expired proposal, missed turn or revoked permission cannot apply that approval. New proposals require fresh decisions. A citywide mandatory policy limit blocks approval when available route data cannot verify that limit.

## What a closure means

Reporting a possible obstruction leaves traffic unchanged. Confirming it sets the simulated lane speed limits on that directed edge to zero. Reopening restores the network's original lane speeds. Affected ambulances are asked to stop and their old requests are retired. SUMO controls vehicle deceleration and may teleport stuck vehicles. These observations cannot establish physical stopping or clearance times.

The planner searches directed emergency-class connections from the current edge to the original destination. It excludes confirmed closures. A permitted reversal has a 30 second preference penalty during search. A second search excludes the first alternative's branching turn. At most two alternatives are presented. Route previews report the remaining distance and travel time at network speed limits, excluding signals, queues, internal connectors and the search penalty. A shared-junction flag identifies encounters with the other active trips. The preview cannot establish actual arrival, extra side-street waiting or a benefit from priority. If no path is available the trip remains open with its last position and no travel estimate. Proposals expire after 120 simulated seconds and any change to the set of closed roads invalidates prior proposals.

With `arrival` as the main city priority, the operator's review can rank open detours by estimated free-flow seconds. A tie has no preferred path. A primary goal based on traffic waiting or completed trips needs a matched simulation for those same routes. Timing and priority experiments alone do not establish those outcomes for a live detour.

## Controller and display checks

Single-junction realtime sessions stay at 1×. The session speed endpoint rejects pause with HTTP 409 because the controller clock keeps advancing. Use Stop to end a realtime session. A simulated-clock host session still supports pause.

Only the controller decides signal aspects. In the city, requests are queued within 300 m of a monitored approach and have a 30 s controller TTL. Refreshes are attempted every 10 s. A second request for the same group waits to avoid replacing the active ID. Competing groups go to the controller for a verdict. The bridge does not promise priority or a green light. A matching accepted `EMERG_CLEAR` reply confirms a cancellation. Rejected or missing replies remain unconfirmed, even after the trip finishes. SUMO's arrival event confirms completion. Teleportation or unexplained disappearance does not.

When a cancellation reply is missing, the bridge defers a replacement for the same group until a fresh controller observation shows that hold is gone. A later observation cannot retroactively confirm the cancellation. After a link failure, a crossroad must also complete the existing all-red resynchronization before it resumes displaying controller aspects.

The standalone scenario runner separately queues manual emergency requests until the next step and queries the controller after each emergency command. It measures the displayed sample sequence and the audit trail independently. Poll failures end the run with unknown signal aspects and a `LOST` state. An already-running realtime controller supplies the command timestamp base. Scenario events follow time elapsed since attachment. Realtime recommendation sequences start from the host's epoch milliseconds, which assumes a stable host clock and a single advisor.

## Rehearsal

Use a host-only Taza run at 08:00 with TAZYN signals. Dispatch two ambulances towards RN29 and Rue Anoual from W and N. Report and then close the seventh directed edge on the north trip while the vehicle is still upstream. Compare proposed alternatives, authorize one, verify the route revision changes once, then reopen the road. Closing the destination should leave no route. Reopen it and check both arrival records separately from their cancellation outcomes.

```powershell
.venv/Scripts/python.exe -m pytest -s -vv packages/city-twin/tests/test_coordination.py services/city-api/tests/test_incidents.py services/simulation-orchestrator/tests/test_runner_modes.py edge/protocol-adapters/tests/test_transport.py packages/city-twin/tests/test_sumo_env.py
```

The integration tests require a host build, a prepared SUMO workspace and local TraCI sockets. The `TAZYN_HOST_RECORD` line contains the simulated event history, both ranking results, queue samples, trip outcomes and monitor counts. The test uses a local operator fixture and changes the comparison policy only in the test process. It exercises simulated scenarios only. See [QNX evidence](../qnx/QNX_VALIDATION.md) for separate target evidence. A prior single-ambulance QNX recording cannot establish a multi-ambulance detour result. Passing tests do not certify traffic equipment.
