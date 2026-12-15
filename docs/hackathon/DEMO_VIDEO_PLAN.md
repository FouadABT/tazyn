# TAZYN Flow demo video

**Target length 2 minutes 40 seconds.** Follow one simulated ambulance request at RN29 /
Anoual in Taza through four staff views. Keep the simulation label, controller source,
run speed and map attribution visible. Use English audio and captions.

This is a shooting plan. The [lab results](../qnx/QNX_VALIDATION.md) document the
controller and simulated city. Each staff view, handoff and planner comparison needs its
own recorded run from the chosen release. Omit any unverified interaction.

## One continuous RN29 take

1. With five QNX reports at 1× and the [model](TABLETOP_ESP32.md#one-rn29-model-demonstration)
   connected, open **Live map → Briefing → RN29 · Live demo** or load `/#city?demo=rn29` directly.
   Check that RN29 shows **Adaptive**, USB shows **Reporting** and the barrier reports up.
2. Film in landscape with the six LEDs, whole servo arm and the RN29 signal card in frame. Lock focus
   and start the phone before selecting **Record 3D city**. The [local recorder](../product/CAPTURE.md)
   captures only the city and telemetry. The phone supplies the physical evidence. Keep the tab visible.
3. Use the [timed exercise](TABLETOP_ESP32.md#repeat-the-timed-exercise) or the operator controls once.
   Hold the shot from the west approach dispatch through a confirmed closure, down report, reopening
   and up report. Use the two barrier movements to align the recordings. Never film a credential.
4. Choose **Follow in 3D** and return with **Center in 3D**. Read request acceptance and release separately.
   After arrival choose **Pause timing advice here**. Wait for **Fallback**, then **Resume timing advice**
   and check **Adaptive**. Always restore advice, even if a clip ends early.
5. Select **Stop clip** and save the MP4 or WebM before refreshing. Maximum capture is 160 seconds.
   Check for stale readings and preserve alerts. Time spent on additional views counts toward the
   under-three-minute video limit. Keep the raw continuous clip as a separate local record.

## Storyboard

| Time | Person | Show | Suggested narration |
|---|---|---|---|
| 0:00–0:15 | City official | Open the city briefing, locate RN29 / Anoual and follow the request. Record a visible identifier or location to carry across cuts. | “An ambulance is approaching a busy crossing in our Taza simulation. Can we follow the request from the operator’s map to the controller’s decision?” |
| 0:15–0:48 | Traffic operator | Show RN29 / Anoual and the physical model together. Dispatch once. Close and reopen the simulated approach. Follow its approach and show the request status. Use a clearly labeled cut if the trip takes longer. | “One controller decides when this light can change. The LEDs mirror its junction. Closing the simulated road lowers our model barrier. A person still has to approve a detour.” |
| 0:48–1:38 | Engineer | Show the QEMU terminal, `uname -a`, five controller names, FIFO priority and a native IPC response. Pair the active junction with its controller and display monitor. After the vehicle clears, pause and restore optimizer advice in a separate clearly labeled test. Show the actual mode transitions at 1×. | “Five controller processes run on QNX 8.0 in a virtual lab. Networking runs separately. Each controller checks advice and owns signal timing. When advice stops, its watchdog selects a fixed plan. We can see when adaptive operation returns.” |
| 1:38–2:18 | Urban planner | Open Roads and compare 0% and 50% diversion in the morning traffic test. Show both junction waits. Show the local AI explanation of the recorded ambulance with its source clearly labeled. | “Would a shortcut really help? We use the same morning trips twice. A faster approach can move the queue downstream. Separately, the local assistant can explain what the controller recorded.” |
| 2:18–2:40 | City official | Return to the original request and show the recorded outcome. End on the evidence index and verified repository URL. | “The controller’s response, the ambulance outcome and the comparison are available for review. Traffic is simulated. The lights and barrier are a tabletop model. The repository includes instructions and logs for the QNX lab.” |

## Two moments to capture in the 3D city

1. **“QNX accepted the request. Why is the light still red?”** In **Briefing → Ambulance drill**, choose RN29 × Anoual,
   send one simulated ambulance and choose **Follow in 3D**. Keep the junction and the direction label
   in frame. If the approach is red when accepted, let viewers see the remaining phases and the change to
   green in one continuous shot. If it is already green, describe the observed state. The **Side** camera
   shows the vehicle pitching as the road grade changes. Times and traffic depend on the run.
2. **“What if the next recommendation never arrives?”** Once the trip clears, let a viewer choose a
   junction in **Signals**. Choose **Review advice → Approve pausing advice**. Return to **Signals** and
   compare that junction with its neighbours. Wait for **Fallback** and review the timed observation.
   Choose **Approve resuming advice** in the junction review. Show the reported return to **Adaptive**
   if observed. The optimizer in this test uses queue weights. The controller owns the signals.

The [14 December lab record](../qnx/evidence/2026-12-14_qnx-city/README.md) includes both passes and timing
failures. Keep actual alerts in frame and explain the difference between controller and display checks.
The QNX timing card shows cumulative wake-up measurements from the separate observer. It cannot identify
a particular trip. Use the target transcript and the matching request ID for that evidence.

## Evidence for each cut

- **Engineer.** Use [the actual target transcript](../qnx/evidence/2026-12-13_qnx-check/on_target.log)
  for native IPC and rejection codes. During a monitored run use `qnx-city "$IP" status`
  on the standard deployment. `status-full` drains events and changes what the monitor sees.
- **Operator.** Check accepted, preempted group, cleared and arrived states independently.
  See the [recorded ambulance](../qnx/evidence/2026-12-13_qnx-check/ambulance_summary.txt)
  and [incident history](../qnx/evidence/2026-12-13_qnx-check/junction_events.jsonl).
  A prior trip gives no response-time guarantee. Do not infer a time saving without a paired comparison.
- **Watchdog.** Pause advice while the network stays up. The [previous test](../qnx/evidence/2026-12-13_qnx-check/advice_summary.txt)
  shows all five controllers switching modes. A [network loss](../qnx/evidence/2026-12-11_qnx-e11/E11b_link_summary.txt)
  instead makes the simulator display all red while the controllers keep running.
- **Planner.** Separate modeled host results from QNX measurements. Use the same map,
  period, seed and controller settings for both plans. Describe deterministic rules as
  rules. Only name a local AI model if the recorded run identifies one and shows its result.
- **Official.** Match the recorded request identifier or location to the operator's action.
  If the status cannot be traced, use a verified controller result and omit the handoff claim.

## Recording and release checks

1. Rehearse from a clean checkout. Record its revision and binary hashes. Follow the
   [QEMU city procedure](../qnx/QNX_QEMU.md#9-the-taza-city-on-the-qnx-target).
   Start the API on the lab host and the dashboard separately. Load the city map before recording.
2. Verify the real source and clock for every segment. Keep live footage and historical
   transcripts labeled separately. Preserve measured values and show any cut in elapsed time.
3. Review rights for every asset, including background video, logos and music. Hide
   credentials, notifications, local paths and browser chrome. Resolve the timing-publication
   question in [checklist item 18](SUBMISSION_CHECKLIST.md) before publishing metrics.
4. Check English captions, readability and a duration below three minutes. Confirm public
   playback and repository access after approved publication. Record the links and the
   final submission confirmation in the [submission checklist](SUBMISSION_CHECKLIST.md).
