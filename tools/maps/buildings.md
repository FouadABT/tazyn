# Taza building footprints

[buildings.json](../../apps/command-center/public/taza/buildings.json) is an adapted
[Overture Maps Foundation buildings](https://docs.overturemaps.org/guides/buildings/) dataset,
release [2026-11-18.0](https://docs.overturemaps.org/blog/2026/11/18/release-notes/).
This data file is distributed under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Please retain attribution when distributing or displaying it.

The [source credits](https://docs.overturemaps.org/attribution/) for this extract are
© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (542 records) and
[Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints)
(10,745 records), via Overture Maps Foundation. Both sources carry ODbL 1.0.
Machine-detected roof outlines can miss buildings or overlap streets. These data provide visual context only.

## Rebuild

Run from the repository root with uv and a local SUMO network at
`artifacts/city/taza/taza.net.xml`. The script uses an isolated Python environment.
Rebuilding requires a connection to public S3. The bundled file works offline.

```sh
uv run --script tools/maps/buildings.py
uv run --script tools/maps/buildings.py --check
```

The pinned object in [buildings.py](buildings.py) is the sole GeoParquet file covering Taza.
To review a future release, filter its [STAC index](https://stac.overturemaps.org/2026-11-18.0/collections.parquet)
for `collection=building` and bounding boxes intersecting SUMO's `origBoundary`.
Update the object paths, source and license checks together. Old releases may rotate out of public storage.

The exporter clips polygons to the geographic envelope, transforms longitude and latitude
to WGS84 / UTM zone 30N (EPSG 32630), adds SUMO's `netOffset` and rounds to 0.1 m.
Each row is `[height, x1, y1, x2, y2, …]` in east and north metres. The outer ring runs
counterclockwise and omits its closing point. Heights in metres are positive, a negative
value gives storeys, and null means unknown. All 11,287 outlines lack heights.
One records two floors. Any rendered heights are estimates.

The offline check validates the attribution, coordinate precision, ring orientation, validity,
uniqueness and inverse projection against the original envelope. It also checks the projection
and offsets against the network when available. The bundled export is 992,423 bytes, SHA-256
`486a74153b7105dd6d445692986bd0b0e557ecfbf266ef4c155ecf6cf4c31e86`.
