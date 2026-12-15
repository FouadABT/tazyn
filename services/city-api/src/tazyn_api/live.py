"""Live simulation session: steps a Runner in (scaled) real time and fans frames out."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from typing import Any

from tazyn_orchestrator import Runner, open_host_controller
from tazyn_orchestrator.paths import repo_root
from tazyn_orchestrator.runner import open_qnx_gateway
from tazyn_sim import Scenario

log = logging.getLogger("tazyn.live")

INJECTIONS = {
    "optimizer_offline",
    "optimizer_online",
    "sensor_fail",
    "sensor_restore",
    "invalid_recommendation",
    "emergency",
    "controller_fault",
    "controller_reset",
}


class LiveSession:
    def __init__(self) -> None:
        self.runner: Runner | None = None
        self.task: asyncio.Task[None] | None = None
        self.speed = 4.0
        self.paused = False
        self.latest: dict[str, Any] | None = None
        self.subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self.lock = asyncio.Lock()
        self.finished = False

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()

    async def start(self, scenario: Scenario, strategy: str, speed: float) -> None:
        await self.stop()
        cfg = repo_root() / scenario.controller_config
        gateway = os.environ.get("TAZYN_QNX_GATEWAY")  # e.g. "192.168.122.50:7300" (lab network only)
        if gateway:
            client = await asyncio.to_thread(open_qnx_gateway, gateway)
        else:
            client = await asyncio.to_thread(open_host_controller, cfg)
        try:
            self.runner = await asyncio.to_thread(Runner, scenario, strategy, client, cfg)
        except BaseException:
            await asyncio.to_thread(client.close)
            raise
        # A realtime controller clock cannot be sped up: keep the simulator at wall-clock pace.
        self.speed = 1.0 if self.runner.realtime else speed
        self.paused = False
        self.finished = False
        self.latest = self.runner.frame()
        self.task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        previous = self.latest is not None or self.runner is not None
        if self.task:
            self.task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.task
        self.task = None
        if self.runner:
            await asyncio.to_thread(self.runner.controller.close)
        self.runner = None
        self.latest = None
        self.finished = False
        if previous:
            # Explicitly invalidate the old run for dashboards that stay connected.
            self._broadcast({"stopped": True})

    async def _loop(self) -> None:
        assert self.runner is not None
        r = self.runner
        try:
            while not r.done:
                if self.paused:
                    await asyncio.sleep(0.1)
                    continue
                async with self.lock:
                    frame = await asyncio.to_thread(r.step)
                frame["session"] = {"speed": self.speed, "paused": self.paused, "finished": False}
                self.latest = frame
                self._broadcast(frame)
                if r.lost:
                    # Keep the failed observation visible without claiming an incomplete run finished.
                    self.runner = None
                    await asyncio.to_thread(r.controller.close)
                    return
                await asyncio.sleep(r.scenario.step_ms / 1000.0 / max(self.speed, 0.1))
            self.finished = True
            if self.latest:
                self.latest["session"] = {"speed": self.speed, "paused": False, "finished": True}
                self.latest["result"] = r.result().to_dict()
                self._broadcast(self.latest)
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover - surfaced to UI as an error frame
            log.exception("live session crashed")
            err = {"error": "live session stopped unexpectedly; see API logs", "t_ms": r.t_ms}
            r.lost = err["error"]
            r.status = {"state": "LOST", "mode": "LOST"}
            self.latest = {**r.frame(), **err}
            self._broadcast(self.latest)

    def _broadcast(self, frame: dict[str, Any]) -> None:
        for q in list(self.subscribers):
            if q.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    q.get_nowait()  # drop oldest: slow clients never block the session
            q.put_nowait(frame)

    async def inject(self, kind: str, params: dict[str, Any]) -> dict[str, Any]:
        if kind not in INJECTIONS:
            raise ValueError(f"unknown injection {kind!r}")
        r = self.runner
        if r is None or r.lost is not None:
            raise RuntimeError("no live session")
        async with self.lock:
            t = r.t_ms
            if kind == "optimizer_offline":
                r.manual_offline = True
            elif kind == "optimizer_online":
                r.manual_offline = False
            elif kind == "sensor_fail":
                r.manual_sensor_fail.add(str(params.get("approach", "N")))
            elif kind == "sensor_restore":
                r.manual_sensor_fail.discard(str(params.get("approach", "N")))
            elif kind == "invalid_recommendation":
                await asyncio.to_thread(r.inject_invalid, str(params.get("invalid_kind", "green_too_short")), t)
            elif kind == "emergency":
                await asyncio.to_thread(r.request_emergency, str(params.get("group", "EW")), 60000, t, t + 25000)
                return {"injected": kind, "queued": True, "t_ms": t, "last_decision": None}
            elif kind == "controller_fault":
                resp = await asyncio.to_thread(r.controller.inject_fault, "operator_demo")
                r._absorb(resp.events, resp.terminal)
            elif kind == "controller_reset":
                resp = await asyncio.to_thread(r.controller.reset)
                r._absorb(resp.events, resp.terminal)
        return {"injected": kind, "t_ms": t, "last_decision": r.decisions[-1].to_dict() if r.decisions else None}
