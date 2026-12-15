"""Bounded host-only comparisons for city staff. A job has no access to the running city's TraCI client."""

from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import UTC, datetime
from importlib.metadata import version
from pathlib import Path
from typing import Any, Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

from tazyn_agents.inference import child_environment
from tazyn_city import network
from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS

from .city_compare import run_variant
from .policy import CityPolicy, city_policy, rank_options


class Experiment(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    start_hour: int = Field(default=7, ge=0, le=23)
    hours: int = Field(default=1, ge=1, le=2)
    duration_s: int = Field(default=300, ge=120, le=7200)
    event_id: str | None = Field(default=None, min_length=1, max_length=160)
    request_id: str | None = Field(default=None, min_length=1, max_length=128)
    kind: Literal["timing", "priority"] = "timing"

    @model_validator(mode="after")
    def check_duration(self) -> Self:
        if self.duration_s > self.hours * 3600 or self.start_hour + self.hours > 24:
            raise ValueError("The modeled window must fit within the selected hours of one day.")
        return self


def _clock(seconds: int) -> str:
    return f"{seconds // 3600:02d}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"


def _prepare_network(root: Path) -> str:
    """Cache only immutable map inputs. Runs, controllers, demand and outputs remain private."""
    cfg = load_city("taza")
    inputs = [cfg.osm_path, cfg.directory / "city.toml", Path(network.__file__)]
    fingerprint = hashlib.sha256(version("eclipse-sumo").encode())
    for path in inputs:
        fingerprint.update(path.read_bytes())
    key = fingerprint.hexdigest()
    cache = ARTIFACTS / "intelligence" / "network" / key
    dest = root / "city" / "taza"
    paths = ("taza.net.xml", "smart_junctions.json")
    if cache.is_dir():
        manifest = json.loads((cache / "manifest.json").read_bytes())
        dest.mkdir(parents=True, exist_ok=True)
        for name in paths:
            if hashlib.sha256((cache / name).read_bytes()).hexdigest() != manifest[name]:
                raise RuntimeError("Map cache checksum failed.")
            shutil.copyfile(cache / name, dest / name)
    else:
        network.build_network(cfg, root)
        cache.parent.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(dir=cache.parent) as stage:
            prepared = Path(stage) / "network"
            prepared.mkdir()
            for name in paths:
                shutil.copyfile(dest / name, prepared / name)
            hashes = {name: hashlib.sha256((prepared / name).read_bytes()).hexdigest() for name in paths}
            (prepared / "manifest.json").write_text(json.dumps(hashes), encoding="utf-8")
            # A second API process may populate the same immutable cache first.
            with contextlib.suppress(FileExistsError):
                prepared.rename(cache)
    return key


def simulate(spec: Experiment, root: Path) -> dict[str, Any]:
    """Entry point inside the isolated process. Use fresh identical demand files in both runs."""
    if os.getenv("TAZYN_CITY_QNX") or root.resolve() == ARTIFACTS.resolve():
        raise ValueError("A private host worker directory is required.")
    fingerprint = _prepare_network(root)
    if (root / "cancel").exists():
        raise InterruptedError("Comparison cancelled.")
    variants = (
        [("without-priority", "queue-weighted", False), ("with-priority", "queue-weighted", True)]
        if spec.kind == "priority"
        else [("fixed-time", "fixed-time", None), ("adaptive", "queue-weighted", None)]
    )
    runs = {
        name: run_variant(
            "taza",
            spec.start_hour,
            spec.hours,
            "tazyn",
            strategy,
            root=root,
            duration_s=spec.duration_s,
            priority=priority,
        )
        for name, strategy, priority in variants
    }
    if spec.kind == "priority":
        base, test = (row["ambulance"] for row in runs.values())
        if (
            not base.get("route")
            or base["route"] != test.get("route")
            or base.get("dispatch_s") != test.get("dispatch_s")
        ):
            raise RuntimeError("Different routes or dispatch times prevent a fair priority comparison.")
        for row in runs.values():
            if row["ambulance_crossing_s"] is None or not row["ambulance"].get("completed"):
                row["invalid"] = ["Ambulance passage or completion was not confirmed in the modeled window."]
    cfg = load_city("taza")
    begin = spec.start_hour * 3600
    scope = (
        "Same ambulance from the west at RN29 / Rue Anoual, dispatched after 60 seconds with and without priority."
        if spec.kind == "priority"
        else "Fixed and adaptive timing across Taza's five simulated junctions."
    )
    return {
        "city": "taza",
        "modeled": True,
        "generated_utc": datetime.now(UTC).isoformat(),
        "seed": cfg.demand.seed,
        "network_key": fingerprint,
        "window": f"{_clock(begin)} to {_clock(begin + spec.duration_s)}",
        "scope": scope
        + " Fresh host simulations with assumed demand. Side waits cover the N/S entrances at RN29 only.",
        "inputs": {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in [cfg.osm_path, cfg.directory / "city.toml"]
        },
        "runs": runs,
    }


def isolated_run(spec: Experiment, cancelled: threading.Event | None = None) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="tazyn-compare-") as private:
        root = Path(private)
        (root / "input.json").write_text(spec.model_dump_json(), encoding="utf-8")
        # No user-supplied executable, environment, working path, city name or gateway address.
        with (root / "worker.log").open("w", encoding="utf-8") as log:
            proc = subprocess.Popen(
                [sys.executable, "-I", "-m", "tazyn_api.experiments"],
                cwd=root,
                env=child_environment(),
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            deadline = time.monotonic() + 1260
            while proc.poll() is None:
                if cancelled and cancelled.is_set() and not (root / "cancel").exists():
                    # Let the simulator owner close TraCI and the five local controller processes.
                    (root / "cancel").touch()
                    deadline = min(deadline, time.monotonic() + 30)
                if time.monotonic() > deadline:
                    proc.kill()
                    proc.wait()
                    raise TimeoutError("Comparison worker timed out.")
                time.sleep(0.25)
        if cancelled and cancelled.is_set():
            raise InterruptedError("Comparison cancelled.")
        if proc.returncode:
            logging.getLogger("tazyn.experiments").error(
                "Host comparison failed: %s",
                (root / "worker.log").read_text(encoding="utf-8", errors="replace")[-1500:],
            )
            raise RuntimeError("Host simulation failed. Check the host controller build and SUMO installation.")
        return json.loads((root / "result.json").read_text(encoding="utf-8"))


def _rank(job: dict[str, Any], policy: CityPolicy) -> None:
    job["policy"] = policy.model_dump(mode="json")
    job["ranking"] = rank_options(job["result"]["runs"], policy)


class Comparisons:
    """One subprocess at a time. Repeated request IDs retrieve the same bounded session job."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="host-comparison")
        self.jobs: dict[str, dict[str, Any]] = {}
        self.cancellations: dict[str, threading.Event] = {}
        self._restore_latest()

    def _restore_latest(self) -> None:
        directory = ARTIFACTS / "intelligence" / "comparisons"
        if not directory.is_dir():
            return
        reports = sorted(directory.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        for path in reports[:32]:
            if not re.fullmatch(r"[a-f0-9]{32}", path.stem) or path.is_symlink():
                continue
            try:
                if path.stat().st_size > 256_000:
                    continue
                row = json.loads(path.read_bytes())
                spec = Experiment.model_validate(row["spec"])
                result = row["result"]
                if (
                    row["id"] != path.stem
                    or row["status"] != "done"
                    or result["city"] != "taza"
                    or result["modeled"] is not True
                    or row["kind"] != spec.kind
                ):
                    continue
                variants = (
                    {"with-priority", "without-priority"} if spec.kind == "priority" else {"fixed-time", "adaptive"}
                )
                if set(result["runs"]) != variants or any(r["platforms"] != ["host"] for r in result["runs"].values()):
                    continue
                row["archived"] = True
                _rank(row, city_policy())
                self.jobs[path.stem] = row
                break
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                continue

    def latest(self) -> str | None:
        with self.lock:
            return next(reversed(self.jobs), None)

    def request(self, spec: Experiment) -> dict[str, Any]:
        data = spec.model_dump()
        with self.lock:
            for job in self.jobs.values():
                if spec.request_id and job["spec"]["request_id"] == spec.request_id:
                    if data != job["spec"]:
                        raise ValueError("This request ID is already bound to a different comparison.")
                    return deepcopy(job)
                if job["status"] in ("queued", "running") and data == job["spec"]:
                    return deepcopy(job)
            if len(self.cancellations) >= 3:
                raise OverflowError("Three host comparisons are already pending. Wait for one to finish.")
            if len(self.jobs) >= 32:
                self.jobs.pop(next(k for k in self.jobs if k not in self.cancellations))
            ident = uuid4().hex
            job = {
                "id": ident,
                "spec": data,
                "kind": spec.kind,
                "status": "queued",
                "result": None,
                "ranking": None,
                "error": None,
            }
            self.jobs[ident] = job
            self.cancellations[ident] = threading.Event()
            self.pool.submit(self._run, ident, spec)
            return deepcopy(job)

    def fetch(self, ident: str) -> dict[str, Any]:
        with self.lock:
            job = deepcopy(self.jobs[ident])
        if job["status"] == "done":
            _rank(job, city_policy())
        return job

    def cancel(self, ident: str) -> dict[str, Any]:
        with self.lock:
            job = self.jobs[ident]
            if job["status"] in ("running", "queued"):
                self.cancellations[ident].set()
                job["status"] = "cancelled"
            return deepcopy(job)

    def _run(self, ident: str, spec: Experiment) -> None:
        with self.lock:
            job = self.jobs[ident]
            cancelled = self.cancellations[ident]
            if cancelled.is_set():
                del self.cancellations[ident]
                return
            job["status"] = "running"
        try:
            result = isolated_run(spec, cancelled)
            record = {**job, "status": "done", "result": result}
            _rank(record, city_policy())
            directory = ARTIFACTS / "intelligence" / "comparisons"
            directory.mkdir(exist_ok=True, parents=True)
            with self.lock:
                if not cancelled.is_set():
                    (directory / f"{ident}.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
                    self.jobs[ident] = record
        except Exception:
            with self.lock:
                if not cancelled.is_set():
                    logging.getLogger("tazyn.experiments").exception("Host job %s failed", ident)
                    job.update(
                        status="error", error="Host comparison failed. Check SUMO, the host build and worker log."
                    )
        finally:
            with self.lock:
                del self.cancellations[ident]


if __name__ == "__main__":
    directory = Path.cwd()
    payload = Experiment.model_validate_json((directory / "input.json").read_bytes())
    (directory / "result.json").write_text(json.dumps(simulate(payload, directory)), encoding="utf-8")
