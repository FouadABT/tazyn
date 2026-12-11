# Table-top crossroad with the ESP32 starter kit

**Status 2026-12-09: built and verified on the bench** (traffic lights + barrier servo; mirror of one Taza
smart crossroad). Sensors, OLED and buzzer are **not** built yet (see *Not built yet*).
Decision record: [ADR-0013](../decisions/ADR-0013-tabletop-esp32-mirror.md).

## What it is

Six LEDs on a breadboard show what the TAZYN controller of **one smart crossroad of the Taza city twin**
decides, live, at real-time speed. A servo is the model of a road-closure barrier.

- **The ESP32 is not the QNX device.** QNX 8.0 runs on 64-bit x86 and ARM; the ESP32 (ESP-WROOM-32,
  MicroPython 1.29.0) cannot run it.
- **The model is a mirror. The ESP32 decides nothing, and neither does the bridge.** Aspects are decided
  only in `edge/qnx-controller/src/state_machine.cpp` (AGENTS.md safety rule 1).
- **QNX does not drive the ESP32's pins.** The PC relays the decision over USB. The controller is the QNX
  target only when the city run uses QNX controllers (`TAZYN_CITY_QNX`); the bridge prints the controller's
  `platform`. Until then the controllers are the **host build**.
- **It is a model, never field equipment** (AGENTS.md rule 4). The kit's relay module is not used.

```mermaid
flowchart LR
  C["TAZYN controller<br/>(host build, or QNX 8.0 target via gateway)"] --> A["JunctionAgent + city run (PC)"]
  A -->|"displayed aspects in /api/city/state<br/>(loopback HTTP)"| B["tabletop bridge (PC)<br/>polls at 4 Hz"]
  B -->|"USB serial: A seq ns ew"| E["ESP32: 6 LEDs + barrier servo"]
  E -->|"S status / E refusals"| B
```

## Safety rules

**Bridge** ([bridge.py](../../edge/tabletop-esp32/src/tazyn_tabletop/bridge.py)) sends flashing red (`F`)
whenever the controller's current decision cannot be mirrored faithfully:

- the run is not running, or runs faster than real time;
- the crossroad is decided by SUMO programs; its controller is lost or in `FAULT_ALL_RED`;
- the pair is unknown or conflicting, or the payload is malformed;
- the city clock is frozen for 2 s, or jumps ahead of wall time by more than 1 s (catch-up after a lag);
- the API is unreachable;
- the next pair would skip a yellow or an all-red on the model.

After any fallback the model shows **all red for 2 s**, then waits in all red until it can legally follow
the controller again. A group may turn green only out of all red.

**Firmware** ([node_logic.py](../../edge/tabletop-esp32/src/tazyn_tabletop/node_logic.py), [main.py](../../edge/tabletop-esp32/firmware/main.py)):

- Boot and **link watchdog** (no valid command for 1 s) give flashing red on both groups. This matches the
  controller's `FAULT_ALL_RED` = RedFlash.
- Malformed, conflicting (`G`/`Y` on both groups) and replayed (non-increasing `seq`) commands are refused
  with an `E` line; a refused aspect command drops the node to flashing red.
- If the program stops (Ctrl-C from a tool, an exception), a `finally` leaves **both reds on**.
- Input handling is bounded per loop, so the lamps are refreshed every 10 ms.
- The barrier command (`B`) moves the servo only; it never changes an aspect.

**Limits (stated, not hidden):**
- **Sampled mirror.** The model can be up to about 0.25 s behind the city display; intervals on the model can
  be one sample shorter or longer (measured: all-red 1.81–2.14 s for a configured 2.0 s, T2).
- **Recovery.** After a fallback the model returns through all red, not through the controller's own sequence.
- **Serial link.** It has no authentication. Anyone who can open the COM port can send commands, but cannot
  make the model show conflicting greens (the node refuses them). A huge `seq` locks the node out until it
  resets, and the node then flashes red. See threat T-20.

## Protocol (115200 baud, one ASCII line per message)

