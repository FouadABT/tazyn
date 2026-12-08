# ADR-0012: Smart crossroads of the city twin are decided by TAZYN controllers

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

Until now the five smart crossroads of the Taza city twin ran SUMO's own placeholder programs, while the TAZYN
controller (host build or QNX 8.0 target) only ran the single-intersection scenarios. The hackathon judging asks for
one coherent product ([SUBMISSION_CHECKLIST.md](../hackathon/SUBMISSION_CHECKLIST.md)); AGENTS.md rule 1 requires
that only the controller decides signal aspects. The controller has two signal groups (NS / EW); the Taza crossroads
have 2 to 4 approaches with turning movements; SUMO's state string has one character per controlled link.

## Decision

1. **One TAZYN controller per smart crossroad.** `tazyn_orchestrator.JunctionAgent` wraps a controller client, the
   advisory optimizer and an independent `SafetyMonitor`; it is simulator-agnostic (readings in, aspects out). The
   API's `city_controller_factory` creates it with the host build, or with the QNX gateway of that crossroad when
   `TAZYN_CITY_QNX="junction:<slug>=<host>:<port>,..."` is set (lab network only, threat T-01). The wire protocol is
   unchanged: no junction field, one controller connection per crossroad.
2. **SUMO only displays.** `tazyn_city.signal_groups` maps the two groups to SUMO link states. A link joins the group
   whose major green phase in SUMO's own (netconvert-validated) program gives its approach green, and takes that
   phase's character: `G` (priority) or `g` (must yield, e.g. permissive left turn). Unknown aspects are shown red.
3. **Validation before use** (`validate`, run by `build_signal_maps`, which raises on any problem): every link is
   mapped exactly once; every link resolves to a connection of this crossroad's own node with a junction link index
   (anything unresolved is a problem, never skipped); both groups control a link; no two conflicting links (SUMO's
   foe relation `areFoes`, or a right-of-way prohibition, in either direction) are ever both `G`; every lit state
   matches a phase of SUMO's own program (we never light what SUMO would not). Corrupted maps are rejected in tests.
4. **Virtual detectors** (`tazyn_city.signal_bridge.ApproachDetectors`) report queue and arrival rate per approach,
   labelled simulated; confidence ramps over a 120 s window so the optimizer stays silent until data is sufficient.
5. **Fail-safe display.** The agent shows red for both groups and marks the controller lost when it cannot be
   trusted to be deciding now: no reply, any reply that is not a `STATE` (e.g. the gateway's
   `ERR code=CONTROLLER_UNREACHABLE`), a realtime controller clock frozen for 2 s, or an unknown or conflicting
   aspect pair (which the map also refuses to draw). It never repeats an old aspect and never invents a green.
   A second independent monitor (`DisplayMonitor`) judges what is displayed on the simulation clock (conflicts,
   yellow and all-red durations, missing clearance, green beyond max). The frame and the dashboard say so.
6. **Clocks.** Host controllers run on the simulation clock (`TICK` each 1 s SUMO step); the monitors' tolerance is
   one step. A QNX controller runs on real time (`QUERY`): `CityLive` then pins the run to 1× (speed changes are
   refused) and steps SUMO every 0.25 s; a displayed yellow or all-red may then be up to 250 ms shorter than
   configured. SUMO stalls re-anchor the pacing (no fast-forward), are counted, and any clearance they shorten is
   recorded by the display monitor; more than 5 s behind stops the run. `city_compare` refuses realtime controllers.
7. `signals="sumo"` keeps SUMO's programs for comparisons; `python -m tazyn_api.city_compare` runs SUMO programs,
   TAZYN fixed plan and TAZYN adaptive over the same window and seed (modeled results).
8. **Validation before every use**, also of maps loaded from `artifacts/` (a stale or edited file stops the run).
   Smart crossroads are set all red before SUMO's first step, so SUMO's own phase-0 green is never shown.

## Consequences

- The city run now exercises the real controller: 5 controller processes per run on the host.
- Two signal groups cannot express protected left-turn phases (crossroad `mohammed-v-bir-anzaren` has one in SUMO's
  program); left turns are permissive and yield. A link that is never green in its group's phase would stay red;
  `test_every_mapped_link_turns_green_in_its_group` asserts there is none in Taza.
- Aspect changes take effect at 1 s SUMO steps, so a displayed yellow or all-red can last up to 1 s longer than
  configured (conservative); the controller's own timing is unaffected.
- `JunctionAgent` duplicates part of the single-intersection `Runner` loop (recommendation and monitor handling);
  merging them is follow-up work after the hackathon.
- Safety review 2026-12-08: verdict *block* on F1 (stale aspect repeated on `ERR`) and F2 (QNX runs not pinned to
  1×); F1–F13 fixed with tests (except a read timeout in `SubprocessTransport`, tracked in SAFETY_BOUNDARIES §6).
  Threat T-19 added. Re-review: approve with fixes; N1–N5 fixed . The intermittent end-to-end failure (N2) was a
  race: the run reported `finished` before its controller processes were closed; `finished` is now set only after
  cleanup (6/6 repeated runs pass). Shared artifact files are now written atomically and only when changed
  (concurrent runs). A 1 s lag stop tripped on a SUMO route-loading pause and was replaced by stall accounting
  (routes loaded up front in realtime mode). N6 tracked.

## Alternatives considered

- **Derive groups from approach bearings only**: simple, but cannot know which links must yield; SUMO's program
  already encodes that, and validation against its conflict table is independent of the derivation.
- **Extend the wire protocol with a junction id and one multiplexing gateway**: fewer connections, but changes the
  contract, golden session and schemas a week before submission.
- **Let SUMO run its programs and only show TAZYN's recommendation**: would not put the controller in the loop.
