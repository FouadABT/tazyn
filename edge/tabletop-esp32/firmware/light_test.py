# TAZYN table-top crossroad: LED WIRING TEST ONLY (MicroPython, ESP32).
#
# Lights each LED alone, then runs a short demo cycle so the wiring can be checked by eye.
# This script times the lights itself, which is fine for a bench test of a model, but it is NOT
# how the table-top works: in TAZYN the controller decides every aspect and the ESP32 only shows it
# (docs/hackathon/TABLETOP_ESP32.md). Never connect this model to real traffic equipment.
#
# Run from the PC:  uvx mpremote connect COM4 run edge/tabletop-esp32/firmware/light_test.py
import time

from machine import Pin

# A list, not a dict: MicroPython dicts do not keep insertion order.
PINS = (
    ("NS red", 25),
    ("NS yellow", 26),
    ("NS green", 27),
    ("EW red", 16),
    ("EW yellow", 17),
    ("EW green", 18),
)
LED = {name: Pin(gpio, Pin.OUT, value=0) for name, gpio in PINS}


def show(ns, ew):
    for colour, key in (("red", "R"), ("yellow", "Y"), ("green", "G")):
        LED["NS " + colour].value(1 if ns == key else 0)
        LED["EW " + colour].value(1 if ew == key else 0)


def all_off():
    for led in LED.values():
        led.value(0)


all_off()
print("Step 1: each LED alone, 2 s each")
for name, gpio in PINS:
    led = LED[name]
    print("  ON:", name, f"(GPIO {gpio})")
    led.value(1)
    time.sleep(2)
    led.value(0)

print("Step 2: demo cycle x2 (bench test timings)")
for _ in range(2):
    for ns, ew, seconds, label in (
        ("R", "R", 2, "all red"),
        ("G", "R", 5, "NS green"),
        ("Y", "R", 3, "NS yellow"),
        ("R", "R", 2, "all red"),
        ("R", "G", 5, "EW green"),
        ("R", "Y", 3, "EW yellow"),
    ):
        print("  ", label)
        show(ns, ew)
        time.sleep(seconds)

show("R", "R")
print("Done: both red. Unplug USB to power off.")