| Direction | Line | Meaning |
|---|---|---|
| PC → ESP32 | `A <seq> <ns> <ew>` | aspects `G`, `Y`, `R` or `F` (flash red); `seq` strictly increasing (the bridge uses wall-clock ms) |
| PC → ESP32 | `B <seq> <up\|down>` | barrier position (operator's road-closure state, not a signal); no PC sender yet |
| ESP32 → PC | `H tazyn-tabletop 1` | hello at boot |
| ESP32 → PC | `S seq=<n> link=<ok\|lost> shown=<NS><EW> barrier=<up\|down> errors=<n>` | status every 500 ms |
| ESP32 → PC | `E <reason>` | refused command |

## Wiring (ESP32 DevKit, 30 pins, 3.3 V logic)

| Signal | GPIO | Note |
|---|---|---|
| NS red / yellow / green | 25 / 26 / 27 | one 220 Ω resistor per LED, cathode to GND |
| EW red / yellow / green | 16 (RX2) / 17 (TX2) / 18 | same |
| Barrier servo (SG90) signal | 13 | servo red → **VIN** (5 V from USB), brown → GND; never 3V3 |

Avoid GPIO 0, 2, 5, 12, 15 (strapping) and 6–11 (flash). GPIO 5 is high at boot, so an LED on it stays lit
(seen on the bench). An SG90 draws up to several hundred mA. On the bench, 11 sweeps ran on USB power
without a reset. If the board resets when the barrier moves, give the servo its own 5 V supply with a
common GND.

## How to run

```bash
# once: put the firmware on the board (MicroPython 1.29.0 already flashed)
cd edge/tabletop-esp32/firmware && uvx mpremote connect COM4 cp ../src/tazyn_tabletop/node_logic.py :tabletop_logic.py + cp main.py :main.py + reset
# bench check (no city needed): writes artifacts/tabletop/hil-<time>.log
uv run python edge/tabletop-esp32/tools/hil_check.py --port COM4
# live: start a city run at x1 with TAZYN controllers (dashboard or API), then
uv run python -m tazyn_tabletop --port COM4 --junction junction:mohammed-v-bir-anzaren [--log artifacts/tabletop/bridge.jsonl]
```

## Other boards (ADR-0014)

Every smart crossroad has a device slot (`GET /api/devices`). Besides the ESP32 by USB, a board that runs
Python can poll its commands: `python -m tazyn_tabletop.http_node --device signal:<slug> --driver gpiozero
--hardware raspberry-pi`. The console driver was run on a PC; the Raspberry Pi GPIO driver has **not** run on
hardware. Networked boards need the API beyond loopback: lab networks only, see ADR-0014.

## Evidence

| Id | What | Result | Log |
|---|---|---|---|
| T1 | Bench check on the real board: boot = lost, valid command shown, `GG` refused → flashing red, replayed seq refused, watchdog reports lost 1.16 s after the last command, stopped program leaves both reds on | **PASS 7/7**, 2026-12-09 01:54 UTC, Windows 11, Python 3.12.6 | [T1_hil_check.log](evidence/2026-12-09_tabletop/T1_hil_check.log) |
| T2 | Live mirror of `junction:mohammed-v-bir-anzaren` (host controllers, x1): phase durations on the model, API restart → flashing red → 2 s all red → re-sync | yellow 3.89–4.23 s, all red 1.81–2.14 s, green ≥ 6.80 s; no skipped phase | [T2_timing_summary.txt](evidence/2026-12-09_tabletop/T2_timing_summary.txt) |

These are bench results with the **host** controller build. They are not QNX evidence, and they are not
certification.

## Not built yet

- **Not built:** the sensor path back into the optimizer: IR obstacle detector, demand knob, "fail detector"
  button. When built, it is a new untrusted input to the optimizer and needs its own threat-model entry and
  safety review.
- **Not built:** the OLED status screen, the buzzer, and a PC sender for the barrier (the dashboard's
  "close street" button comes with the incidents work).

## Video shot (≈ 15 s, only what exists)

1. The dashboard map is zoomed on the crossroad, showing its four signal heads and stop lines. The table-top
   LEDs change with them, and the bridge line shows `decided by TAZYN controller (<platform>)`.
2. Pull the USB cable: the model flashes red by itself.
3. Plug it back: the model shows all red, then follows again.
