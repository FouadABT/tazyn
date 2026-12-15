"""Field devices of the city twin (`/api/devices/*`): one signal-display slot and one camera slot per smart
crossroad, each "not connected", "simulated" or linked to a real micro-system (ADR-0014).

Devices never decide anything:
- a **signal device** (ESP32, Raspberry Pi, any board) only *shows* the aspects its crossroad's TAZYN
  controller decided. Every link uses the same relay rules (`tazyn_tabletop.Bridge`: flashing red whenever the
  decision cannot be mirrored faithfully) and the same node rules (`tazyn_tabletop.node_logic`: watchdog,
  refusal of conflicting or replayed commands);
- a **camera** only reports counts (no images, faces or plates can be sent: the contract has no such field).
  Camera data is displayed; it does not feed the optimizer or the controller.

Three ways to link a signal device: `simulated` (an in-process node, for demos), `usb-serial` (the ESP32 bridge
reports here) and `http-pull` (the device polls `/command`; Raspberry Pi and other networked boards).
SECURITY: no authentication, like the rest of the API (T-03, T-21): loopback or an isolated lab network only.
"""

from __future__ import annotations

import contextlib
import logging
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from tazyn_tabletop.bridge import Bridge, Decision
from tazyn_tabletop.node_logic import BARRIER_TIMEOUT_MS, Logic

log = logging.getLogger("tazyn.devices")
router = APIRouter()

SEEN_S = 3.0  # a real signal device is "connected" while it was heard from within this time
CAMERA_SEEN_S = 6.0
MIN_POLL_S = 0.05  # http-pull: faster polls are refused (429)
POLL_GAP_S = 0.75  # http-pull: a longer silence means the node's 1 s watchdog may have fired -> re-sync
TICK_S = 0.25  # simulated devices are driven at the same 4 Hz as the USB bridge
CAMERA_RADIUS_M = 60.0
MAX_DETECTIONS = 80
KINDS = {"c": "car", "t": "taxi", "m": "motorcycle", "v": "van", "k": "truck", "b": "bus"}
Hardware = Literal["esp32", "raspberry-pi", "arduino", "pc", "other"]


class Busy(Exception):
    """The slot is occupied by another kind of device."""


class TooFast(Exception):
    """A device polls faster than allowed."""


class _NodePort:
    """In-process 'cable' between a relay and a simulated node (same line protocol as USB serial)."""

    def __init__(self, node: Logic, now_ms: Callable[[], int]) -> None:
        self.node, self.now_ms, self.rx = node, now_ms, b""

    def write(self, data: bytes) -> int:
        for line in data.decode("ascii", "replace").splitlines():
            reply = self.node.handle(line, self.now_ms())
            if reply:
                self.rx += reply.encode("ascii") + b"\n"
        return len(data)

    def read_available(self) -> bytes:
        out, self.rx = self.rx, b""
        return out


class _CapturePort:
    """Keeps the last command line, for devices that pull their commands over HTTP."""

    def __init__(self) -> None:
        self.last = ""

    def write(self, data: bytes) -> int:
        self.last = data.decode("ascii").strip()
        return len(data)

    def read_available(self) -> bytes:
        return b""


@dataclass
class Slot:
    id: str
    kind: str  # signal | camera
    junction_id: str
    name: str
    x: float
    y: float
    mode: str = "none"  # none | simulated | external
    hardware: str = ""
    transport: str = ""
    last_seen: float | None = None
    last_poll: float | None = None  # http-pull: time of the last /command
    issued: int | None = None  # http-pull: last sequence number issued
    link_cut: bool = False  # simulated signal device: the cable is cut (the node keeps running)
    bridge: Bridge | None = None
    node: Logic | None = None
    commanded: str = ""
    reason: str = ""
    report: dict[str, Any] = field(default_factory=dict)
    observation: dict[str, Any] | None = None


class SimulateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    on: bool
    link_cut: bool = False


class CommandRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hardware: Hardware = "other"
    after: int | None = Field(default=None, ge=0, le=10**16)  # last sequence number the device applied


