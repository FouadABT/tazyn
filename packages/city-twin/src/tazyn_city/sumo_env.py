"""Locate the pinned Eclipse SUMO installation (pip package `eclipse-sumo`)."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import sumo  # eclipse-sumo


def sumo_home() -> Path:
    return Path(sumo.SUMO_HOME)


def binary(name: str) -> str:
    exe = sumo_home() / "bin" / (name + (".exe" if sys.platform == "win32" else ""))
    if not exe.exists():
        raise FileNotFoundError(f"SUMO binary {exe} not found (is eclipse-sumo installed?)")
    return str(exe)


def tool(rel: str) -> str:
    p = sumo_home() / "tools" / rel
    if not p.exists():
        raise FileNotFoundError(f"SUMO tool {p} not found")
    return str(p)


def version() -> str:
    out = subprocess.run(  # noqa: S603 - fixed argv to the pinned SUMO binary, no shell
        [binary("sumo"), "--version"], capture_output=True, text=True, check=True
    ).stdout
    return out.splitlines()[0].strip()


def run_logged(cmd: list[str], log: Path) -> None:
    """Run a SUMO tool, write its full output to `log`, raise with the log tail on failure."""
    r = subprocess.run(  # noqa: S603 - argv built by our own code from config paths, no shell
        cmd, capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    log.write_text(r.stdout + r.stderr, encoding="utf-8")
    if r.returncode != 0:
        tail = "\n".join((r.stdout + r.stderr).splitlines()[-15:])
        raise RuntimeError(f"{Path(cmd[0]).name} failed (exit {r.returncode}); log {log}:\n{tail}")
