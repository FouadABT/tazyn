"""Locate the pinned Eclipse SUMO installation (pip package `eclipse-sumo`)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import sumo  # eclipse-sumo
import traci
from sumolib.miscutils import getFreeSocketPort


def sumo_home() -> Path:
    return Path(sumo.SUMO_HOME)


def _environment() -> dict[str, str]:
    """Keep API and model credentials out of SUMO, randomTrips and all their children."""
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "PATHEXT", "LANG", "LC_ALL"}
    return {**{k: v for k, v in os.environ.items() if k.upper() in allowed}, "SUMO_HOME": str(sumo_home())}


def start_sumo(cmd: list[str], label: str) -> None:
    """TraCI.start lacks an env option. Launch explicitly and hand ownership to TraCI on success."""
    port = getFreeSocketPort()
    if port is None:
        raise RuntimeError("No free port for the city simulation")
    proc = subprocess.Popen([*cmd, "--remote-port", str(port)], env=_environment())  # noqa: S603
    try:
        traci.init(port, host="127.0.0.1", label=label, proc=proc)
    except BaseException:
        if proc.poll() is None:
            proc.kill()
        proc.wait()
        raise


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
        [binary("sumo"), "--version"], capture_output=True, text=True, check=True, env=_environment()
    ).stdout
    return out.splitlines()[0].strip()


def run_logged(cmd: list[str], log: Path) -> None:
    """Run a SUMO tool, write its full output to `log`, raise with the log tail on failure."""
    r = subprocess.run(  # noqa: S603 - argv built by our own code from config paths, no shell
        cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", env=_environment()
    )
    log.write_text(r.stdout + r.stderr, encoding="utf-8")
    if r.returncode != 0:
        tail = "\n".join((r.stdout + r.stderr).splitlines()[-15:])
        raise RuntimeError(f"{Path(cmd[0]).name} failed (exit {r.returncode}); log {log}:\n{tail}")