class BarrierReport(BaseModel):
    """USB bridge telemetry only. Firmware acknowledgements cannot measure a servo angle."""

    model_config = ConfigDict(extra="forbid")
    run_id: str = Field(max_length=128)
    command: Literal["up", "down"]
    state: Literal["closed", "clear", "parked"]
    edge: str = Field(max_length=160)
    reported: Literal["up", "down", ""]
    ack_seq: int | None = Field(default=None, ge=0, lt=10**16, strict=True)

    @model_validator(mode="after")
    def consistent(self) -> BarrierReport:
        if (self.state == "closed") != (self.command == "down") or (self.state == "closed" and not self.edge):
            raise ValueError("Only a confirmed model closure can request down")
        if self.ack_seq is not None and self.reported != self.command:
            raise ValueError("An acknowledged command must match the reported setting")
        return self


class DeviceReport(BaseModel):
    """What a real signal device (or the bridge in front of it) says about itself."""

    model_config = ConfigDict(extra="forbid")
    hardware: Hardware = "other"
    transport: Literal["usb-serial", "http-pull", "other"] = "other"
    shown: str = Field(default="", pattern=r"^([GYRF]{2})?$")
    link: Literal["ok", "lost", ""] = ""
    errors: int = Field(default=0, ge=0, le=1_000_000)
    barrier: BarrierReport | None = None

    @model_validator(mode="after")
    def usb_status(self) -> DeviceReport:
        if self.barrier is not None and (
            self.transport != "usb-serial" or (self.link != "ok" and self.barrier.ack_seq is not None)
        ):
            raise ValueError("Barrier telemetry requires USB and acknowledgements need a live link")
        return self


class CameraObservation(BaseModel):
    """Camera observation contract v0: counts only. There is deliberately no field for images, faces or plates."""

    model_config = ConfigDict(extra="forbid")
    counts: dict[Literal["car", "taxi", "motorcycle", "van", "truck", "bus"], int] = Field(default_factory=dict)
    stopped: int = Field(default=0, ge=0, le=10_000)
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    hardware: Hardware = "other"


