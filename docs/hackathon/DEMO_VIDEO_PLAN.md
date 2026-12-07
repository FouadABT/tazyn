# Demo video plan (< 3 minutes)

Target length **2:55 or less** (the project brief says the public YouTube video must be
under 3 minutes and in English; verify against the official rules, see
[SUBMISSION_CHECKLIST.md](SUBMISSION_CHECKLIST.md)).

Ground rules for the video:

- Show only things that really ran. No mock-ups presented as live, no edited numbers.
- Every on-screen number is either **modeled** (say so on screen) or **measured on QNX**
  (with the evidence file name visible).
- **The dashboard banner must show the real controller source.** By default it reads
  "Host controller — portable build, NOT QNX, not real-time", because the API drives the
  host controller. The API can connect to `tazyn-gateway` (start it with
  `TAZYN_QNX_GATEWAY=<guest-ip>:7300`); the banner then reads "QNX 8.0 target controller
  (lab)". That path has **not yet been verified against a real QNX target**. Show the
  dashboard as "QNX-driven" only after it has been run and recorded
  ([../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) E9). Otherwise show the QNX terminal
  and the host dashboard as two separate, correctly labelled segments.

## Storyboard

| Time | Segment | On screen | Voice-over (draft) | Depends on |
|---|---|---|---|---|
| 0:00–0:15 | Problem | City intersection still / simple graphic; title "TAZYN Flow" | Fixed-time signals ignore real demand. Adaptive control helps, but an AI must never be able to put a junction in an unsafe state. | — |
| 0:15–0:40 | Architecture | Diagram from `docs/architecture/`: simulator → optimizer → wire protocol → **QNX controller** (SCHED_FIFO loop + native message passing) ← gateway; dashboard | The optimizer only *recommends*. The QNX controller validates every recommendation against hard timing bounds and owns the signal state machine. The network sits in a separate gateway process. | Architecture docs |
| 0:40–1:10 | QNX target | QEMU console: boot, `uname -a`; start `tazyn-controller`; zoom on `INFO control_thread policy=SCHED_FIFO priority=30 period_ms=50`; `tazyn-ctl "QUERY v=1"` with `ipc_round_trip_us` | This is QNX 8.0 on QEMU. The control loop runs under SCHED_FIFO with absolute deadlines, and commands arrive over QNX native message passing. | **BLOCKED**: SDP + target ([../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md)) |
| 1:10–1:50 | Live adaptive vs fixed | Dashboard on `s2-unequal-demand`: fixed-time, then queue-weighted; queues and delay; banner visible; caption "modeled traffic" | Same seeded demand, two strategies. Under fixed time the heavy east approach builds a queue. The adaptive plan shifts green within the controller's bounds. These are simulated numbers. | Host: ready. QNX-driven: code path exists (`TAZYN_QNX_GATEWAY`), never run against a target. |
| 1:50–2:30 | Safety demos | (1) Inject invalid recommendation → rejected with code (`TIMING_OUT_OF_BOUNDS`, etc.). (2) Cut optimizer → mode `FALLBACK` within the comm timeout. (3) Emergency request → served through yellow + all-red, no shortcut. | The controller rejects bad input, falls back to a fixed plan when the optimizer disappears, and serves an emergency without skipping clearance. | Host: ready (dashboard injections / s4–s6) |
| 2:30–2:55 | Evidence + repo | `on_target.log` excerpt (`RESULT overall=...`, `STATS` line), [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) table, repo URL, license | Every claim here links to a log in the repository. The code is open source under Apache-2.0. | QNX evidence; public repo (needs approval) |

If QNX evidence is still BLOCKED at recording time, do **not** fill 0:40–1:10 with host
footage. Either wait, or say plainly that QNX execution is pending and drop that segment.

## Recording checklist

Before:

- [ ] Official rules re-read for video length, language and content requirements.
- [ ] QNX evidence captured and reviewed ([EVIDENCE_CHECKLIST.md](EVIDENCE_CHECKLIST.md)).
- [ ] `python tools/tazyn.py test` green on the recorded revision. Note the git revision.
- [ ] `python tools/tazyn.py dev` running. Dashboard at <http://127.0.0.1:5310> in Edge/Chrome.
- [ ] Banner text checked against the actual controller in use.
- [ ] Screen resolution set, notifications off, unrelated windows and tabs closed.
- [ ] Nothing sensitive visible: credentials, license info, personal paths, email.

During:

- [ ] Record the QNX terminal and the dashboard as real, continuous takes (cuts are fine,
      but no compositing that implies a link that does not exist).
- [ ] Keep the banner in frame during every dashboard segment.
- [ ] Caption modeled numbers as "modeled" on screen.

After:

- [ ] Total length < 3:00 (aim ≤ 2:55).
- [ ] English voice-over; captions/subtitles checked.
- [ ] Upload to YouTube as **public**. Put the link in the Devpost form and the README.
- [ ] Update [SUBMISSION_CHECKLIST.md](SUBMISSION_CHECKLIST.md) row 13.
