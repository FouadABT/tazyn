# TAZYN Edge hardware kit (researched 2026-12-07)

> **Status 2026-12-08: deferred.** The maintainer decided not to buy hardware for the hackathon (no time).
> The entry stays on the QNX 8.0 QEMU target; see [SENSING_AND_SCALE_PLAN.md](../product/SENSING_AND_SCALE_PLAN.md).
> This list remains the starting point for a physical pilot.
>
> **Update 2026-12-08:** the maintainer already owns an ESP32 starter kit; a table-top crossroad with it is
> planned in [TABLETOP_ESP32.md](TABLETOP_ESP32.md) (the controller stays on QEMU).

**Purpose.** Move one TAZYN crossroad from the QNX virtual machine onto a real board: QNX 8.0 on a
Raspberry Pi drives a **table-top model** crossroad (LED traffic lights) and reads model vehicle detectors,
while the Taza city twin on the laptop shows the same crossroad. The hackathon rules accept QEMU, so the
hardware is an upgrade for the video and the *Design* criterion, **not a dependency**: if parts arrive
late, the entry stays on QEMU.

**Safety.** This is a model with LEDs. It is never connected to real traffic signals or road-side
equipment (AGENTS.md rule 4).

## Why these parts

QNX 8.0 has ready-to-use Quick Start Target Images for the **Raspberry Pi 4 and Raspberry Pi 5**
(packages `com.qnx.qnx800.quickstart.rpi4` / `.rpi5`), covered by the free non-commercial licence.
QNX publishes sample code for LEDs, WS281x strips, buttons, PIR sensors, the HC-SR04 ultrasonic sensor,
servos and keypads (`gitlab.com/qnx/projects/hardware-component-samples`), and GPIO is a QNX resource
manager (`rpi_gpio`, `/dev/gpio/<n>`). Choosing only parts with existing QNX samples avoids writing drivers.

Facts from the QNX documentation (read 2026-12-07):

- RAM: the QNX Everywhere introduction asks for **8 GB or more**. microSD: **32 GB or more**, good brand.
- Keyboard: **USB only** (Bluetooth keyboards are not supported). HDMI display recommended.
- Ethernet is documented (static IP via `/boot/network`); Wi-Fi is **not confirmed** → plan on Ethernet.
- Cooling recommended (thermal throttling; `cat /dev/thermal`).
- Supported cameras include **Raspberry Pi Camera Module 3** (Pi 5: CAM/DISP0 connector), **Logitech C920**
  (blue USB 3.0 port), ZED 2, Intel RealSense D435. No H.264/H.265 recording.

## Shopping list

Prices are **rough estimates in MAD, not quotes**. Check stock and delivery date before paying. Buy from
Moroccan shops with local stock (e.g. Shop4Makers, Jumia.ma, Marjane Mall); imports via marketplaces can take
weeks.

### A. Must have (one QNX crossroad on a real board)

| # | Item | Qty | Notes | Est. MAD |
|---|---|---|---|---|
| 1 | Raspberry Pi 5, **8 GB** | 1 | the road-side controller board | 1,000–1,600 |
| 2 | Official Raspberry Pi **27 W USB-C** power supply (5 V / 5 A) | 1 | Pi 5 needs it | 120–200 |
| 3 | microSD **64 GB A2** (SanDisk Extreme / Samsung PRO) | 2 | one spare | 100–180 each |
| 4 | Pi 5 **Active Cooler** (or a case with fan) | 1 | QNX recommends cooling | 60–120 |
| 5 | Ethernet cable (Cat 6, 2 m) | 1 | Pi ↔ laptop or router | 30–60 |
| 6 | Micro-HDMI → HDMI cable | 1 | first boot / screen | 50–100 |
| 7 | **Wired** USB keyboard | 1 | Bluetooth not supported | 60–120 |
| 8 | Traffic-light LED module (red/yellow/green, "module feu de signalisation") | 4 | one per approach; or 12 × 5 mm LEDs + 330 Ω resistors | 15–30 each |
| 9 | **HC-SR04** ultrasonic sensor (or 3.3 V **HC-SR04P**) | 4 | vehicle presence per approach; QNX sample exists. The 5 V HC-SR04 echo pin **needs a 1 kΩ/2 kΩ divider** to the Pi's 3.3 V GPIO | 25–40 each |
| 10 | Breadboard 830 + jumper wires (M-F, M-M) + resistor kit | 1 set | wiring | 80–150 |
| 11 | Push buttons | 2 | pedestrian call / ambulance trigger; QNX sample exists | 5 each |

### B. Strongly recommended (better demo, easier debugging)

| # | Item | Qty | Why | Est. MAD |
|---|---|---|---|---|
| 12 | **Raspberry Pi Camera Module 3** + **Pi 5 camera cable** (22-pin → 15-pin) | 1 | a camera view of the model crossroad on QNX; the standard cable does not fit the Pi 5 | 300–450 |
| 13 | Raspberry Pi **Debug Probe** or USB-UART 3.3 V cable | 1 | serial console if the board does not boot | 100–150 |
| 14 | HC-SR501 PIR sensor | 2 | pedestrian presence; QNX sample exists | 15–25 each |
| 15 | WS2812 LED strip (8–30 LEDs) | 1 | lane / status lights; QNX sample exists | 50–120 |
| 16 | Foam board, toy cars, double-sided tape | — | the table-top Taza crossroad | 100–200 |
| 17 | Cheap multimeter | 1 | check wiring and voltages | 80–150 |

### C. Optional

| Item | Why |
|---|---|
| A second Raspberry Pi 5 (or Pi 4, 8 GB) | a second crossroad, or an independent "conflict monitor" board that watches the lights |
| Small HDMI monitor (7–10") | stand-alone demo without a laptop screen |

**Rough total:** A ≈ 1,800–2,800 MAD; A + B ≈ 2,600–4,000 MAD (estimates).

## Not for now: field devices (after the hackathon)

Real deployments need municipal permission and certified equipment. Categories to evaluate later, not to
buy now: industrial QNX boards (QNX 8.0 BSPs exist for NXP i.MX 8M Plus and i.MX 93 boards, e.g. Variscite,
Phytec, Toradex); LoRaWAN parking sensors (e.g. MOKO LW009-SM geomagnetic + radar, Milesight ultrasonic
parking sensor) with a LoRaWAN gateway; traffic radar and AI/LPR traffic cameras (e.g. Milesight TrafficX).
Vendor accuracy claims are marketing until tested.

## How it fits the plan

[QNX_CITY_INTEGRATION_PLAN.md](../product/QNX_CITY_INTEGRATION_PLAN.md) runs on QEMU first. When the Pi
arrives: flash the QNX 8.0 Pi 5 Quick Start image; cross-compile the controller for `aarch64le`; add a GPIO
output in the QNX front-end so the controller's aspects light the LEDs (the controller still decides;
GPIO only shows its decision); feed the HC-SR04 readings as approach detectors; crossroad `taza-1` then
runs on the Pi while the city twin shows the same state. Any new output or detector path gets tests, an
ADR and a safety review before the video.