class DeviceHub:
    def __init__(
        self,
        snapshot: Callable[..., Mapping[str, Any]],
        junctions: Callable[[], list[dict[str, Any]]],
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._snapshot, self._junctions, self._clock = snapshot, junctions, clock
        self._lock = threading.RLock()
        self._slots: dict[str, Slot] | None = None
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()

    # ------------------------------------------------------------------ slots
    def slots(self) -> dict[str, Slot]:
        if self._slots is None:
            junctions = self._junctions()  # may build the network the first time: not under the lock
            with self._lock:
                if self._slots is None:
                    self._slots = self._build(junctions)
        return self._slots

    @staticmethod
    def _build(junctions: list[dict[str, Any]]) -> dict[str, Slot]:
        slots: dict[str, Slot] = {}
        for j in junctions:
            slug = str(j["id"]).split(":", 1)[-1]
            for kind in ("signal", "camera"):
                sid = f"{kind}:{slug}"
                slots[sid] = Slot(sid, kind, j["id"], j.get("name", slug), float(j["x"]), float(j["y"]))
        return slots

    def slot(self, device_id: str, kind: str | None = None) -> Slot:
        s = self.slots().get(device_id)
        if s is None or (kind and s.kind != kind):
            raise KeyError(device_id)
        return s

    def _now_ms(self) -> int:
        return int(self._clock() * 1000)

    def _lite(self) -> Mapping[str, Any]:
        return self._snapshot(lite=True)

    # ------------------------------------------------------------------ simulated devices
    def simulate(self, device_id: str, on: bool, link_cut: bool = False) -> None:
        with self._lock:
            s = self.slot(device_id)
            if not on:
                s.mode, s.bridge, s.node, s.link_cut, s.report, s.observation = "none", None, None, False, {}, None
                s.hardware = s.transport = s.commanded = s.reason = ""
                s.last_seen = s.last_poll = s.issued = None
                return
            if s.mode == "external" and s.last_seen is not None and self._clock() - s.last_seen <= SEEN_S:
                raise Busy("an external device is connected to this slot")
            s.mode, s.hardware, s.transport, s.link_cut = "simulated", "simulated", "in-process", link_cut
            if s.kind == "signal" and s.node is None:
                s.node = Logic()
                s.bridge = Bridge(
                    fetch=self._lite, port=_NodePort(s.node, self._now_ms), junction_id=s.junction_id, clock=self._clock
                )
            if s.kind == "signal" and link_cut and s.bridge is not None:
                s.bridge.resync()  # when the cable comes back the relay re-syncs through all red
        self._ensure_thread()

    def tick(self) -> None:
        """Drive every simulated signal device once (called at 4 Hz by the hub thread)."""
        with self._lock:
            for s in self.slots().values():
                if s.kind != "signal" or s.mode != "simulated" or s.bridge is None or s.link_cut:
                    continue
                d = s.bridge.step()
                s.commanded, s.reason = d.ns + d.ew, d.reason

    def _ensure_thread(self) -> None:
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(target=self._run, name="tazyn-devices", daemon=True)
            self._thread.start()

    def _run(self) -> None:
        while not self._stop.wait(TICK_S):
            try:
                self.tick()
            except Exception:  # a display helper must never take the API down
                log.exception("device hub tick failed")

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=2)

    # ------------------------------------------------------------------ real devices
    def command(self, device_id: str, hardware: str, after: int | None = None) -> dict[str, Any]:
        """One relay step for a device that pulls its commands over HTTP. Returns the protocol line.

        The relay (follower) for the device lives here, so it must notice when the device and the relay are
        out of step. It re-syncs through all red when the device was silent long enough for its watchdog to
        fire, or when `after` (the last sequence number the device applied) is not the last one issued: a
        refused command, a lost reply, or a second client polling the same slot. A re-sync sends flashing red
        once, then all red, then follows: never flashing red straight to green, never green straight to red.
        """
        with self._lock:
            s = self.slot(device_id, "signal")
            now = self._clock()
            if s.mode == "simulated":
                raise Busy("a simulated device occupies this slot; remove it first")
            pulling = (
                s.mode == "external"
                and s.transport == "http-pull"
                and s.bridge is not None
                and isinstance(s.bridge.port, _CapturePort)
                and s.last_poll is not None
            )
            if pulling and now - s.last_poll < MIN_POLL_S:
                raise TooFast("poll at 2 to 10 Hz")
            if not pulling:
                s.node, s.report, s.issued = None, {}, None
                s.bridge = Bridge(fetch=self._lite, port=_CapturePort(), junction_id=s.junction_id, clock=self._clock)
                out_of_step = "new link"
            elif now - s.last_poll > POLL_GAP_S:
                out_of_step = "device was silent"
            elif after != s.issued:
                out_of_step = "device did not apply the last command, or several clients poll this slot"
            else:
                out_of_step = ""
            s.mode, s.transport, s.hardware, s.link_cut = "external", "http-pull", hardware, False
            s.last_seen = s.last_poll = now
            if out_of_step:
                # Like every other fallback: flashing red first, then all red, then follow. A device that still
                # shows a green is never switched straight to red without the fault signal.
                s.bridge.resync()
                d = Decision("F", "F", f"re-sync ({out_of_step})")
                s.bridge.send(d)
            else:
                d = s.bridge.step()
            s.issued = s.bridge.seq
            s.commanded, s.reason = d.ns + d.ew, d.reason
            return {"line": s.bridge.port.last, "seq": s.issued, "ns": d.ns, "ew": d.ew, "reason": d.reason}

    def report(self, device_id: str, r: DeviceReport) -> None:
        with self._lock:
            s = self.slot(device_id, "signal")
            if s.mode == "simulated":
                raise Busy("a simulated device occupies this slot; remove it first")
            if r.transport != "http-pull" or not (s.mode == "external" and s.transport == "http-pull"):
                # a bridge in front of the device (USB) runs its own relay; a new pull device starts a fresh one
                s.bridge, s.node, s.commanded, s.reason, s.last_poll, s.issued = None, None, "", "", None, None
            s.transport = r.transport
            s.mode, s.hardware, s.last_seen, s.link_cut = "external", r.hardware, self._clock(), False
            s.report = {"shown": r.shown, "link": r.link, "errors": r.errors}
            if r.barrier is not None:
                s.report["barrier"] = r.barrier.model_dump()

    def observe(self, device_id: str, o: CameraObservation) -> None:
        with self._lock:
            s = self.slot(device_id, "camera")
            s.mode, s.hardware, s.transport, s.last_seen = "external", o.hardware, "http-push", self._clock()
            counts = {k: max(0, min(int(v), 10_000)) for k, v in o.counts.items()}
            s.observation = {
                "counts": counts,
                "total": sum(counts.values()),
                "stopped": o.stopped,
                "confidence": o.confidence,
                "source": "reported",
            }

    # ------------------------------------------------------------------ state for the dashboard
    def _signal_state(self, s: Slot, now: float) -> dict[str, Any]:
        out: dict[str, Any] = {
            "id": s.id,
            "junction_id": s.junction_id,
            "name": s.name,
            "mode": s.mode,
            "hardware": s.hardware,
            "transport": s.transport,
            "connected": False,
            "age_s": None,
            "shown": "",
            "link": "",
            "errors": 0,
            "commanded": s.commanded,
            "reason": s.reason,
            "link_cut": s.link_cut,
            "conflict": False,
        }
        if s.mode == "simulated" and s.node is not None:
            ms = self._now_ms()
            ok = s.node.link_ok(ms)
            out.update(
                connected=not s.link_cut,
                shown="FF" if s.node.shown is None or not ok else s.node.shown[0] + s.node.shown[1],
                link="ok" if ok else "lost",
                errors=s.node.errors,
            )
        elif s.mode == "external" and s.last_seen is not None:
            age = now - s.last_seen
            out.update(connected=age <= SEEN_S, age_s=round(age, 1), **s.report)
        shown = out["shown"]
        out["conflict"] = len(shown) == 2 and shown[0] in "GY" and shown[1] in "GY"  # self-reported: an alarm
        return out

    def _camera_state(self, s: Slot, now: float, vehicles: list[Any], running: bool) -> dict[str, Any]:
        out: dict[str, Any] = {
            "id": s.id,
            "junction_id": s.junction_id,
            "name": s.name,
            "mode": s.mode,
            "hardware": s.hardware,
            "transport": s.transport,
            "connected": False,
            "age_s": None,
            "observation": None,
            "detections": [],
            "radius_m": CAMERA_RADIUS_M,
            "x": s.x,
            "y": s.y,
        }
        if s.mode == "simulated":
            det = []
            counts = dict.fromkeys(KINDS.values(), 0)
            stopped = 0
            for v in vehicles if running else []:
                dx, dy = v[1] - s.x, v[2] - s.y
                if dx * dx + dy * dy > CAMERA_RADIUS_M**2:
                    continue
                kind = KINDS.get(v[5], "car")
                counts[kind] += 1
                stopped += v[3] < 5
                if len(det) < MAX_DETECTIONS:
                    det.append([round(dx, 1), round(dy, 1), round(v[4]), v[5], round(v[3])])
            out.update(
                connected=True,
                detections=det,
                observation={
                    "counts": counts,
                    "total": sum(counts.values()),
                    "stopped": stopped,
                    "confidence": 1.0,
                    "source": "simulated",
                },
            )
        elif s.mode == "external" and s.last_seen is not None:
            age = now - s.last_seen
            out.update(connected=age <= CAMERA_SEEN_S, age_s=round(age, 1), observation=s.observation)
        return out

    def state(self) -> dict[str, Any]:
        slots = list(self.slots().values())
        need_vehicles = any(s.kind == "camera" and s.mode == "simulated" for s in slots)
        snap = self._snapshot(lite=not need_vehicles)  # outside the hub lock
        frame = snap.get("frame") or {}
        running = snap.get("status") == "running"
        with self._lock:
            now = self._clock()
            signals = [self._signal_state(s, now) for s in slots if s.kind == "signal"]
            cameras = [
                self._camera_state(s, now, frame.get("vehicles") or [], running) for s in slots if s.kind == "camera"
            ]
        # Attribute the controller from this city frame, independently of the self-reported USB heartbeat.
        sources = {sig["id"]: sig for sig in frame.get("signals", [])}
        for device in signals:
            sig = sources.get(device["junction_id"], {})
            ctl = sig.get("controller") or {}
            if (
                running
                and not ctl.get("lost")
                and sig.get("controlled_by") == "tazyn"
                and ctl.get("platform") in ("host", "qnx")
            ):
                device["controller_platform"] = ctl["platform"]
            barrier = device.get("barrier")
            if barrier and (
                not device["connected"]
                or not running
                or not barrier["run_id"]
                or device["age_s"] > BARRIER_TIMEOUT_MS / 1000
                or barrier["run_id"] != snap.get("run_id")
            ):
                device.pop("barrier")
        return {
            "run": {"status": snap.get("status"), "speed": snap.get("speed"), "clock": frame.get("clock")},
            "signals": signals,
            "cameras": cameras,
            "summary": {
                "signals_connected": sum(d["connected"] for d in signals),
                "signals_external": sum(d["connected"] and d["mode"] == "external" for d in signals),
                "cameras_external": sum(d["connected"] and d["mode"] == "external" for d in cameras),
                "signals_total": len(signals),
                "cameras_connected": sum(d["connected"] for d in cameras),
                "cameras_total": len(cameras),
            },
            "note": "Devices display or count; none of them decides a signal. Simulated devices are labelled.",
        }


