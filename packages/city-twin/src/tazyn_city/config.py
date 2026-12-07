"""City configuration (simulations/cities/<city>/city.toml), validated strictly."""

from __future__ import annotations

import tomllib
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, field_validator

from tazyn_contracts.common import EntityId


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class CityInfo(_Strict):
    id: EntityId
    name: str
    country: str = Field(min_length=2, max_length=2)
    osm_area_id: int = Field(gt=3_600_000_000)
    osm_extract: str
    osm_extract_date: str
    attribution: str
    road_classes: tuple[str, ...] = Field(min_length=1)
    poi_extract: str
    population: int = Field(gt=0)
    population_source: str


class SmartJunction(_Strict):
    id: EntityId
    name: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class NetworkOptions(_Strict):
    max_snap_m: float = Field(default=30.0, gt=0, le=500)
    # ASSUMPTION: planning capacity of one urban lane, vehicles/hour (see city.toml).
    lane_capacity_vph: int = Field(default=900, ge=100, le=2400)


class DemandProfile(_Strict):
    peak_vehicles_per_hour: int = Field(gt=0, le=50_000)
    seed: int
    min_trip_m: float = Field(ge=0)
    fringe_factor: float = Field(ge=1)
    profile: tuple[float, ...]
    vehicle_mix: dict[str, float]

    @field_validator("vehicle_mix")
    @classmethod
    def _mix(cls, v: dict[str, float]) -> dict[str, float]:
        if not v or any(x < 0 for x in v.values()) or abs(sum(v.values()) - 1) > 1e-6:
            raise ValueError("vehicle_mix shares must be >= 0 and sum to 1")
        return v

    @field_validator("profile")
    @classmethod
    def _24_hours(cls, v: tuple[float, ...]) -> tuple[float, ...]:
        if len(v) != 24 or any(not 0 <= x <= 1 for x in v) or max(v) != 1:
            raise ValueError("profile needs 24 hourly shares in [0, 1] with a peak of exactly 1")
        return v

    def vehicles_in_hour(self, hour: int) -> int:
        return round(self.peak_vehicles_per_hour * self.profile[hour % 24])


class PopulationOptions(_Strict):
    cell_m: int = Field(default=300, ge=100, le=1000)


class ParkingOptions(_Strict):
    lot_capacity: int = Field(gt=0, le=2000)
    street_capacity: int = Field(gt=0, le=500)
    street_parking_at: tuple[str, ...] = ()
    share_of_car_trips: float = Field(ge=0, le=1)
    max_walk_m: float = Field(gt=0)
    stay_min_s: int = Field(gt=0)
    stay_max_s: int = Field(gt=0)


class CityConfig(_Strict):
    city: CityInfo
    smart_junction: tuple[SmartJunction, ...] = ()
    network: NetworkOptions = NetworkOptions()
    demand: DemandProfile
    population: PopulationOptions = PopulationOptions()
    parking: ParkingOptions
    directory: Path = Field(exclude=True)

    @property
    def osm_path(self) -> Path:
        return self.directory / self.city.osm_extract

    @property
    def poi_path(self) -> Path:
        return self.directory / self.city.poi_extract

    @property
    def slug(self) -> str:
        return self.city.id.split(":", 1)[1]


def cities_root() -> Path:
    return Path(__file__).resolve().parents[4] / "simulations" / "cities"


def load_city(name_or_path: str | Path) -> CityConfig:
    p = Path(name_or_path)
    if not p.suffix:
        p = cities_root() / str(name_or_path) / "city.toml"
    data = tomllib.loads(p.read_text(encoding="utf-8"))
    ids = [j["id"] for j in data.get("smart_junction", [])]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate smart_junction id")
    return CityConfig(**data, directory=p.parent)
