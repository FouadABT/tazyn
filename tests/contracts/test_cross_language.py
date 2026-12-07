"""Contract alignment between the C++ controller and the Python contracts."""

import re
from pathlib import Path

from tazyn_contracts.traffic import Aspect, ControllerMode, ControllerState
from tazyn_wire import parse_line

ROOT = Path(__file__).resolve().parents[2]
TYPES_CPP = (ROOT / "edge/qnx-controller/src/types.cpp").read_text(encoding="utf-8")
GOLDEN = (ROOT / "packages/event-schemas/wire/v1/golden_session.txt").read_text(encoding="utf-8")


def _cpp_strings():
    return set(re.findall(r'return "([A-Z_]+)";', TYPES_CPP))


def test_python_enums_exist_in_cpp():
    cpp = _cpp_strings()
    for enum in (ControllerState, ControllerMode, Aspect):
        missing = {e.value for e in enum} - cpp
        assert not missing, f"{enum.__name__} values not in C++: {missing}"


def test_golden_state_lines_validate_against_python_enums():
    n = 0
    for raw in GOLDEN.splitlines():
        if raw.startswith("< STATE "):
            p = parse_line(raw[2:])
            ControllerState(p.fields["state"])
            ControllerMode(p.fields["mode"])
            Aspect(p.fields["ns"])
            Aspect(p.fields["ew"])
            n += 1
    assert n >= 10
