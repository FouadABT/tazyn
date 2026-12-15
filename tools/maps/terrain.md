# Taza elevation surface

The 3D map and the Taza traffic simulator read [terrain.json](../../apps/command-center/public/taza/terrain.json)
and [terrain.bin](../../apps/command-center/public/taza/terrain.bin) locally. Both work offline.
Elevation comes from the [Copernicus GLO-30 Public 2021 surface model](https://registry.opendata.aws/copernicus-dem/).
It can include vegetation, roofs and infrastructure. Lane gradients are estimates, especially on short
segments. The surface cannot establish surveyed road grades or bridge clearance.

## Rebuild

Use Python 3.12 and uv from the repository root. Generate the Taza SUMO network first if
`artifacts/city/taza/taza.net.xml` is missing. The script reads its coordinate offset and checks its projection.

The first run fetches two public GeoTIFFs from AWS into `artifacts/terrain/`. It checks both SHA-256 hashes
before decoding them. uv resolves the script's pinned NumPy and Rasterio packages in an isolated environment.

```sh
uv run tools/maps/terrain.py --download
```

With the source tiles and uv packages cached, regenerate and validate without network access.

```sh
uv run --offline tools/maps/terrain.py
python tools/maps/terrain.py --check
```

The second command also works on a clean checkout with only Python and the bundled pair. It checks byte length,
finite values, plausible range, four corner heights and a downtown height against independently sampled raw pixels.
The 8 m tolerance at those five points accounts for smoothing and nearest-pixel selection. It then checks the
manifest, including the SHA-256 of the entire binary. The tolerance applies only to this regression check.

## Coordinates and sampling

The [AWS tile layout](https://copernicus-dem-30m.s3.amazonaws.com/readme.html) supplies adjacent 1° point
rasters N34 W005 and N34 W004. Both are mosaicked in WGS84 before cubic spline resampling, so the interpolation
crosses longitude 4° W. Rasterio's pixel corners are offset by half a target cell to align the sample centres.
No missing elevations are synthesized. All heights are metres above the
[EGM2008 geoid](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM.html).

Each sample is a little-endian Float32. At byte offset `4 * (row * cols + col)`, local SUMO coordinates
are `x0 + col * step` east and `y0 + row * step` north. Both axes increase from the southwest corner.
Subtract the manifest's `netOffset` from those local coordinates to get EPSG:32630 easting and northing.
The 1001 × 1001 grid spans 30 km by 30 km and extends at least 8 km beyond each network edge.

## From surface to simulated traffic

[The map](../../apps/command-center/src/lib/geo/height.ts) and
[the simulator](../../packages/city-twin/src/tazyn_city/elevation.py) smooth interior samples once.
The centre has weight four and its four direct neighbours each have weight one. Each cell splits
along its southwest-to-northeast diagonal for linear interpolation within each triangle.

For Taza, the simulator adds elevation to every lane shape and inserts points at most 15 m apart.
This samples long straights without increasing the underlying grid resolution. Visual bridge and
tunnel offsets stay in the browser. [ADR-0018](../../docs/decisions/ADR-0018-taza-road-grades.md)
explains the choice of SUMO vehicle model.

The simulator checks the binary checksum, projection and coordinate offset. It publishes
`taza-<hash>.graded.net.xml` atomically beside `taza.net.xml`. Runs reuse this file while the
original network, terrain manifest including its data checksum, and converter version match.

## Verify the effect of hills

With the workspace dependencies installed, build the base network if missing and run the
[isolated comparison](verify_grades.py) from the repository root.

```sh
python tools/tazyn.py city build taza
uv run python tools/maps/verify_grades.py
```

The script stages private network copies and starts a single car from rest in each direction on
Avenue Mohammed V. It compares flat and graded runs with the same vehicle settings and seed.
It checks the slope and elevation change, then verifies that after three seconds the uphill car
is slower and covers less distance than its flat reference. The downhill case checks the reverse.
This host experiment tests modeled vehicle dynamics only.

## Distribution

The [Copernicus licensing and citation guidelines](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)
require the modified-data notice. Keep the `attribution` text in [terrain.json](../../apps/command-center/public/taza/terrain.json)
with the binary and display it in map credits when distributing the visualization. The data retains its own licence.
