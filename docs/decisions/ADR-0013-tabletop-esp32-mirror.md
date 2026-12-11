# ADR-0013: Table-top crossroad: an ESP32 mirrors one city crossroad's controller decision

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

The maintainer owns an ESP32 starter kit and an SG90 servo, but no QNX-capable board (the hardware kit in
[HARDWARE_KIT.md](../hackathon/HARDWARE_KIT.md) is deferred). The hackathon video must show the project
working. A physical crossroad makes the controller's decisions visible. The ESP32 cannot run QNX 8.0
(Xtensa microcontroller). AGENTS.md rule 1 says only the controller decides aspects; rule 4 forbids real
traffic equipment.

## Decision

- **New workspace member `edge/tabletop-esp32` (`tazyn-tabletop`)** with three parts:
  - MicroPython firmware: pure display rules in `tabletop_logic.py`, tested on CPython; hardware glue in
    `main.py`.
  - A PC bridge.
  - A bench check script.
- **The model is a mirror.** The bridge polls the city API on loopback (`/api/city/state?lite=true`, 4 Hz).
  It takes the aspects the city displays for one crossroad, as reported by its `JunctionAgent`, and sends
  them over USB serial. Neither the bridge nor the ESP32 decides an aspect.
- **Fail safe on both sides.**
  - The bridge sends flashing red when the decision cannot be mirrored faithfully: run not live or not at 1×,
    SUMO-decided crossroad, controller lost or `FAULT_ALL_RED`, invalid pair, frozen or jumping city clock,
    API error, or a sequence that would skip yellow or all red on the model. It re-syncs through 2 s of all
    red.
  - The node has a 1 s watchdog that gives flashing red. It refuses conflicting, malformed and replayed
    commands. If its program stops, both reds stay on.
- **New dependency: `pyserial` 3.5** (BSD-3, pure Python). It is imported only by `SerialPort`, so the
  logic and its tests do not need it.
- **The dashboard map draws signal heads** from the displayed link states: one head and stop line per
  incoming road at street level, NS and EW heads at city level. Positions come from the validated
  signal-group map (`signal_heads()`). This is drawing only.

## Consequences

- The video can show a physical crossroad that follows the TAZYN controller. It must say the PC relays the
  decision. It must name the controller platform the bridge prints: host build until the QNX crossroads (E10)
  are in place.
- **Open items:**
  - **Sampling.** The mirror is sampled, so intervals on the model can differ by about one sample (measured
    in T2).
  - **Serial link.** It is unauthenticated (threat T-20).
  - **Reverse path not built.** Sensors back into the optimizer would be a new untrusted input, needing a
    threat entry and a safety review.
  - **`RF` not accepted.** `JunctionAgent` does not accept the controller's `RF` (RedFlash) aspect: it
    displays all red and counts a display reject. This needs an ADR-0012 follow-up; the bridge maps
    `FAULT_ALL_RED` to flashing red itself.
  - **pyserial not audited.** pyserial's last release is from 2020; a `pip-audit` has not been run.
- Reviewed by `security-safety-reviewer`: APPROVE WITH FIXES. Findings 1–7 were fixed with tests and
  verified on the board (T1, T2 in [TABLETOP_ESP32.md](../hackathon/TABLETOP_ESP32.md)).
