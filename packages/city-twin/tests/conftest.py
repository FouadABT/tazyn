"""Shared fixtures: the full Taza network is built once per test session (netconvert, ~1 min)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pytest

from tazyn_city.config import CityConfig, load_city
from tazyn_city.network import ResolvedJunction, build_network


@dataclass(frozen=True)
class TazaBuild:
    cfg: CityConfig
    artifacts: Path
    net_path: Path
    junctions: list[ResolvedJunction]


@pytest.fixture(scope="session")
def taza_build(tmp_path_factory: pytest.TempPathFactory) -> TazaBuild:
    cfg = load_city("taza")
    artifacts = tmp_path_factory.mktemp("city")
    net_path, junctions = build_network(cfg, artifacts)
    return TazaBuild(cfg, artifacts, net_path, junctions)
