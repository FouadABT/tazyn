# QNX 8.0 Taza timing trials · 14 December 2026

Five simulated junctions used the native QNX processes in the same isolated QEMU/KVM guest.
SUMO 1.29.0 ran Taza's graded road network with KraussPS, modeled demand and the queue-weighted advisor.
No real equipment was connected. The [earlier build record](../2026-12-14_qnx-city/build_and_hashes.txt)
covers the reused target binaries. No native controller, scheduler parameters or wire formats changed.
The [host source hashes](reserve.sha256) identify the eight staged Python files in the final trial.

## What was measured

* [Target startup](guest-start.log) includes the kernel, five controller and gateway pairs,
  SCHED_FIFO priority 30 and 50 ms period. The gateway identity is unauthenticated.
* The city recorder samples the local API once a second. Monitor counters cover every 250 ms
  simulation step. A reported violation may be a rejected attempt, a displayed issue, or a
  controller audit finding. The counters are cumulative within a run. Drill results are changes
  during their own intervals and must not be added to the city totals.
* Independent STATS snapshots are collected about every five seconds. For each pair of snapshots,
  subtract the earlier per-junction sample and miss counters from the later ones and sum the
  differences. These nearby windows differ slightly from the API recording. Misses concern the
  25 ms wake-up budget. A missed wake-up need not cause a signal violation.
* Private gateway IPs and the local workspace path are redacted. The ambulance summaries omit
  the large route JSON line. Original logs and samples remain under
  `artifacts/implementation-qnx/timing-20261214/` on this workstation.

## Earlier trial during host testing

[Target startup](stress-start.log) · [City FAIL](stress-city.txt) · [Ambulance FAIL](stress-ambulance.txt) ·
[STATS before](stress-before.json) · [STATS after](stress-after.json)

After parallel polling and clock checks, before the additional edge subscriptions and clearance guard,
the four-minute trial saw 14 display violations, zero controller-rule violations, three simulator stalls
and up to 1.26 s lag. The ambulance approached RN29 from the west and arrived and the priority was cleared. Nine of
the display violations occurred during that drill. The independent observer counted 166 misses in
23,691 wake-ups. Host test workers overlapped part of this trial. The measurements cannot isolate
the effects of the changed host load from the software changes.

## Guard trial

[City FAIL](guard-city.txt) · [Ambulance PASS](guard-ambulance.txt) · [Advice PASS](guard-advice.txt) ·
[STATS before](trial-before.json) · [STATS after](guard-after.json) · [Display findings](guard-display.json)

The [guard build](simulation.sha256) added real-time edge subscriptions and a veto on an attempted
release after an incomplete clearance. The 95 [focused checks](host-focused.txt) and
[lint](host-lint.txt) passed at that point. Both drills passed, followed by a 2.01 s simulator stall.
The simulated greens lasted 5.00–5.25 s at all five junctions. All five display violations remain
in the record. There were zero controller-rule violations in the window and 55 misses out of
24,103 guest wake-ups. The guard addresses an incomplete clearance. It cannot prolong a controller's
green or yellow. Giving the optimizer headroom was the next change.

## Real-time advice with reserve

No guest processes were restarted between the guard trial and this trial. A restart of the simulator
and API allowed the QNX watchdogs to return to fallback. Adaptive advice resumed after the detectors
warmed up. The 3 s reserve makes the minimum requested green 10 s where feasible and can increase a
proposed cycle by up to 6 s. This is a trade-off in modeled traffic service. No traffic benefit has
been established. Emergency preemption and the controller's 7 s minimum remain unchanged.

[City PASS](reserve-city.txt) · [Ambulance PASS](reserve-ambulance.txt) · [Advice PASS](reserve-advice.txt) ·
[STATS before](reserve-before.json) · [STATS after](reserve-after.json)

From 21:11:40 to 21:15:41 UTC, all 240 API polls succeeded. Each junction reported 959 controller
and display checks, 58 accepted recommendations, zero losses in the samples and zero violations.
The simulator recorded zero stalls. The simulated ambulance approached RN29 from the west, received
EW priority and arrived after 75.0 s. Priority was cleared. All five controllers entered fallback
within 3.0 s of pausing advice and returned to adaptive operation within 3.1 s of resuming it.

Between 21:11:38 and 21:15:35 UTC the five QNX processes recorded **53 budget misses in 23,669
wake-ups (0.224%)**. This is a passing city interval with continuing guest jitter. The earlier
2.01 s host stall did not recur in this interval, so it does not establish performance under the
same stress. These short trials did not control host load.

## Reproducing the run

Use [the QEMU lab setup](../../QNX_QEMU.md) with five gateway mappings and the independent observer.
The lab host was WSL2 Ubuntu 24.04 x86_64, Python 3.12.3 and Node 22.23.5. The target was QNX 8.0.0
x86_64 using the earlier SDP 8.0 QCC 12.2.0 gcc_ntox86_64 build. Run the following from the repo
root with a stopped simulation and the API listening on the specified loopback address. Wait for a live
frame before recording. For the two drills, wait for all five junctions to become adaptive and finish
the ambulance trial before pausing advice. The run remains active after the recorders exit.

```bash
api=http://127.0.0.1:18004
out=artifacts/implementation-qnx/timing-reproduction
mkdir -p "$out"
curl -fsS -H 'Content-Type: application/json' -d '{"city":"taza","start_hour":8,"hours":3,"speed":1,"signals":"tazyn","strategy":"queue-weighted"}' "$api/api/city/start"
# Start after the first live frame
python3 edge/qnx-tests/record_city_run.py --api "$api" --minutes 4 --out "$out/city" &
city_recorder=$!
# When all five are adaptive
python3 edge/qnx-tests/record_fault_demo.py --api "$api" --case ambulance --junction junction:rn29-anoual --approach W --out "$out/ambulance"
python3 edge/qnx-tests/record_fault_demo.py --api "$api" --case advice --out "$out/advice"
wait "$city_recorder"
```

## Host checks

Windows 11 x64 build 26300, Clang 22.1.8, Python 3.12.6 and Node 22.21.0. From the repo root unless indicated.

* `python tools/tazyn.py lint` [passed](reserve-lint.txt), including 28 schemas.
* `python tools/tazyn.py test` ran during development. Four CTest cases and 368 Python tests passed
  with six warnings. Vitest had 18 worker startup errors, so the aggregate command failed.
  The raw log is `artifacts/implementation-qnx/timing-20261214/host-test.log`.
* `npm.cmd test -- --maxWorkers=2` from `apps/command-center` [passed all 130 dashboard tests](host-dashboard.txt).
* The final focused suite [passed 98 tests](reserve-focused.txt), including the advisory reserve, guard and mid-yellow
  attachment regressions. The complete aggregate command was not repeated after the final edits.

```bash
uv run pytest -rs packages/city-twin/tests/test_realtime_pacer.py \
  packages/city-twin/tests/test_signal_polling.py \
  packages/city-twin/tests/test_parking_counts.py \
  services/simulation-orchestrator/tests/test_junction_agent.py \
  tests/fault-injection/test_fault_injection.py \
  edge/protocol-adapters/tests/test_transport.py \
  packages/city-twin/tests/test_edge_readings.py
```

The [decision and safety review](../../../decisions/ADR-0020-realtime-city-polling.md) explain the limits.
These are simulated tests on a shared virtual machine. They establish neither hard real-time performance
nor certification.
