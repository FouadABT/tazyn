# Taza in 3D with five QNX controllers, 14 December 2026

These are separate observations from a virtual lab. Results apply to the recorded windows only.
The city session accumulated timing violations. Neither a clean drill nor running on QNX certifies this prototype.

## What ran where

- QEMU/KVM x86_64, QNX 8.0.0 guest, five controllers paired with five gateways on an isolated private bridge.
  Each controller announced a 50 ms control thread at FIFO priority 30. The gateway has no authentication.
- Ubuntu 24.04 on WSL2, QNX SDP 8.0, QCC 12.2.0 `gcc_ntox86_64`, Python 3.12.3, Node 22.23.5,
  CMake 3.28.3, SUMO 1.29.0. The host ran the API, the simulator, the queue-weighted advisor and the STATS observer.
- Windows 11 x64 build 26300, Python 3.12.6, Node 22.21.0, Clang 22.1.8 available. The dashboard rendered the
  3D scene. Controller decisions entered SUMO through the existing bridge. Traffic, lights and vehicles were simulated.

## Observations in order

| Observation | Outcome |
|---|---|
| [Native test log](on_target.log) | PASS. 39 tests, zero failed checks. Separate single-controller exercise, 1,270 samples and zero misses. |
| [Five-controller start](city-start.log) and [initial counters](before.log) | Native controller names, IPC and gateway listeners. The lab IP is redacted. |
| [First city attempt](aborted-state.json) and [guest counters after abort](aborted.log) | FAIL. At 08:00:39 in the simulation, the host stopped after falling 6.7 s behind. One link reported a timeout. Two controller and nine display violations. The five controllers accumulated 126 late wakes beyond budget. |
| [Second run, first 60 s of recording](city-2_summary.txt) | PASS for those 60 samples. All five were still in fixed time during this short E10 capture. |
| [Advice drill](advice-2_summary.txt) | PASS. Five adaptive controllers reached fallback after 5.0 s, then adaptive again 2.5 s after resumption. No new violations. The recorder pauses all five. The map button only pauses the selected junction. |
| [Later 3D feed sample](terrain-2.json) | Adaptive at all five. All 136 simulated vehicles had slope samples, with 23 climbing and 28 descending at grades of at least 3%. |
| [West approach ambulance](ambulance-2_summary.txt) | FAIL. Accepted, cleared and arrived after 76.4 s, but four new display violations across three intersections. Zero new controller violations during this drill. |
| [Queued repeat](ambulance-2b_summary.txt) | FAIL. The previous recorder selected the already arrived ambulance on its first poll. Its 0.0 s entry is invalid. The command queued another vehicle. |
| [North approach with corrected recorder](ambulance-2c_summary.txt) | PASS for the new trip, ambulance-3. Matching request accepted, north–south preemption observed, release confirmed, arrival observed after 88.1 s. No new controller or display violations in this window. The approach changed, so the trips are not a comparison of travel times. |
| [Observer sample 1](ambulance-2c-initial.json) and [sample 2](ambulance-2c-end.json) | 21 additional budget misses across 8,496 additional control cycles, summed over five processes. The UTC poll times 20:11:52 and 20:13:17 cover most of the drill, with the latter about five seconds before the last recorder sample. |
| [Cumulative city snapshot](terrain-host-tests.json) | Still running at 08:11:33. Two controller violations, including a reported 10,558 ms yellow interval, and five display violations. One reported 1.53 s pacing stall. These were already present when the corrected drill began. |
| [Single-junction button test](rn29-switch.csv) | In the same run, RN29 entered fallback at 08:15:59.75 and returned to adaptive at 08:16:07.50 after manual resumption. The other four rows stayed adaptive. The city had accumulated 11 violations by this window, with no increments in the 53 signal events shown. |
| [Later session checkpoint](terrain-handoff.json) | At 08:18:45 all five were adaptive, with slope data for 257 simulated vehicles. The running session had accumulated two controller violations, 13 display violations, five fail-safe cuts and three host pacing stalls. The longest recorded stall was 1.53 s. No clean sustained timing result. |

## Reproduction

Follow the [five-junction lab setup](../../QNX_QEMU.md) and enable the optional timing observer.
Use a fresh output prefix for each capture. Set `API` to the lab host's loopback origin.
The run used Taza from 08:00 for three simulated hours at 1× with TAZYN signals and queue-weighted advice.
The choice of approach is automatic when omitted. Wait for all five adaptive controllers before the drills.

```bash
python3 tools/tazyn.py qnx-build
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-deploy "$IP"
# After launching the five pairs and the separate city API and starting the city
python3 edge/qnx-tests/record_city_run.py --minutes 1 --api "$API" --out "$OUT/city"
python3 edge/qnx-tests/record_fault_demo.py --case advice --api "$API" --out "$OUT/advice"
python3 edge/qnx-tests/record_fault_demo.py --case ambulance --api "$API" --out "$OUT/trip"
```

The [build log and host hashes](build_and_hashes.txt) show an incremental build. The 60-second capture,
advice drill and first two ambulance recordings used
Windows Python. The corrected recorder ran under WSL, with local temporary output. The guest and city
were left running between drills. The current recorder checks the new trip ID, target and matching
emergency event. It rejects mixed runs and overlapping dispatches. No controller or monitor threshold
was changed. No network interruption was performed in this session.

The JSON city snapshots are selected fields from the loopback city API. The CSV contains signal events
from the same API's city history with simulation seconds from 29,736 through 29,780 inclusive. The
`violations` and `failsafe_cuts` columns are cumulative for each junction. The observer JSON files contain
the full read-only native STATS lines. Time windows differ between streams. A specific cause for the
timing errors has not been established. Raw recorder streams remain local in the ignored artifacts directory.
