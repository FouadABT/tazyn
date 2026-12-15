"""Offline elevation sampling and SUMO network grading, independent of active simulation runs."""

import hashlib
import json
import math
import struct
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from itertools import pairwise
from pathlib import Path

import pytest

from tazyn_city import elevation
from tazyn_city.elevation import graded_network, slope_summary

XML = b"""<?xml version="1.0"?>
<net>
    <location netOffset="-399502.80,-3782250.67" projParameter="+proj=utm +zone=30 +datum=WGS84 +units=m +no_defs"/>
    <edge id="e" shape="0,0 70,0">
        <lane id="e_0" index="0" length="68.0" speed="12" shape="0,0 70,0"/>
    </edge>
    <edge id=":x" function="internal">
        <lane id=":x_0" index="0" length="9" speed="5" shape="70,0 70,0 70,9"/>
    </edge>
    <connection from="e" to="f" linkIndex="2"/>
    <connection from="e" to="g" linkIndex="0"/>
</net>
"""


def write_grid(directory: Path, samples: list[float], **overrides: object) -> None:
    raw = struct.pack(f"<{len(samples)}f", *samples)
    metadata = {
        "cols": 2,
        "rows": 2,
        "step": 70,
        "x0": 0,
        "y0": 0,
        "netOffset": [-399502.8, -3782250.67],
        "projection": "EPSG:32630",
        "encoding": "Float32 little-endian, row-major east then north",
        "sha256": hashlib.sha256(raw).hexdigest(),
        **overrides,
    }
    (directory / "terrain.bin").write_bytes(raw)
    (directory / "terrain.json").write_text(json.dumps(metadata), encoding="utf-8")


@pytest.fixture
def network(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(elevation, "_TERRAIN", tmp_path)
    write_grid(tmp_path, [100, 107, 100, 107])
    path = tmp_path / "taza.net.xml"
    path.write_bytes(XML)
    return path


def test_surface_matches_dashboard_triangles_and_filter(tmp_path: Path) -> None:
    def field() -> elevation._Field:
        meta = json.loads((tmp_path / "terrain.json").read_bytes())
        return elevation._Field.load(meta, (tmp_path / "terrain.bin").read_bytes())

    write_grid(tmp_path, [0, 10, 20, 100], step=4, x0=-10, y0=20)
    sampled = field()
    assert sampled.at(-8, 22) == 50
    assert sampled.at(-7, 21) == 30
    assert sampled.at(-9, 23) == 35
    assert sampled.at(-8, 1000) == 60
    assert sampled.at(1000, 22) == 55

    write_grid(tmp_path, [40, 0, 0, 0, 0, 80, 0, 0, 0, 0, 0, 0], cols=4, rows=3, step=1)
    sampled = field()
    assert sampled.at(0, 0) == 40
    assert sampled.at(1, 1) == 40
    assert sampled.at(2, 1) == 10


def test_grading_changes_only_lane_shapes_and_preserves_shared_endpoints(network: Path) -> None:
    result = graded_network(network)
    assert result.parent == network.parent and result.name.endswith(".graded.net.xml")
    assert network.read_bytes() == XML
    root = ET.parse(result).getroot()
    lanes = root.findall("edge/lane")
    shapes = [[tuple(map(float, token.split(","))) for token in lane.attrib["shape"].split()] for lane in lanes]
    assert shapes[0][0] == (0, 0, 100)
    assert shapes[0][-1] == shapes[1][0] == shapes[1][1] == (70, 0, 107)
    assert shapes[1][-1] == (70, 9, 107)
    for a, b in pairwise(shapes[0]):
        assert math.dist(a[:2], b[:2]) <= 15
        assert b[1] == 0
        assert b[2] == pytest.approx(100 + b[0] * 0.1)
    # Restore the original lane shapes and compare the entire XML structure including link order and lengths.
    lanes[0].set("shape", "0,0 70,0")
    lanes[1].set("shape", "70,0 70,0 70,9")
    assert ET.tostring(root) == ET.tostring(ET.fromstring(XML))
    report = slope_summary(result)
    assert report["lanes"] == 2
    assert report["segments"] == len(shapes[0])
    assert report["max_abs_grade_pct"] == pytest.approx(10)


def test_concurrent_writers_reuse_output_and_invalidate_on_changed_inputs(network: Path) -> None:
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(graded_network, [network, network])
    assert first == second
    timestamp = first.stat().st_mtime_ns
    assert graded_network(network) == first
    assert first.stat().st_mtime_ns == timestamp
    network.write_bytes(XML.replace(b'speed="12"', b'speed="11"'))
    changed = graded_network(network)
    assert changed != first
    write_grid(network.parent, [120, 127, 120, 127])
    revised = graded_network(network)
    assert revised != changed
    assert slope_summary(revised)["min_elevation_m"] == 120
    assert slope_summary(first)["min_elevation_m"] == 100
    assert not list(network.parent.glob(".grade-*"))


def test_damaged_binary_rejected_even_if_network_is_cached(network: Path) -> None:
    graded_network(network)
    (network.parent / "terrain.bin").write_bytes(b"broken")
    with pytest.raises(ValueError, match="checksum"):
        graded_network(network)


def test_non_finite_grid_rejected_with_valid_checksum(network: Path) -> None:
    write_grid(network.parent, [100, 107, math.nan, 107])
    with pytest.raises(ValueError, match="Non-finite"):
        graded_network(network)


@pytest.mark.parametrize(
    "overrides",
    [{"netOffset": [0, 0]}, {"projection": "EPSG:32629"}, {"cols": 3}, {"step": 0}],
)
def test_wrong_location_or_grid_never_published(network: Path, overrides: dict) -> None:
    write_grid(network.parent, [100, 107, 100, 107], **overrides)
    with pytest.raises(ValueError):
        graded_network(network)
    assert not list(network.parent.glob("*.graded.net.xml"))
    assert not list(network.parent.glob(".grade-*"))


def test_other_networks_pass_through_without_loading_terrain(tmp_path: Path) -> None:
    other = tmp_path / "other.net.xml"
    assert graded_network(other) == other
