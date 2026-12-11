"""Display rules of the ESP32 table-top node (tazyn_tabletop/node_logic.py: the same file the ESP32 runs as tabletop_logic.py)."""

import pytest

from tazyn_tabletop.node_logic import FLASH_HALF_PERIOD_MS, MAX_LINE, WATCHDOG_MS, Logic

OFF = (False, False, False)
RED = (True, False, False)
YELLOW = (False, True, False)
GREEN = (False, False, True)


def flashing(logic: Logic, t: int) -> bool:
    """Both groups show only red, and the red blinks across a full period."""
    a = logic.outputs(t)
    b = logic.outputs(t + FLASH_HALF_PERIOD_MS)
    return {a, b} == {(RED, RED), (OFF, OFF)}


def test_boot_is_flashing_red_until_first_valid_command():
    lg = Logic()
    assert flashing(lg, 0)
    assert lg.handle("A 1 G R", 100) is None
    assert lg.outputs(100) == (GREEN, RED)


def test_shows_each_valid_pair():
    lg = Logic()
    for seq, (ns, ew, want) in enumerate(
        [("R", "R", (RED, RED)), ("G", "R", (GREEN, RED)), ("Y", "R", (YELLOW, RED)), ("R", "G", (RED, GREEN))],
        start=1,
    ):
        lg.handle(f"A {seq} {ns} {ew}", seq * 100)
        assert lg.outputs(seq * 100) == want


def test_watchdog_flashes_red_when_commands_stop():
    lg = Logic()
    lg.handle("A 1 G R", 0)
    assert lg.outputs(WATCHDOG_MS) == (GREEN, RED)
    assert flashing(lg, WATCHDOG_MS + 1)
    assert "link=lost" in lg.status(WATCHDOG_MS + 1)
    lg.handle("A 2 G R", 5000)  # link back
    assert lg.outputs(5000) == (GREEN, RED)


@pytest.mark.parametrize("pair", ["G G", "G Y", "Y G", "Y Y"])
def test_conflicting_pair_is_refused_and_drops_to_flashing(pair):
    lg = Logic()
    lg.handle("A 1 G R", 0)
    reply = lg.handle(f"A 2 {pair}", 10)
    assert reply is not None and reply.startswith("E conflicting")
    assert flashing(lg, 10)
    assert lg.errors == 1


@pytest.mark.parametrize(
    "line", ["A 1 X R", "A 1 GG R", "A -1 G R", "A one G R", "A 1 G", "A 1 G R extra", "A 12345678901234567 G R"]
)
def test_malformed_aspect_command_is_refused(line):
    lg = Logic()
    lg.handle("A 0 G R", 0)
    assert lg.handle(line, 10).startswith("E ")
    assert flashing(lg, 10)


def test_replayed_or_stale_seq_is_ignored_and_does_not_feed_the_watchdog():
    lg = Logic()
    lg.handle("A 10 G R", 0)
    assert lg.handle("A 10 R G", 500).startswith("E stale")
    assert lg.handle("A 9 R G", 600).startswith("E stale")
    assert lg.outputs(600) == (GREEN, RED)  # still the last valid command
    assert flashing(lg, WATCHDOG_MS + 1)  # the stale lines did not refresh the watchdog


def test_flash_command_flashes_both_groups():
    lg = Logic()
    lg.handle("A 1 F R", 0)
    assert flashing(lg, 0)


def test_barrier_follows_valid_commands_only_and_never_touches_aspects():
    lg = Logic()
    lg.handle("A 1 G R", 0)
    assert lg.handle("B 1 down", 10) is None
    assert lg.barrier == "down"
    assert lg.outputs(10) == (GREEN, RED)
    assert lg.handle("B 1 up", 20).startswith("E stale")
    assert lg.handle("B 2 sideways", 30).startswith("E malformed")
    assert lg.barrier == "down"
    assert lg.handle("B 3 up", 40) is None and lg.barrier == "up"


def test_unknown_and_empty_lines():
    lg = Logic()
    assert lg.handle("", 0) is None
    assert lg.handle("HELLO", 0).startswith("E unknown")
    assert len("A 1765000000000000 G R") <= MAX_LINE


@pytest.mark.parametrize("seq", ["²", "١٢", "1.5", "+1"])
def test_non_ascii_or_non_integer_seq_is_refused_without_raising(seq):
    lg = Logic()
    assert lg.handle(f"A {seq} G R", 0).startswith("E ")
    assert flashing(lg, 0)
