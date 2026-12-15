# TAZYN table-top node: hardware glue (MicroPython, ESP32 DevKit). Runs at boot.
#
# Reads command lines from the PC over USB serial, drives six LEDs (NS and EW signal heads) and the
# road-closure barrier servo, and reports its status every 0.5 s. All display rules (watchdog, refusal of
# conflicting or replayed commands, flashing red) live in tabletop_logic.py. The node decides nothing.
# Wiring: docs/hackathon/TABLETOP_ESP32.md. Model only: never connect to real traffic equipment.
import select
import sys
import time

from machine import PWM, Pin
from tabletop_logic import MAX_CHARS_PER_LOOP, MAX_LINE, Logic

NS = (Pin(25, Pin.OUT, value=0), Pin(26, Pin.OUT, value=0), Pin(27, Pin.OUT, value=0))  # red, yellow, green
EW = (Pin(16, Pin.OUT, value=0), Pin(17, Pin.OUT, value=0), Pin(18, Pin.OUT, value=0))
SERVO = PWM(Pin(13), freq=50)
BARRIER_ANGLE = {"up": 90, "down": 0}
STATUS_EVERY_MS = 500


def servo_to(angle):
    SERVO.duty_ns(500000 + angle * 2000000 // 180)


def main():
    logic = Logic()
    poll = select.poll()
    poll.register(sys.stdin, select.POLLIN)
    buf, skipping = "", False
    now, last_t, next_status = 0, time.ticks_ms(), 0
    barrier_shown = None
    print("H tazyn-tabletop 1")
    while True:
        t = time.ticks_ms()
        now += time.ticks_diff(t, last_t)  # non-wrapping milliseconds since boot
        last_t = t
        budget = MAX_CHARS_PER_LOOP
        while budget and poll.poll(0):
            budget -= 1
            ch = sys.stdin.read(1)
            if ch in ("\n", "\r"):
                if buf and not skipping:
                    reply = logic.handle(buf, now)
                    if reply:
                        print(reply)
                buf, skipping = "", False
            elif len(buf) < MAX_LINE:
                buf += ch
            else:
                skipping = True  # overlong line: drop it whole
        ns, ew = logic.outputs(now)
        for i in range(3):  # MicroPython's zip() has no strict=
            NS[i].value(1 if ns[i] else 0)
            EW[i].value(1 if ew[i] else 0)
        position = logic.barrier_position(now)
        if position != barrier_shown:
            servo_to(BARRIER_ANGLE[position])
            barrier_shown = position
        if now >= next_status:
            print(logic.status(now))
            next_status = now + STATUS_EVERY_MS
        time.sleep_ms(10)


def safe_state():
    """Steady red on both groups, everything else off: what the model shows if this program ever stops."""
    for i in range(3):
        NS[i].value(1 if i == 0 else 0)
        EW[i].value(1 if i == 0 else 0)
    servo_to(BARRIER_ANGLE["up"])


try:
    main()
finally:  # Ctrl-C from a tool, an exception, anything: never leave a green latched without a watchdog
    safe_state()
