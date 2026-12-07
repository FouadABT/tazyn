"""Repository and binary discovery."""

from __future__ import annotations

import os
import sys
from pathlib import Path


def repo_root() -> Path:
    env = os.environ.get("TAZYN_REPO_ROOT")
    if env:
        return Path(env).resolve()
    here = Path(__file__).resolve()
    for parent in here.parents:
        pp = parent / "pyproject.toml"
        if pp.is_file() and 'name = "tazyn-workspace"' in pp.read_text(encoding="utf-8"):
            return parent
    raise RuntimeError("cannot locate the TAZYN repository root; set TAZYN_REPO_ROOT")


def host_controller_binary() -> Path:
    """Locate the HOST (non-QNX) controller binary built by `python tools/tazyn.py build`."""
    env = os.environ.get("TAZYN_CONTROLLER_BIN")
    if env:
        return Path(env)
    exe = "tazyn-controller-host.exe" if sys.platform == "win32" else "tazyn-controller-host"
    candidates = [repo_root() / "build" / "host" / exe, repo_root() / "build" / "host" / "Release" / exe]
    for c in candidates:
        if c.is_file():
            return c
    raise FileNotFoundError(
        f"host controller binary not found ({candidates[0]}). Build it with: python tools/tazyn.py build"
    )


def scenarios_dir() -> Path:
    return repo_root() / "simulations" / "scenarios"


def artifacts_dir() -> Path:
    d = repo_root() / "artifacts"
    d.mkdir(exist_ok=True)
    return d
