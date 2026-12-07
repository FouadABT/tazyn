# intersections

The MVP uses one synthetic four-way intersection, `int:demo-4way-01`, defined in code
(`packages/domain-contracts/src/tazyn_contracts/demo.py`): approaches N/S (signal group NS) and E/W (signal group EW),
one lane each, NS ⟂ EW conflict. Timing: `edge/qnx-controller/config/demo_intersection.conf` (illustrative values).
Real geometry (SUMO `.net.xml`, GeoJSON) will live here once available.
