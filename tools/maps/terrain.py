# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["numpy==2.4.6", "rasterio==1.4.4"]
# ///
"""Prepare the offline Copernicus elevation surface for Taza. See terrain.md."""

import argparse
import hashlib
import json
import math
import shutil
import urllib.request
from array import array
from contextlib import ExitStack
from pathlib import Path
from sys import byteorder
from xml.etree.ElementTree import iterparse

ROOT = Path(__file__).resolve().parents[2]
NETWORK = ROOT / "artifacts/city/taza/taza.net.xml"
CACHE = ROOT / "artifacts/terrain"
OUTPUT = ROOT / "apps/command-center/public/taza"
TILES = {
    "Copernicus_DSM_COG_10_N34_00_W005_00_DEM": "a8c8b3744bb6d0c26d51d45440a8e8249a54d0f8a0d33f01d8f22473936f2519",
    "Copernicus_DSM_COG_10_N34_00_W004_00_DEM": "05a5b30a193ca2eea717c56beb72f2102d8d55b08b3477da5dd805e5dc5f0f90",
}
SOURCE = "Copernicus DEM GLO-30 Public (2021)"
LICENSE = (
    "https://dataspace.copernicus.eu/explore-data/data-collections/"
    "copernicus-contributing-missions/collections-description/COP-DEM"
)
ATTRIBUTION = (
    "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 "
    "provided under COPERNICUS by the European Union and ESA; all rights reserved."
)
X0, Y0, STEP, COLS, ROWS = -8340, -8940, 30, 1001, 1001
CRS = "EPSG:32630"


def offset() -> tuple[float, float]:
    """SUMO adds netOffset to projected coordinates, so subtract it to recover UTM."""
    with NETWORK.open("rb") as f:
        # Only the locally generated SUMO network header is read here.
        records = iterparse(f, events=("start",))  # noqa: S314
        location = next(elem for _, elem in records if elem.tag == "location")
    params = location.attrib["projParameter"].split()
    if not {"+proj=utm", "+zone=30", "+datum=WGS84"}.issubset(params) or "+south" in params:
        raise ValueError("Expected the Taza WGS84 / UTM 30N network")
    west, south, east, north = map(float, location.attrib["convBoundary"].split(","))
    margins = west - X0, south - Y0, X0 + STEP * (COLS - 1) - east, Y0 + STEP * (ROWS - 1) - north
    if not all(6000 < edge < 9000 for edge in margins):
        raise ValueError(f"Check the Taza terrain extent, margins in metres are {margins}")
    dx, dy = map(float, location.attrib["netOffset"].split(","))
    return dx, dy


def tile(name: str, download: bool) -> Path:
    path = CACHE / f"{name}.tif"
    if download and not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        url = f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif"
        # Only request fixed public tile names over HTTPS. Check the digest before opening any TIFF.
        with urllib.request.urlopen(url, timeout=120) as src, path.open("xb") as dst:
            shutil.copyfileobj(src, dst)
    if not path.exists():
        raise FileNotFoundError(f"Missing {path}. Use --download to fetch the public tiles.")
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != TILES[name]:
            raise ValueError(f"Source checksum mismatch: {path}")
    return path


def generate(dx: float, dy: float, download: bool) -> bytes:
    import numpy as np
    import rasterio
    from rasterio.merge import merge
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    with ExitStack() as stack:
        sources = [stack.enter_context(rasterio.open(tile(name, download))) for name in TILES]
        # Mosaic before sampling so the spline spans the tile seam at longitude -4.
        if any(src.crs.to_epsg() != 4326 or src.tags().get("AREA_OR_POINT") != "Point" for src in sources):
            raise ValueError("Unexpected Copernicus source georeferencing")
        mosaic, transform = merge(sources)

    # GDAL addresses pixel corners. Our grid gives the centres, with row zero at the south.
    west = X0 - dx - STEP / 2
    north = Y0 - dy + STEP * (ROWS - 0.5)
    surface = np.empty((ROWS, COLS), dtype=np.float32)
    reproject(
        source=mosaic[0],
        destination=surface,
        src_transform=transform,
        src_crs="EPSG:4326",
        dst_transform=from_origin(west, north, STEP, STEP),
        dst_crs=CRS,
        dst_nodata=np.nan,
        resampling=Resampling.cubic_spline,
    )
    return surface[::-1].astype("<f4", copy=False).tobytes()


def metadata(data: bytes, dx: float, dy: float) -> dict[str, object]:
    if len(data) != ROWS * COLS * 4:
        raise ValueError("Incorrect terrain byte length")
    values = array("f", data)
    if byteorder != "little":
        values.byteswap()
    if not all(math.isfinite(value) for value in values):
        raise ValueError("Incomplete terrain coverage")
    low, high = min(values), max(values)
    if not (0 < low < 450 and 1000 < high < 2500):
        raise ValueError(f"Implausible Taza elevation range {low} to {high}")
    # Independent nearest raw source pixels (column, row, elevation). Allow for spline
    # smoothing on slopes. A flipped row or transposed grid must fail even if its hash matches.
    controls = [(0, 0, 1820.56), (1000, 0, 1014.01), (0, 1000, 699.84), (1000, 1000, 806.12), (553, 502, 453.25)]
    for col, row, reference in controls:
        if abs(values[row * COLS + col] - reference) > 8:
            raise ValueError(f"Incorrect terrain height at ({col}, {row})")
    return {
        "x0": X0,
        "y0": Y0,
        "step": STEP,
        "cols": COLS,
        "rows": ROWS,
        "min": low,
        "max": high,
        "source": SOURCE,
        "url": "https://registry.opendata.aws/copernicus-dem/",
        "attribution": ATTRIBUTION,
        "license": LICENSE,
        "projection": CRS,
        "netOffset": [dx, dy],
        "elevation": "metres above EGM2008 geoid",
        "encoding": "Float32 little-endian, row-major east then north",
        "resampling": "cubic spline",
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--download", action="store_true", help="fetch missing source tiles before building")
    mode.add_argument("--check", action="store_true", help="validate bundled assets offline with only Python")
    options = parser.parse_args()
    binary, manifest = OUTPUT / "terrain.bin", OUTPUT / "terrain.json"
    if options.check:
        dx, dy = offset() if NETWORK.exists() else (-399502.80, -3782250.67)
        info = metadata(binary.read_bytes(), dx, dy)
        if info != json.loads(manifest.read_text(encoding="utf-8")):
            raise ValueError("Terrain manifest does not match bundled elevations or Taza coordinates")
    else:
        dx, dy = offset()
        data = generate(dx, dy, options.download)
        info = metadata(data, dx, dy)
        OUTPUT.mkdir(parents=True, exist_ok=True)
        binary.write_bytes(data)
        manifest.write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"{COLS} x {ROWS}, {STEP} m, {info['min']} to {info['max']} m, SHA-256 {info['sha256']}")


if __name__ == "__main__":
    main()
