"""Python side of the cross-language golden session (C++ side: tests/test_wire.cpp)."""

from pathlib import Path

from tazyn_wire import TERMINAL_VERBS, parse_line

GOLDEN = Path(__file__).resolve().parents[3] / "packages/event-schemas/wire/v1/golden_session.txt"


def _pairs():
    inputs, outputs = [], []
    for raw in GOLDEN.read_text(encoding="utf-8").splitlines():
        if raw.startswith("> "):
            inputs.append(raw[2:])
            outputs.append([])
        elif raw.startswith("< "):
            outputs[-1].append(raw[2:])
    return inputs, outputs


def test_golden_is_not_empty():
    inputs, outputs = _pairs()
    assert len(inputs) >= 20 and all(outputs)


def test_every_golden_output_parses_and_ends_with_one_terminal():
    _, outputs = _pairs()
    for block in outputs:
        parsed = [parse_line(o) for o in block]
        assert parsed[-1].verb in TERMINAL_VERBS
        assert all(p.verb == "EVT" for p in parsed[:-1])


def test_inputs_parse_except_deliberately_bad_ones():
    inputs, _ = _pairs()
    bad = [
        i
        for i in inputs
        if not i.startswith(("TICK", "REC", "HB", "EMERG", "QUERY", "FAULT", "RESET", "STATS", "QUIT"))
    ]
    assert bad == ["this is not a command"]
