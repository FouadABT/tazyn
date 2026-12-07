"""City twin: configuration validation and a real network build of Taza from the committed OSM extract."""

from pathlib import Path

import pytest
from pydantic import ValidationError

from tazyn_city.config import DemandProfile, load_city
from tazyn_city.geometry import network_geometry
from tazyn_city.network import build_network, network_summary


def test_taza_config_loads_and_is_labelled():
    cfg = load_city("taza")
    assert cfg.city.id == "city:taza"
    assert cfg.osm_path.exists(), "committed OSM extract missing"
    assert "OpenStreetMap" in cfg.city.attribution
    assert len(cfg.smart_junction) == 5
    assert cfg.demand.vehicles_in_hour(8) == cfg.demand.peak_vehicles_per_hour  # profile peak = 1.0


@pytest.mark.parametrize(
    "profile",
    [[0.5] * 24, [1.0] * 23, [1.0] + [1.2] * 23, [-0.1] + [1.0] * 23],
)
def test_demand_profile_rejects_invalid_shapes(profile):
    with pytest.raises(ValidationError):
        DemandProfile(peak_vehicles_per_hour=100, seed=1, min_trip_m=0, fringe_factor=1, profile=profile)


def test_taza_network_builds_with_all_smart_junctions(tmp_path: Path):
    cfg = load_city("taza")
    net, junctions = build_network(cfg, tmp_path)
    assert [j.id for j in junctions] == [j.id for j in cfg.smart_junction]
    assert all(j.snap_m <= cfg.network.max_snap_m for j in junctions)
    assert len({j.sumo_id for j in junctions}) == len(junctions)  # no two share a junction
    s = network_summary(net)
    assert s["traffic_lights"] == len(junctions)  # only TAZYN's simulated signals, no guessed ones
    assert s["edges"] > 5000  # the whole city, not only main roads

    # Map geometry with road attributes (lanes, speed, capacity estimate, data source).
    geo = network_geometry(cfg, net)
    streets = geo["streets"]
    assert len(streets) > 5000
    assert all(st["l"][0] >= 1 and st["l"][1] >= 0 for st in streets)
    assert all(st["cap"] == (st["l"][0] + st["l"][1]) * cfg.network.lane_capacity_vph for st in streets)
    # One-way streets mapped against the drawing direction must not be dropped (bug found 2026-12-06).
    assert sum(1 for st in streets if st["l"][1] == 0) > 200
    # Lane counts mapped in OSM are flagged separately from class defaults.
    assert 0 < sum(st["ls"] for st in streets) < len(streets)
    assert any(st["l"] == [2, 2] and "Bir Anzaren" in st["n"] for st in streets)


def test_vehicle_mix_must_be_known_types_summing_to_one(tmp_path: Path):
    from tazyn_city.vehicles import write_vtypes

    xml = write_vtypes(tmp_path / "v.xml", load_city("taza").demand.vehicle_mix).read_text(encoding="utf-8")
    assert all(f'id="{t}"' in xml for t in ("car", "taxi", "motorcycle", "van", "truck", "bus"))
    with pytest.raises(ValueError, match="unknown vehicle types"):
        write_vtypes(tmp_path / "bad.xml", {"tank": 1.0})
    base = {"peak_vehicles_per_hour": 10, "seed": 1, "min_trip_m": 0, "fringe_factor": 1, "profile": [1.0] * 24}
    with pytest.raises(ValidationError):
        DemandProfile(**base, vehicle_mix={"car": 0.5})


def test_parking_guidance_prefers_nearest_free_and_reports_full():
    from tazyn_city.parking import ParkingArea, nearest_with_space

    a = ParkingArea("pa_0", "near", "lot", 10, "assumed", "e1", 0.0, 0.0, "")
    b = ParkingArea("pa_1", "far", "lot", 10, "assumed", "e2", 300.0, 0.0, "")
    assert nearest_with_space([a, b], {"pa_0": 2, "pa_1": 5}, 10, 0, 900) == (a, False)
    assert nearest_with_space([a, b], {"pa_0": 0, "pa_1": 5}, 10, 0, 900) == (b, True)  # redirected
    assert nearest_with_space([a, b], {"pa_0": 0, "pa_1": 0}, 10, 0, 900) == (None, True)
    assert nearest_with_space([a, b], {"pa_0": 5, "pa_1": 5}, 5000, 0, 900) == (None, False)  # nothing nearby


def test_taza_parking_signs_and_population_layers(tmp_path: Path):
    import sumolib

    from tazyn_city.parking import build_parking
    from tazyn_city.signs import derive_signs

    cfg = load_city("taza")
    net_path, junctions = build_network(cfg, tmp_path)
    net = sumolib.net.readNet(str(net_path))
    areas = build_parking(cfg, net, net_path.parent)
    assert len(areas) >= 10 and {a.kind for a in areas} == {"lot", "street"}
    assert all(a.capacity_source == "assumed" for a in areas)  # OSM has no capacities for Taza: must say so
    assert (net_path.parent / "parking.add.xml").read_text(encoding="utf-8").count("<parkingArea ") == len(areas)

    signs = derive_signs(cfg, net, {j.sumo_id for j in junctions})
    kinds = {(s["k"], s["s"]) for s in signs}
    assert ("crossing", "mapped") in kinds and ("yield", "suggested") in kinds and ("no_entry", "suggested") in kinds
    # nothing derived by rule may be presented as mapped
    assert all(s["s"] == "mapped" for s in signs if s["k"] == "crossing")
    assert all(s["s"] != "mapped" for s in signs if s["k"] != "crossing")

    pop = network_geometry(cfg, net_path)["population"]
    assert abs(sum(c[2] for c in pop["cells"]) - cfg.city.population) < 0.001 * cfg.city.population
    assert "estimate" in pop["method"]
