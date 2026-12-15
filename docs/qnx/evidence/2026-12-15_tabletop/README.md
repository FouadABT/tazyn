# RN29 × Rue Anoual, Taza · December 15, 2026

**Result.** The model exercise completed. The wider city run recorded timing and link failures. This is a virtual lab and a tabletop model. The traffic and closure are simulated.

## Follow the evidence

1. On the existing x86_64 QEMU/KVM target, `uname -a` and `TAZYN_GOLDEN=./golden_session.txt ./tazyn_controller_tests` returned QNX 8.0.0 and 39 tests with zero failures. See [guest tests](guest-tests.log). This reruns the December 14 test executable. An earlier invocation without the fixture path failed the golden-file check. No new SDP build is claimed here.
2. [Target status](guest-status.log) identifies five running QNX controller channels. The counters are lifetime measurements from before the exercise. A successful status query does not imply that the wake-up budget was met.
3. A Windows USB bridge mirrored RN29 into the existing ESP32 model. The Python API and SUMO ran in Ubuntu 24.04 under WSL2. The five QNX controllers ran on the guest. Follow the [model guide](../../../hackathon/TABLETOP_ESP32.md#one-rn29-model-demonstration) with the 1× queue-weighted city.
4. The operator ran `python3 edge/qnx-tests/record_tabletop.py --port 18004 --run-model-drill --out artifacts/tabletop/rn29.jsonl` with local operator access. [Action log](tabletop-A.log) and [20 observations](tabletop-A.jsonl) span 01:34:38–01:34:52 UTC and simulation 08:03:21–08:03:36. The approach label **W** identifies where the vehicle comes from. Edge `104390873` closed and reopened. No detour was approved.
5. [77 serial records](serial-window.jsonl) are the bridge lines with this run ID whose Unix timestamps fall between first and last observation. Compare requested settings with the node's subsequent `shown` and `barrier` reports. The node reported both down and up. The operator separately confirmed LED changes and servo movement by sight. This firmware has no matching barrier sequence acknowledgement. The kit has no angle sensor.
6. The [08:09:43 frame extract](end-frame.json) retains the run, signal states, controller reports and trip outcome. Run `run:2395fad140c0472b9431dd645b04fedf`, ambulance 1, route version 1, request `dd645b04fedf-ambulance-1-v1-1`. QNX accepted east–west priority and its release. Arrival followed departure by 88 simulated seconds. There is no paired travel-time comparison for this trip.

## Findings to keep with this demonstration

The five monitor totals were 1, 1, 1, 0, 0 throughout the short exercise. They already included three controller audit findings before dispatch. At the later snapshot, there were **three controller and seven display findings** in total, five fail-safe cuts and three link losses per junction. RN29 recorded a withheld green at simulation +345 s after 750 ms of displayed all-red. The display stayed all-red. A gap in the observed sequence cannot establish what happened on every internal controller tick.

Review guest scheduling, host pacing, controller event continuity and the phases shown in SUMO separately. These logs establish an integration result with unresolved timing issues. They cannot establish field performance or certification.

## Subsequent takes on the same deployment

The firmware remained unchanged. The recordings were made at 1× on Windows 11 with the API and SUMO on Ubuntu 24.04, WSL2. Video remains private. The independent city recorder polled every second. To reproduce, use `python3 edge/qnx-tests/record_city_run.py --api http://127.0.0.1:18004 --minutes 4 --out artifacts/tabletop/city` for B or three minutes with a fresh output prefix for C. The [drill](../../../hackathon/TABLETOP_ESP32.md#repeat-the-timed-exercise) now also checks the new trip, its approach, the affected IDs, and the matching board command, state and setting.

| Take | Observation | Records |
|---|---|---|
| B · digital | Closure and reopening verified. Priority accepted and cleared. Arrival in 87.75 simulated seconds. During the four-minute observation there were two shared interruptions, four controller trace findings, no display findings and two pacing stalls. **City check failed.** | [Actions](tabletop-B.log), [city and board](tabletop-B.jsonl), [serial](serial-B.jsonl), [summary](city_summary.txt), [end frame](end-B.json) |
| C · phone sync | The serial node reported down. One subsequent API observation failed the combined device check, so the exercise requested reopening early and exited with an error. The serial stream remained active and showed up again. The exact missing field was not logged. A separate three-minute observation recorded no lost controller samples, no controller findings and no pacing stalls. Two display findings at Sidi Mohamed North included a withheld green after an insufficient observed yellow. RN29 had zero findings. **City check failed.** | [Queued actions](tabletop-C.log), [last valid observations](tabletop-C.jsonl), [serial](serial-C.jsonl), [summary](soak_summary.txt), [end frame](end-C.json) |
| D · reporting change | Same city session as C. Only the USB mirror restarted. After shortening the minimum barrier report interval from 1 s to 0.4 s, the entire timed exercise completed. The approach was closed and reopened and the corresponding model reports were down then up. All five monitor totals remained unchanged over 22 observations. This does not erase the previous display findings. | [Actions](tabletop-D.log), [city and board](tabletop-D.jsonl), [serial](serial-D.jsonl) |

Serial excerpts for B and D contain node lines within the observation window. C includes a further six seconds after its last successfully paired sample so the reopening can be checked. The application retained the 1.5 s barrier freshness limit. Heartbeats still require a new serial sample. No control timing, watchdog or display threshold was relaxed.

The independent observer recorded [B](timing.json) and [C](soak-timing.json) before/after cumulative counters. Differences across the five processes were 184 budget misses in 24,003 wake-ups and 22 in 18,019, respectively. Observer timestamps differ from the video and city recorder boundaries. These virtual-machine figures describe separate observation windows. They do not establish guarantees on physical equipment.
