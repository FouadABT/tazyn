# Plan: the Taza city running on QNX (2026-12-07 → 2026-12-11)

**Goal.** Every smart crossroad in the Taza city twin is decided by a TAZYN controller **running on QNX 8.0**,
and the dashboard shows it live. The AI, the optimizer and the simulator only advise or display; the
QNX controllers decide. This turns "a city simulation" plus "a QNX demo" into one product, which is what
the judging criteria *Design* and *Technological Implementation* ask for
([SUBMISSION_CHECKLIST.md](../hackathon/SUBMISSION_CHECKLIST.md)).

**Honesty.** The target is the QNX 8.0 QEMU virtual machine, not road-side hardware. Traffic and sensors
are simulated. Passing tests is not certification. Never connect this to real signals.

## Where we start (2026-12-07)

| Piece | Today |
|---|---|
| `tazyn-controller` on QNX | one intersection, two signal groups (N-S / E-W), SCHED_FIFO 50 ms loop, registers the fixed name `tazyn_controller` |
| `tazyn-gateway` on QNX | one TCP port (7300) → `MsgSend()` to that one controller |
| Wire protocol v1 | QUERY, REC, HB, EMERG, EMERG_CLEAR, RESET, FAULT, STATS, TICK (host sim clock only) |
| City twin (SUMO) | 5 smart crossroads (4, 3, 2, 4 and 4 incoming roads) run **SUMO placeholder programs** |
| Clocks | QNX controllers use real time; the city normally runs 5–10× faster than real time |

## Target architecture

```mermaid
flowchart LR
  subgraph Host["Lab host (WSL2 Ubuntu)"]
    SUMO["SUMO Taza twin"] -- "TraCI: detectors" --> BR["City signal bridge"]
    BR -- "approach queues" --> OPT["Optimizer (advisory)"]
    OPT -- "REC" --> BR
    AI["Claude agents (advisory)"] -. "advisories only" .-> API
    BR -- "aspects to display" --> SUMO
    BR --> MON["Safety monitor x5"]
    BR --> API["City API"] --> UI["Dashboard"]
  end
  subgraph QNX["QNX 8.0 target (QEMU)"]
    GW1["tazyn-gateway :7301"] -- "MsgSend" --> C1["tazyn-controller taza-1"]
    GW5["tazyn-gateway :7305"] -- "MsgSend" --> C5["tazyn-controller taza-5"]
    SUP["tazyn-supervisor"] -. "restart on death" .-> C1
    RM["/dev/tazyn (resource manager, read-only)"]
  end
  BR <-- "wire v1 over TCP (lab network)" --> GW1
  BR <-- "wire v1 over TCP" --> GW5
```

Design choices:

1. **One controller process per crossroad**, each with its own registered name and config
   (`--name tazyn_taza_1`). One gateway per controller on ports 7301–7305. **The wire protocol does not
   change** (no junction field), so the golden session, schemas and dashboard types stay as they are.
2. **The controller decides; SUMO only displays.** A per-junction *signal-group map* translates the
   controller's two groups into SUMO's link states. It is built from the network at build time (approach
   bearings → group A / group B) and **validated against SUMO's own conflict table**: no aspect the
   controller can produce may give green to two conflicting links. Yellow and all-red map one to one.
   Unknown or missing state → all red. This map is safety-relevant display code and gets tests and a
   safety review.
3. **Real time when QNX is in the loop.** If any crossroad runs on QNX, the city is paced at 1×
   (one simulated second per wall-clock second). Host-only runs keep the fast sim clock with TICK.
   The dashboard shows which mode is active, so the video never shows a speed-up as QNX.
4. **Same app without QNX.** Every crossroad can use the host controller instead (clearly labelled
   "host controller, not QNX"), so judges without a QNX licence can still run everything.

## Phases

