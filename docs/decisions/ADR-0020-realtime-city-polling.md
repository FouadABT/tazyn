# ADR-0020 — Pace real-time city samples and guard the displayed clearance

**Proposed · 2026-12-14** · Extends [ADR-0012](ADR-0012-city-smart-signal-bridge.md) and [ADR-0019](ADR-0019-qnx-observer.md).

## Context

Five independent QNX controllers continue advancing while SUMO waits for a host thread or a gateway.
Sequential socket waits accumulate. Observing every controller transition also does not guarantee that
the simulated traffic saw each clearance for long enough. The controller audit clock, the SUMO display
clock and the guest scheduling statistics measure different things.

## Decision

```mermaid
flowchart TD
    S[SUMO step and subscriptions] --> P[Wait for absolute sample deadline]
    P --> D[Operator requests and detector snapshot on SUMO thread]
    D --> Q[One serial exchange per active realtime junction in parallel]
    Q --> C[QNX controller STATE and event trail]
    C --> A[Check audit on controller time]
    A --> G{Display clearance observed?}
    G -->|Release allowed| V[Current controller output]
    G -->|Release vetoed| R[Record attempt and keep all red until next controller clearance]
    R --> M[Check actual display on simulation time]
    V --> M
    M --> J[Join batch and write SUMO links in stable order]
    J --> H[Commit frame and stall counters]
    H --> S
    C -. STATS only .-> O[Separate timing observer]
```

* Use the existing 250 ms real-time step. Prepare the SUMO data first, then wait for the sample
  deadline. Subscribe once for halting counts, edge vehicle IDs and parking occupancy. Missing
  data falls back to direct reads. Only the owner thread calls TraCI. Independent real-time
  gateways can wait in parallel, one exchange sequence per junction. No tick overlaps the next.
  Simulation-clock controllers stay on the simulation thread.
* Retain stall accounting and re-anchor after more than 500 ms of lag. More than five seconds
  stops the simulation. If a completed step crosses that limit, store its actual frame and history.
  No invented samples, speed changes or timestamp substitution are used to erase a gap.
* Keep the existing socket timeout. Disable Nagle delays, close ambiguous streams immediately
  and never retry commands on a fresh connection. Require complete lines and monotonic real-time
  STATE timestamps, including on reattach. A clock reset needs a new session. Refresh STATE if
  an advisory ACK drained a phase or fault event. An inconsistent transition source remains an
  audit violation. Its duration is unknown until a fresh entry time is observed.
* Apply a 3 s reserve to real-time green requests where feasible. With the demo configuration
  this raises a 7 s recommendation to 10 s. The optimizer still withholds uncertain observations.
  The original and proposed timings must fit the step, cycle and green bounds. Preserve the original
  split if the reserve would exceed any of them. Record the floor in the recommendation reason.
  This can lengthen a proposed cycle by up to 6 s. The reserve is a lab tuning choice motivated by
  an observed 2.01 s pause. It cannot guarantee timing during host stalls or emergency preemption.
* For real-time display only, veto an attempted release after a missing or shortened all-red
  interval or a missing or shortened yellow. Keep both groups red until the controller next
  reaches all-red. Never start following a withheld green halfway through. Only known intervals
  count. The first sample can be partway through a phase. The guard uses the existing one-sample
  allowance. The controller, including its watchdog, still decides all permissive aspects.
* The display monitor continues checking the actual simulated output independently. A veto is an
  explicit violation in its own right. A short displayed yellow and a later rejected release can
  therefore produce two findings. Ordinary fail-safe cuts remain separate. A veto can cost a
  cycle and cannot restore time already lost to host scheduling.

## Review and limits

Independent static review covered failed replies, interrupted lines, regressing clocks on reconnect,
terminal-frame evidence, mid-yellow attachment, actual cuts, release after the next clearance
and the real-time advice reserve.
The mid-yellow case found during review now has short and full all-red regressions. See the
[session record](../qnx/evidence/2026-12-14_qnx-timing/README.md) for tests and measurements.
No controller timing, transition table, wire fields, safety tolerances or hardware interface changed.
A nested VM can still miss wake-ups. The prototype only drives simulated equipment and is uncertified.

## December 15 host follow-up

The [December 14 trials](../qnx/evidence/2026-12-14_qnx-timing/README.md) measured both display
violations and simulator stalls. A late finish alone cannot distinguish the time spent getting SUMO
ready from a delayed host wake-up or a slow poll. This follow-up adds diagnostic timestamps and
reduces the number of synchronous TraCI queries in [the host loop](../../packages/city-twin/src/tazyn_city/live.py).
The earlier trials predate this change.

```mermaid
flowchart LR
    A[SUMO step] --> B{Subscription time matches direct SUMO time?}
    B -->|Yes| C[Read completed-step events]
    B -->|No| D[Direct TraCI reads]
    C -->|Missing field| D
    C --> E[Prepare vehicles and wait for sample deadline]
    D --> E
    E --> F[Commands and emergency requests]
    F --> G[Detector snapshot, controller polls and display writes]
    G --> H[Frame, history and pacing checks]
```

* In real-time mode, subscribe once for SUMO time, departures, parking starts and ends, arrivals
  and teleport starts. Read both IDs and counts for arrivals and teleport starts. A complete
  subscription saves seven queries per step with the emergency coordinator enabled. Keep the
  direct time, termination and signal display queries. Empty ID lists and zero counts are valid.
  A missing time, mismatched timestamp or rejected subscription falls back to direct reads. Fatal
  connection errors propagate. Simulation-clock runs retain direct event reads.
* The existing late-step warning now records **ready** and **sample start** relative to the same
  deadline. Negative ready time means preparation finished early. **Commands**, **poll and apply**,
  and **frame** are elapsed host seconds after waking. These durations include any scheduling delay
  in their interval. They cannot isolate gateway latency or measure QNX wake-up jitter.
* [Event tests](../../packages/city-twin/tests/test_step_events.py) cover the call count and stale
  or partial data. [Clock tests](../../packages/city-twin/tests/test_realtime_pacer.py) exercise
  stage accounting, the 500 ms stall threshold and the five-second hard stop. Use a separate
  same-load city run and independent guest STATS snapshots to assess any timing effects.
