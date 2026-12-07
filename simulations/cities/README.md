# City twins

One folder per city: `city.toml` (validated by `tazyn_city.config`) and the OpenStreetMap extract it uses.

| City | Extract | Date | Contents |
|---|---|---|---|
| [Taza, Morocco](taza/city.toml) | `taza/taza.osm.xml` | 2026-12-06 | all drivable streets in the urban commune (OSM relation 2758251) |

```bash
python tools/tazyn.py city build taza              # OSM -> SUMO network + smart junctions
python tools/tazyn.py city run taza --hours 6-10   # assumed morning-rush demand, headless baseline
python tools/tazyn.py city fetch-osm taza          # refresh the extract (network); review the diff
```

## What is real and what is not

- **Real:** the street network, from OpenStreetMap.
- **Assumed:** every traffic volume and the hourly profile (`[demand]` in `city.toml`). No public urban
  traffic counts exist for Taza.
- **Simulated:** all signals, sensors and vehicles. Nothing connects to real equipment.

## Licence and attribution

The `*.osm.xml` files are extracts of OpenStreetMap data, **© OpenStreetMap contributors**, available under
the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). They are *not* covered by
the repository's Apache-2.0 licence. Any map or dataset derived from them and shown publicly must carry the
attribution "© OpenStreetMap contributors". See <https://www.openstreetmap.org/copyright>.

Simulation uses [Eclipse SUMO](https://eclipse.dev/sumo/) (EPL-2.0), installed as a Python dependency, not
bundled. Design decision: [ADR-0010](../../docs/decisions/ADR-0010-city-twin-sumo-osm.md).
