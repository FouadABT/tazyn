# TAZYN field node: display logic (pure Python that is also valid MicroPython).
# The same file runs on the ESP32 (copied there as tabletop_logic.py), on a Raspberry Pi or PC node
# (tazyn_tabletop.http_node) and inside the dashboard's simulated devices.
#
# The node NEVER decides aspects. It shows the last valid command from the PC bridge, which relays what the
# TAZYN controller decided. It refuses malformed, conflicting or replayed commands, and falls back to
# flashing red on both groups when valid commands stop (link watchdog) — the same output as the
# controller's FAULT_ALL_RED (RedFlash). Model only: never connect to real traffic equipment.
# Protocol: docs/hackathon/TABLETOP_ESP32.md.

WATCHDOG_MS = 1000  # no valid aspect command for this long -> flashing red
BARRIER_TIMEOUT_MS = 1500  # separate servo refresh, unrelated to the lamp watchdog
FLASH_HALF_PERIOD_MS = 500
MAX_LINE = 48  # longer lines are dropped whole
MAX_CHARS_PER_LOOP = 128  # bound input handling so the lamps are refreshed every loop
_VALID = "GYRF"  # green, yellow, red, flashing red
_PERMISSIVE = "GY"
_LAMP = {"R": (True, False, False), "Y": (False, True, False), "G": (False, False, True)}


def _seq(text):
    if not text or len(text) > 16 or not all("0" <= c <= "9" for c in text):
        return None
    return int(text)


class Logic:
    def __init__(self):
        self.shown = None  # (ns, ew) of the last valid command; None until the first one
        self.last_ok_ms = None
        self.last_seq = None
        self.last_barrier_seq = None
        self.last_barrier_ms = None
        self.barrier = "up"
        self.errors = 0
        self.last_error = ""

    def _error(self, why):
        self.errors += 1
        self.last_error = why
        return "E " + why

    def _refuse(self, why):
        # A bad aspect command drops the display to flashing red until the next valid one.
        self.shown = None
        self.last_ok_ms = None
        return self._error(why)

    def handle(self, line, now_ms):
        """Process one received line at ``now_ms``; return a reply line for the PC, or None."""
        parts = line.strip().split()
        if not parts:
            return None
        if parts[0] == "A":
            if len(parts) != 4:
                return self._refuse("malformed aspect command")
            seq, ns, ew = _seq(parts[1]), parts[2], parts[3]
            if seq is None or len(ns) != 1 or len(ew) != 1 or ns not in _VALID or ew not in _VALID:
                return self._refuse("malformed aspect command")
            if ns in _PERMISSIVE and ew in _PERMISSIVE:
                return self._refuse("conflicting aspects " + ns + ew)
            if self.last_seq is not None and seq <= self.last_seq:
                return self._error("stale or replayed seq " + parts[1])  # ignored: does not feed the watchdog
            self.last_seq = seq
            self.shown = ("F", "F") if "F" in (ns, ew) else (ns, ew)
            self.last_ok_ms = now_ms
            return None
        if parts[0] == "B":
            seq = _seq(parts[1]) if len(parts) == 3 else None
            if seq is None or parts[2] not in ("up", "down"):
                return self._error("malformed barrier command")
            if self.last_barrier_seq is not None and seq <= self.last_barrier_seq:
                return self._error("stale or replayed seq " + parts[1])
            self.last_barrier_seq = seq
            self.last_barrier_ms = now_ms
            self.barrier = parts[2]
            return None
        return self._error("unknown command")

    def link_ok(self, now_ms):
        return self.last_ok_ms is not None and now_ms - self.last_ok_ms <= WATCHDOG_MS

    def barrier_position(self, now_ms):
        if self.last_barrier_ms is None or now_ms - self.last_barrier_ms > BARRIER_TIMEOUT_MS:
            return "up"
        return self.barrier

    def outputs(self, now_ms):
        """Lamps to drive now: ((ns_red, ns_yellow, ns_green), (ew_red, ew_yellow, ew_green))."""
        if self.shown is None or self.shown[0] == "F" or not self.link_ok(now_ms):
            on = (now_ms // FLASH_HALF_PERIOD_MS) % 2 == 0
            return (on, False, False), (on, False, False)
        return _LAMP[self.shown[0]], _LAMP[self.shown[1]]

    def status(self, now_ms):
        shown = "FF" if self.shown is None or not self.link_ok(now_ms) else self.shown[0] + self.shown[1]
        link = "ok" if self.link_ok(now_ms) else "lost"
        pos = self.barrier_position(now_ms)
        fresh = self.last_barrier_ms is not None and now_ms - self.last_barrier_ms <= BARRIER_TIMEOUT_MS
        bseq = self.last_barrier_seq if fresh else None
        return f"S seq={self.last_seq} link={link} shown={shown} barrier={pos} errors={self.errors} bseq={bseq}"
