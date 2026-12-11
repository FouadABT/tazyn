# ADR-0014: Device hub: every smart crossroad can link a signal device and a camera

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

ADR-0013 mirrored one crossroad onto one ESP32 over USB. The maintainer wants every signalised crossroad of
the city to be able to link to its own micro-system (ESP32, Raspberry Pi, other boards), cameras with a live
demo, and a dashboard that shows what is connected. No device may decide a signal (AGENTS.md rule 1), and
nothing may be real traffic equipment (rule 4).

## Decision

- **Slots.** Each smart crossroad has one *signal device* slot (`signal:<slug>`) and one *camera* slot
  (`camera:<slug>`) in a `DeviceHub` inside the API (`/api/devices/*`). A slot is `not connected`,
  `simulated` or linked to a real device. The number of slots follows the crossroads configured for the city.
- **One set of rules for every signal link.** All links reuse the ADR-0013 relay (`tazyn_tabletop.Bridge`:
  flashing red whenever the controller's decision cannot be mirrored faithfully, re-sync through all red) and
  the same node rules (`tazyn_tabletop.node_logic`, moved out of the firmware folder so it is one file for
  the ESP32, Python boards and simulated devices).

  | Link | Who runs the relay | For |
  |---|---|---|
  | `usb-serial` | `python -m tazyn_tabletop` on the PC; it reports to the hub | ESP32 (verified on a real board, T1/T2) |
  | `http-pull` | the hub, one relay per device, stepped by the device's `POST /command` polls; it re-syncs through all red after 0.75 s of silence or when the device's last applied sequence number (`after`) is not the last one issued | Raspberry Pi and other boards that run Python (`tazyn_tabletop.http_node`; verified with the console driver on a PC; the `gpiozero` driver has **not** run on hardware) |
  | `simulated` | the hub (4 Hz), with an in-process node | dashboard demos, including "cut cable" |

- **Cameras report counts only.** The observation contract v0 (`CameraObservation`) has vehicle counts by
  class, stopped vehicles and a confidence; it has no field for images, faces or plates. A simulated camera
  counts the simulated vehicles within 60 m of its crossroad. Camera data is **displayed only**: it does not
  feed the optimizer or the controller yet.
- **Dashboard.** A "Devices & cameras" page shows every slot with a text status (connected · simulated,
  connected · real device, lost, not connected), what the device shows, and how to connect real devices.

- **Footage demo.** The Devices page plays one recorded clip (a roundabout in La Crosse, Wisconsin; CC0, from
  Wikimedia Commons, see `apps/command-center/public/demo/SOURCE.md`) and runs motion detection on its pixels
  in the browser (`lib/motion.ts`: background subtraction, no trained model). It is labelled as recorded stock
  footage, is not linked to any crossroad, and sends nothing. It finds moving objects only: no classes, and
  it misses stopped vehicles.

## Consequences

- A new board type needs only a transport that carries the `A <seq> <ns> <ew>` line and the node rules.
- **Trust.** "Connected · external" is the device's own unauthenticated report (threat T-21) and is labelled self-reported. The API has
  no authentication, so a networked device requires exposing the API beyond loopback: isolated lab networks
  only, never the internet (T-01, T-03).
- **Not done:** cameras feeding the optimizer (a new untrusted input: needs its own review), a real camera
  node, the Raspberry Pi GPIO path on hardware, Wi-Fi firmware for the ESP32, authentication.
- **Networked boards (lab only).** A Raspberry Pi needs the API beyond loopback, which exposes the *whole*
  unauthenticated API (city start/stop, fault injection, agents), not only `/api/devices`. Minimum: bind the API
  to the lab interface address (not `0.0.0.0`), add that address to `TAZYN_ALLOWED_HOSTS`, set
  `TAZYN_ALLOW_FAULT_INJECTION=0`, firewall port 8000 to the board's address, use an isolated network with no
  internet route, run the node with `--allow-remote-api`. Model LEDs only.
- Reviewed by `security-safety-reviewer` on 2026-12-10: **APPROVE WITH FIXES**. Fixed with tests: a polling
  device could return from flashing red straight to green after a silence (now re-syncs through all red);
  two pollers shared one relay; the polling node's lamps froze while the network blocked (lamps now refresh
  every 50 ms, network in a worker thread); `/command` was a state-changing GET (now POST, 409 on occupied
  slots, 429 above 20 Hz); self-reported conflicting aspects are an alarm; wording changed to "self-reported".
  Open: no authentication (T-21), pyserial not audited, Raspberry Pi GPIO and real cameras not run.
