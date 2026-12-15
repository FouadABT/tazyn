# /// script
# requires-python = ">=3.12"
# dependencies = ["pyarrow==22.0.0", "pyproj==3.8.0", "shapely==2.1.2"]
# ///
"""Export the Overture outer building rings for the Taza SUMO map. See buildings.md."""

import argparse
import hashlib
import json
import math
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

import shapely
from pyproj import Transformer
from shapely import Polygon

ROOT = Path(__file__).resolve().parents[2]
NET = ROOT / "artifacts/city/taza/taza.net.xml"
OUTPUT = ROOT / "apps/command-center/public/taza/buildings.json"
RELEASE = "2026-11-18.0"
# Only this object intersects Taza in the release STAC building index.
OBJECT = (
    f"overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/"
    "part-00111-3339969d-dff6-5e42-8679-e2d470226250-c000.zstd.parquet"
)
SOURCE = f"Overture Maps Foundation {RELEASE} · © OpenStreetMap contributors · Microsoft ML Buildings · ODbL 1.0"
BOUNDS = (-4.090827, 34.177002, -3.946997, 34.286246)
OFFSET = (-399502.80, -3782250.67)
PROJECTION = Transformer.from_crs(4326, 32630, always_xy=True)
type Row = list[float | int | None]


def check_network() -> None:
    """A different SUMO region requires a fresh spatial index lookup and origin."""
    with NET.open("rb") as file:
        for _, tag in ET.iterparse(file, events=("start",)):  # noqa: S314 - local SUMO build
            if tag.tag != "location":
                continue
            if (
                tuple(map(float, tag.attrib["netOffset"].split(","))) == OFFSET
                and tuple(map(float, tag.attrib["origBoundary"].split(","))) == BOUNDS
                and tag.attrib["projParameter"] == "+proj=utm +zone=30 +ellps=WGS84 +datum=WGS84 +units=m +no_defs"
            ):
                return
            break
    raise ValueError("SUMO location changed. Review the source files, bounds, projection and offset.")


def footprints() -> list[Row]:
    import pyarrow.dataset as ds
    import pyarrow.fs as fs

    west, south, east, north = BOUNDS
    objects = ds.dataset([OBJECT], filesystem=fs.S3FileSystem(region="us-west-2", anonymous=True), format="parquet")
    selected = objects.to_table(
        columns=["id", "sources", "geometry", "height", "num_floors"],
        filter=(
            (ds.field("bbox", "xmin") < east)
            & (ds.field("bbox", "xmax") > west)
            & (ds.field("bbox", "ymin") < north)
            & (ds.field("bbox", "ymax") > south)
        ),
    ).sort_by("id")
    credits = Counter((s["dataset"], s["license"]) for sources in selected["sources"].to_pylist() for s in sources)
    if credits != {("OpenStreetMap", "ODbL-1.0"): 542, ("Microsoft ML Buildings", "ODbL-1.0"): 10745}:
        raise ValueError(f"Unexpected source data. Review attribution and spatial selection: {credits}")

    clipped = shapely.intersection(shapely.from_wkb(selected["geometry"].to_pylist()), shapely.box(*BOUNDS))
    projected = shapely.transform(clipped, PROJECTION.transform, interleaved=False)
    local = shapely.transform(projected, lambda xy: xy + OFFSET)
    shapes = shapely.orient_polygons(shapely.normalize(shapely.set_precision(local, 0.1)))
    rows = []
    for shape, height, floors in zip(
        shapes, selected["height"].to_pylist(), selected["num_floors"].to_pylist(), strict=True
    ):
        for part in shapely.get_parts(shape):
            if isinstance(part, Polygon) and not part.is_empty:
                ring = [round(v, 1) for point in part.exterior.coords[:-1] for v in point]
                rows.append([height or (-floors if floors else None), *ring])
    return rows


def validate(rows: list[Row]) -> None:
    west, south, east, north = BOUNDS
    tolerance = 0.000001  # degrees, allows for rounding to 0.1 m
    if not rows:
        raise ValueError("No footprints")
    seen = set()
    for i, (height, *xy) in enumerate(rows):
        if height is not None and (not math.isfinite(height) or height == 0 or (height < 0 and height % 1)):
            raise ValueError(f"Invalid height at {i}")
        if len(xy) < 6 or len(xy) % 2 or any(n is None or not math.isfinite(n) or round(n, 1) != n for n in xy):
            raise ValueError(f"Invalid coordinates at {i}")
        points = list(zip(xy[::2], xy[1::2], strict=True))
        polygon = Polygon(points)
        if points[0] == points[-1] or not polygon.is_valid or not polygon.exterior.is_ccw or tuple(xy) in seen:
            raise ValueError(f"Invalid or duplicate outer ring at {i}")
        seen.add(tuple(xy))
        lon, lat = PROJECTION.transform(
            [x - OFFSET[0] for x in xy[::2]], [y - OFFSET[1] for y in xy[1::2]], direction="INVERSE"
        )
        if (
            min(lon) < west - tolerance
            or max(lon) > east + tolerance
            or min(lat) < south - tolerance
            or max(lat) > north + tolerance
        ):
            raise ValueError(f"Footprint {i} outside Taza")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate the bundled data offline")
    args = parser.parse_args()
    if not args.check or NET.exists():
        check_network()
    if args.check:
        data = OUTPUT.read_bytes()
        document = json.loads(data)
        if document["source"] != SOURCE:
            raise ValueError("Unexpected source attribution")
        rows = document["buildings"]
        validate(rows)
    else:
        rows = footprints()
        validate(rows)
        data = json.dumps({"source": SOURCE, "buildings": rows}, ensure_ascii=False, separators=(",", ":")).encode()
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_bytes(data)
    print(f"{len(rows)} rings, {len(data)} bytes, SHA-256 {hashlib.sha256(data).hexdigest()}")


if __name__ == "__main__":
    main()
