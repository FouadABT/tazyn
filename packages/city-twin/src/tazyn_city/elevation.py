"""Add the dashboard's offline terrain to a private, simulation-only SUMO network.

SUMO positions and lane lengths remain horizontal metres. Only the lane shape
attributes change. Use the continuous surface at crossings too: the display's
heading-dependent bridge/tunnel offsets can jump between connected lanes.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
from array import array
from dataclasses import dataclass
from pathlib import Path
from xml.parsers import expat

from pyproj import CRS

from .config import cities_root

_TERRAIN = cities_root().parents[1] / "apps/command-center/public/taza"
_VERSION = b"taza-graded-network-v1"
_MAX_STEP = 15.0
_SHAPE = re.compile(rb"""\sshape\s*=\s*(["'])(.*?)\1""", re.DOTALL)


@dataclass(frozen=True)
class _Field:
    x0: float
    y0: float
    step: float
    cols: int
    rows: int
    values: array[float]

    @classmethod
    def load(cls, meta: dict, raw: bytes) -> _Field:
        cols, rows = meta["cols"], meta["rows"]
        if (
            meta["projection"] != "EPSG:32630"
            or meta["encoding"] != "Float32 little-endian, row-major east then north"
            or not isinstance(cols, int)
            or not isinstance(rows, int)
            or min(cols, rows) < 2
            or len(raw) != 4 * rows * cols
            or not all(math.isfinite(meta[key]) for key in ("x0", "y0", "step"))
            or meta["step"] <= 0
        ):
            raise ValueError("Invalid Taza elevation grid or projection")
        source = array("f", raw)
        if sys.byteorder != "little":
            source.byteswap()
        if not all(map(math.isfinite, source)):
            raise ValueError("Non-finite Taza elevation")
        # One pass, keeping raw neighbours and float32 rounding exactly as createField in height.ts.
        values = source[:]
        for j in range(1, rows - 1):
            for q in range(j * cols + 1, (j + 1) * cols - 1):
                values[q] = (4 * source[q] + source[q + cols] + source[q - cols] + source[q + 1] + source[q - 1]) / 8
        return cls(meta["x0"], meta["y0"], meta["step"], cols, rows, values)

    def at(self, x: float, y: float) -> float:
        """Interpolate the two triangles sharing the SW-NE diagonal of each terrain cell."""
        east = max(0, min(self.cols - 1, (x - self.x0) / self.step))
        north = max(0, min(self.rows - 1, (y - self.y0) / self.step))
        i, j = min(self.cols - 2, int(east)), min(self.rows - 2, int(north))
        u, v = east - i, north - j
        q, z = j * self.cols + i, self.values
        return (
            (1 - max(u, v)) * z[q]
            + min(u, v) * z[q + self.cols + 1]
            + ((u - v) * z[q + 1] if u >= v else (v - u) * z[q + self.cols])
        )

    def lane(self, shape: str) -> bytes:
        points: list[str] = []
        previous = None
        for token in shape.split():
            sx, sy, *_ = token.split(",")
            x, y = float(sx), float(sy)
            if previous is not None:
                ax, ay = previous
                dx, dy = x - ax, y - ay
                steps = math.ceil(math.hypot(dx, dy) / _MAX_STEP)
                for n in range(1, steps):
                    px, py = ax + dx * n / steps, ay + dy * n / steps
                    points.append(f"{px:.8f},{py:.8f},{self.at(px, py):.6f}")
            points.append(f"{sx},{sy},{self.at(x, y):.6f}")
            previous = x, y
        if len(points) < 2:
            raise ValueError("Incomplete SUMO lane shape")
        return " ".join(points).encode("ascii")


def _write_network(source: bytes, meta: dict, field: _Field, output: io.BufferedIOBase) -> None:
    # Locate actual lane tags with Expat, copying all other bytes (including junctions and connections) unchanged.
    parser = expat.ParserCreate()
    cursor = 0
    located = False

    def start(tag: str, attrs: dict[str, str]) -> None:
        nonlocal cursor, located
        if tag == "location":
            offset = list(map(float, attrs["netOffset"].split(",")))
            if offset != meta["netOffset"] or CRS.from_user_input(attrs["projParameter"]).to_epsg() != 32630:
                raise ValueError("Taza elevation grid and SUMO network use different coordinates")
            located = True
        elif tag == "lane":
            pos = parser.CurrentByteIndex
            match = _SHAPE.search(source, pos, source.index(b">", pos))
            if not located or not match:
                raise ValueError("Missing SUMO location or lane shape")
            output.write(source[cursor : match.start(2)])
            output.write(field.lane(attrs["shape"]))
            cursor = match.end(2)

    parser.StartElementHandler = start
    parser.Parse(source, True)
    if not cursor:
        raise ValueError("Taza SUMO network has no lanes")
    output.write(source[cursor:])


def graded_network(net_path: Path) -> Path:
    """Resolve a content-addressed sibling for Taza. Other networks pass through untouched."""
    if net_path.name != "taza.net.xml":
        return net_path
    metadata = (_TERRAIN / "terrain.json").read_bytes()
    meta = json.loads(metadata)
    raw = (_TERRAIN / "terrain.bin").read_bytes()
    if hashlib.sha256(raw).hexdigest() != meta["sha256"]:
        raise ValueError("Taza terrain.bin checksum mismatch")

    source = net_path.read_bytes()
    key = hashlib.sha256(_VERSION + metadata)
    key.update(source)
    cache = net_path.with_name(f"taza-{key.hexdigest()[:24]}.graded.net.xml")
    if cache.is_file():
        return cache

    field = _Field.load(meta, raw)
    # Concurrent runs have independent temporary files and publish only complete XML.
    with tempfile.TemporaryDirectory(dir=net_path.parent, prefix=".grade-") as staging:
        temp = Path(staging) / cache.name
        with temp.open("wb") as stream:
            _write_network(source, meta, field, stream)
        if not cache.exists():
            try:
                temp.replace(cache)
            except PermissionError:
                if not cache.is_file():  # Windows: a concurrent writer may have won and SUMO opened its copy.
                    raise
    return cache


def slope_summary(graded_path: Path) -> dict[str, float | int]:
    """Report unweighted segment grades (% rise/run), including internal lanes and excluding zero-length pairs."""
    grades: list[float] = []
    lanes = 0
    low, high = math.inf, -math.inf
    for _, element in ET.iterparse(graded_path):  # noqa: S314 - local netconvert output
        if element.tag == "lane":
            lanes += 1
            previous = None
            for point in element.attrib["shape"].split():
                x, y, z = map(float, point.split(","))
                low, high = min(low, z), max(high, z)
                if previous is not None:
                    px, py, pz = previous
                    run = math.hypot(x - px, y - py)
                    if run > 0:
                        grades.append(abs(z - pz) * 100 / run)
                previous = x, y, z
        element.clear()
    if not grades:
        raise ValueError("Network contains no graded lane segments")
    grades.sort()
    return {
        "lanes": lanes,
        "segments": len(grades),
        "min_elevation_m": low,
        "max_elevation_m": high,
        "p50_abs_grade_pct": grades[math.ceil(0.50 * len(grades)) - 1],
        "p95_abs_grade_pct": grades[math.ceil(0.95 * len(grades)) - 1],
        "p99_abs_grade_pct": grades[math.ceil(0.99 * len(grades)) - 1],
        "max_abs_grade_pct": grades[-1],
    }