# ---------------------------------------------------------------------- routes
def _hub(request: Request) -> DeviceHub:
    return request.app.state.devices


@contextlib.contextmanager
def _known():
    try:
        yield
    except KeyError as exc:
        raise HTTPException(404, f"unknown device {exc.args[0]}") from exc
    except Busy as exc:
        raise HTTPException(409, str(exc)) from exc
    except TooFast as exc:
        raise HTTPException(429, str(exc)) from exc


@router.get("/api/devices")
def devices(request: Request) -> dict[str, Any]:
    """Every device slot with its link status (connected or not, simulated or real)."""
    return _hub(request).state()


@router.post("/api/devices/{device_id}/simulate")
def simulate(device_id: str, req: SimulateRequest, request: Request) -> dict[str, Any]:
    """Attach or detach a simulated device (demo). `link_cut` shows the node's own fallback."""
    with _known():
        _hub(request).simulate(device_id, req.on, req.link_cut)
    return {"id": device_id, "simulated": req.on, "link_cut": req.link_cut}


@router.post("/api/devices/{device_id}/command")
def command(device_id: str, body: CommandRequest, request: Request, response: Response) -> dict[str, Any]:
    """For devices that poll (Raspberry Pi and other networked boards): the next command line (`A seq ns ew`).
    Poll at 2 to 10 Hz and send `after` = the last sequence number applied; the device must apply the node rules
    itself (watchdog, refusals). POST with a JSON body, so a web page cannot trigger it with a plain link."""
    response.headers["Cache-Control"] = "no-store"
    with _known():
        return _hub(request).command(device_id, body.hardware, body.after)


@router.post("/api/devices/{device_id}/report")
def report(device_id: str, body: DeviceReport, request: Request) -> dict[str, Any]:
    """An external signal device (or its bridge) reports what it shows; also its heartbeat. Self-reported."""
    with _known():
        _hub(request).report(device_id, body)
    return {"ok": True}


@router.post("/api/devices/{device_id}/observation")
def observation(device_id: str, body: CameraObservation, request: Request) -> dict[str, Any]:
    """An external camera node pushes counts (no images). Self-reported; displayed only, not an optimizer input."""
    with _known():
        _hub(request).observe(device_id, body)
    return {"ok": True}
