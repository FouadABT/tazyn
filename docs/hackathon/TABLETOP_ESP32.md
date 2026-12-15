# Table-top crossroad with the ESP32 starter kit

**Bench evidence from 2026-12-09** (traffic lights + barrier servo, mirror of one Taza
smart crossroad). The [December 15 QNX-backed exercise](../qnx/evidence/2026-12-15_tabletop/README.md)
used the existing earlier firmware. Sequence acknowledgements have separate host tests.
The [original design](../decisions/ADR-0013-tabletop-esp32-mirror.md) keeps the board display-only.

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
  B -->|"A seq ns ew"| E["ESP32 LED model"]
  U["Operator confirms closure in Incidents"] --> A
  A -->|"Closure rows and affected trips"| B
  B -->|"Opt-in B seq up or down"| S["ESP32 barrier servo"]
  E -->|"S status and E refusals"| B
  S -->|"Firmware setting and B sequence"| B
  B -->|"USB heartbeat"| D["Devices view"]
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
- The barrier command (`B`) moves only the model servo. It cannot affect the lamps or feed their watchdog.
- The updated firmware parks the barrier up after 1.5 s without a fresh `B` command. The last sequence
  remains reserved across that timeout. A replay cannot lower the barrier again.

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
| PC → ESP32 | `B <seq> <up\|down>` | model servo setting, separate sequence check, opt-in |
| ESP32 → PC | `H tazyn-tabletop 1` | hello at boot |
| ESP32 → PC | `S seq=<n> link=<ok\|lost> shown=<NS><EW> barrier=<up\|down> errors=<n> bseq=<n\|None>` | status every 500 ms, `bseq` is the most recent fresh barrier command |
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
# From the repository root, for a board already running MicroPython
uvx mpremote connect COM4 cp edge/tabletop-esp32/src/tazyn_tabletop/node_logic.py :tabletop_logic.py + cp edge/tabletop-esp32/firmware/main.py :main.py + reset
# bench check (no city needed): writes artifacts/tabletop/hil-<time>.log
uv run python edge/tabletop-esp32/tools/hil_check.py --port COM4
# live: start a city run at x1 with TAZYN controllers (dashboard or API), then
uv run python -m tazyn_tabletop --port COM4 --verify-node --junction junction:mohammed-v-bir-anzaren
```

## One RN29 model demonstration

Use a clear tabletop and the verified ESP32 port. The Windows example assumes the existing loopback
API on port 18004, a running Taza simulation at 1× and a free external device slot. The ordinary API
defaults to port 8000. Only enable the servo on a model wired for it.

```powershell
New-Item -ItemType Directory -Force artifacts/tabletop
.\.venv\Scripts\python.exe -m tazyn_tabletop --api http://127.0.0.1:18004 --port COM4 --junction junction:rn29-anoual --barrier --log artifacts/tabletop/rn29.jsonl
```

1. Check **Devices** for the RN29 external board and controller platform. Both barrier modes require a
   recognized greeting or status within four seconds on each connection before sending any serial command.
   For LEDs alone use `--verify-node` to enable the same check. This identifies a protocol, without authentication.
2. Dispatch a simulated ambulance through **RN29 × Rue Anoual** from **West**. Open its incident and
   choose **Rue Anoual · 104390873** before the ambulance enters the segment. The list also includes
   the Arabic street name. The current road drops out of the selector, so select an upcoming road.
3. With operator credentials use **Confirm closure**. A report alone leaves the barrier up. Inspect the
   commanded and board-reported settings in Devices. Route changes still require a separate operator approval.
4. Use **Reopen** on the closure and check that the board reports up before stopping with Ctrl+C.

`--barrier` reads the same lightweight city frame as the LED mirror. Each confirmed closure lists
affected **ambulance IDs**. The bridge matches active trips targeting the selected junction and retains
those closed edges across a detour or arrival until reopened within this run. Start before the closure
so the bridge can observe the match. Alternatively use `--barrier-edge=104390873` to bind one directed
edge regardless of affected trips. Neither mode issues a city command. Bad or unavailable closure data,
stale frames, flashing-red fallback and shutdown request the neutral up position. Parking says nothing
about whether a road reopened.

The December 9 firmware accepts `B` and reports its setting. It lacks `bseq` and the independent servo
timeout, so a powered board can retain its last setting after an unexpected disconnect. Update both
firmware files above for those features. With either version, there is no physical angle sensor.

The JSONL log stores `kind=command` with run, junction, city time, controller platform, sampling reason
and requested settings. `kind=node` stores the serial status. A non-null `barrier.ack_seq` requires a
recent matching command sequence, setting and a live firmware link. The optional USB heartbeat field
`barrier` carries `run_id`, `command`, `state`, `edge`, `reported` and `ack_seq`. Devices hides stale or
other-run barrier readings and derives `controller_platform` from the city independently. To document a
QNX-backed demonstration, retain matching target logs, bridge records and footage of the model.

With either barrier option, the bridge posts a device heartbeat at most once every 0.4 s.
LED-only runs keep a 1 s interval. Each heartbeat requires a fresh, unused serial status.
During a gap in board reports, the bridge sends no replacement readings.

### Repeat the timed exercise

With five adaptive QNX signals, the bridge already running with `--barrier`, a clear model and the
operator credential in the local API client's environment, run the following from the repository root.
Use a new output file for each take. Run this once per trip. The flag authorizes a simulated dispatch,
closure and reopening. It never accepts a detour.

```sh
python edge/qnx-tests/record_tabletop.py --port 18004 --run-model-drill --out artifacts/tabletop/rn29-take1.jsonl
```

After a fresh start, wait for the five **Adaptive** reports. The 120-second detector window builds
confidence as observations arrive. At the default settings, the first eligible readings appear after
about 76 simulated seconds. A fresh run can show fallback and withheld proposals during this period.
Check for separate link or timing alerts before starting the camera.

The drill checks for a live model reporting up, dispatches from the west, and checks that Rue Anoual
is still ahead. It requests a closure for about 12 seconds, then requests reopening even on an
observation error. Verify the **open** road and **up** report afterward. If the API drops during
reopening, check Incidents after reconnection and reopen the simulated approach if still closed.
Keep the model in view and keep the operator credential out of footage.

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
- The OLED status screen and buzzer remain unimplemented.

## Video shot (≈ 15 s, only what exists)

1. The dashboard map is zoomed on the crossroad, showing its four signal heads and stop lines. The table-top
   LEDs change with them, and the bridge line shows `decided by TAZYN controller (<platform>)`.
2. Show a confirmed closure of Rue Anoual and the model barrier moving down. Keep both in the same shot.
3. Wait for the road to reopen and show the model returning up. Film the movement directly. USB can
   supply the entire board's power, so unplugging it may simply turn the kit off.