| # | When | Deliverable | Done when |
|---|---|---|---|
| 1 | ✅ Dec 8 | **Bridge on host.** Signal-group maps for the 5 crossroads (+ conflict validation); SUMO lane-area detectors on each approach; bridge loop: detectors → optimizer → REC → controller → QUERY → SUMO aspects; one safety monitor per crossroad; dashboard shows each crossroad's controller state, mode and last decision | 5 Taza crossroads switch by host TAZYN controllers in a live run; conflict-validation tests pass; fixed-time vs adaptive city comparison (modeled) |
| 2 | ✅ Dec 11 | **Five controllers on QNX.** Controller `--name`, gateway `--target` / `--port`; per-junction configs; `qnx-deploy` starts 5 controller+gateway pairs; bridge connects to 7301–7305; city paced at 1×; dashboard badge "QNX 8.0 target" per crossroad | **E10:** all 5 crossroads decided on QNX for ≥ 10 minutes, 0 monitor violations, log + screenshot |
| 3 | ✅ a–c Dec 11 | **Failures that show why real time matters.** (a) optimizer/AI stopped → controllers go to FALLBACK on QNX and keep safe timing; (b) network to the VM cut → controllers keep running; bridge shows "link lost" and all-red display; reconnect resumes; (c) ambulance in SUMO → EMERG preemption on QNX; (d) accident / closed street → detectors flag the jam, rerouting advice | **E11:** each case reproducible from one command, logged, 0 conflicting greens. **(a)–(c) PASS on the QNX target 2026-12-11** ([QNX_VALIDATION](../qnx/QNX_VALIDATION.md)); (d) open |
| 4 | Dec 10 | **QNX-specific depth (bonus "Best Use of QNX-specific Technologies").** `tazyn-supervisor`: notices a controller's death (QNX disconnect pulse / process-death notification) and restarts it; the restarted controller begins with its all-red startup sequence. Read-only resource manager `/dev/tazyn/<junction>` so `cat /dev/tazyn/taza-1` shows live state on the target. Optional: start everything at boot from the target image's startup script. QNX health panel on the dashboard (loop period, deadline misses, IPC round trip) | **E12:** `kill -9` of one controller on QNX → safe display → automatic restart → normal operation; `cat` on the resource manager shown in the video |
| 5 | Dec 11 | **One command and the README.** `python tools/tazyn.py qnx-city` checks the VM, deploys, starts the 5 pairs and the API in QNX mode; README section "Run the city on QNX" (QNX SDP 8.0, QEMU x86_64, qcc 12.2.0); evidence and safety review recorded; fresh-clone rehearsal | a fresh clone follows the README to a live QNX city |

**Cut order if time runs short:** boot-time start → resource manager → accident rerouting advice → five
QNX crossroads (keep one on QNX, four on host, clearly labelled). **Never cut:** at least one Taza crossroad
on QNX, the conflict validation, the fallback demo, the evidence.

## Safety work

- Controller core (`state_machine.cpp`), transition table and validation: **unchanged**.
- New safety-relevant code: the signal-group map and its validation; the front-end flags (`--name`,
  `--target`); the supervisor (it may only restart a controller, never set aspects).
- Tests: for each crossroad and each controller state, the SUMO state has no conflicting greens; missing
  state → all red; supervisor restart begins with all red; fault cases in phase 3 as integration tests.
- Reviews: `security-safety-reviewer` after phase 1 and after phase 4. ADR-0012 records the design.

## Risks

| Risk | Plan |
|---|---|
| Two signal groups do not fit a crossroad's real layout (turns) | Turning movements are permissive and yield in SUMO; the 2-road crossroad gets one group per direction; note the limitation |
| The API on Windows cannot reach the VM inside WSL | Run the API and SUMO in WSL for QNX mode, as for E9; the dashboard on Windows reaches it through WSL's localhost forwarding |
| 1× pacing makes rush hour slow in the video | Show the live QNX segment at 1×, and label any time-lapse as host mode |
| QEMU timing is not hardware timing | Say so in the evidence and the video |
| QNX licence limits on publishing timing results (checklist row 18) | Until checked, show pass/fail health (e.g. "0 deadline misses") rather than detailed figures in public material |
