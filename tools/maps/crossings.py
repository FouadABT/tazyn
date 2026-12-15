"""Export the mapped spans only. SUMO can merge several kilometres of ways into a single road edge."""

import json
import xml.etree.ElementTree as ET
from pathlib import Path

import sumolib


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    net = sumolib.net.readNet(str(root / "artifacts/city/taza/taza.net.xml"))
    osm = ET.parse(root / "simulations/cities/taza/taza.osm.xml")  # noqa: S314 - checked-in extract
    nodes = {node.attrib["id"]: (float(node.attrib["lon"]), float(node.attrib["lat"])) for node in osm.iter("node")}
    spans = []
    for way in osm.iter("way"):
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in way.iter("tag")}
        kind = next((key for key in ("bridge", "tunnel") if tags.get(key, "no") != "no"), None)
        if kind:
            xy = [net.convertLonLat2XY(*nodes[node.attrib["ref"]]) for node in way.iter("nd")]
            spans.append(
                {
                    "osm": way.attrib["id"],
                    "kind": kind,
                    "layer": int(tags["layer"]),
                    "p": [round(v, 2) for pt in xy for v in pt],
                }
            )
    lon, lat = net.convertXY2LonLat(7500, 5650)
    data = {"anchor": [lon, lat], "spans": spans}
    path = root / "apps/command-center/public/taza/crossings.json"
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
