"""Fetch a city's drivable street network from OpenStreetMap (Overpass API).

The extract is committed next to city.toml so builds are reproducible offline; refresh it on purpose
with `python -m tazyn_city fetch-osm <city>`. Map data © OpenStreetMap contributors, ODbL 1.0.
"""

from __future__ import annotations

import time
import urllib.parse
import urllib.request
from pathlib import Path

from .config import CityConfig

MIRRORS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
)
USER_AGENT = "tazyn-city/0.1 (open-source traffic research prototype)"


def overpass_query(cfg: CityConfig) -> str:
    classes = "|".join(cfg.city.road_classes)
    return (
        f"[out:xml][timeout:180];area({cfg.city.osm_area_id})->.a;"
        f'(way["highway"~"^({classes})$"](area.a););(._;>;);out body;'
    )


def fetch_osm(cfg: CityConfig, out: Path | None = None, attempts: int = 5) -> Path:
    out = out or cfg.osm_path
    body = urllib.parse.urlencode({"data": overpass_query(cfg)}).encode()
    wait, last = 10.0, "no attempt"
    for _ in range(attempts):
        for url in MIRRORS:
            # Only the fixed https MIRRORS above are ever opened.
            req = urllib.request.Request(url, data=body, headers={"User-Agent": USER_AGENT})  # noqa: S310
            try:
                with urllib.request.urlopen(req, timeout=200) as r:  # noqa: S310
                    data = r.read()
            except OSError as exc:
                last = f"{url}: {exc}"
                continue
            # Overpass error pages are XML/HTML too: require real map content.
            if b"<osm " in data[:500] and b"<way " in data:
                out.write_bytes(data)
                return out
            last = f"{url}: not an OSM extract ({data[:120]!r})"
        time.sleep(wait)
        wait *= 2
    raise RuntimeError(f"Overpass unavailable after {attempts} rounds; last: {last}")
