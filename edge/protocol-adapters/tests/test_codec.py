import pytest

from tazyn_wire import WireError, format_line, parse_line
from tazyn_wire.codec import safe_token


@pytest.mark.parametrize(
    ("line", "err"),
    [
        ("", "EMPTY"),
        ("rec v=1", "BAD_VERB"),
        ("REC id=x", "MISSING_VERSION"),
        ("REC v=2", "UNSUPPORTED_VERSION"),
        ("REC v=1 v=1", "DUPLICATE_KEY"),
        ("REC v=1 id", "BAD_FIELD"),
        ("REC v=1 ID=x", "BAD_KEY"),
        ("EVT v=1 detail=a=b", "BAD_VALUE"),
        ("REC v=1 id=a\tb", "NON_ASCII_OR_CONTROL"),
        ("A" * 600, "LINE_TOO_LONG"),
    ],
)
def test_rejects_malformed(line, err):
    with pytest.raises(WireError, match=err):
        parse_line(line)


def test_round_trip():
    line = format_line("REC", id="r1", seq=3, issued=100, ttl=5000, ns=20000, ew=15000, conf=900)
    p = parse_line(line)
    assert p.verb == "REC" and p.int("ns") == 20000


def test_format_refuses_invalid_values():
    with pytest.raises(WireError):
        format_line("REC", reason="has space")


def test_safe_token():
    assert safe_token("qw|NS:q12 d=3") == "qw_NS:q12_d_3"
