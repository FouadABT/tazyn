"""Advisory intelligence over pinned evidence. No endpoint here can issue a controller or live-city command."""

from __future__ import annotations

import logging
import os
import re
import secrets
import threading
import time
from collections import deque
from copy import deepcopy
from typing import Annotated, Any, Literal
from uuid import uuid4

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from tazyn_agents import inference

from .city import Advisory, post_advisory
from .evidence import city_evidence, comparison_evidence, monitor
from .experiments import Comparisons, Experiment
from .policy import CityPolicy, city_policy, save_policy

router = APIRouter(prefix="/api/intelligence", tags=["intelligence"])
log = logging.getLogger("tazyn.intelligence")
_init_lock = threading.Lock()


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    question: str = Field(min_length=3, max_length=1200)
    mode: Literal["auto", "local"] = "auto"
    role: Literal["operator", "planner", "engineer", "leader"] = "operator"
    event_id: str | None = Field(default=None, min_length=1, max_length=160)
    compare: bool | None = None
    comparison_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    previous_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class Session:
    """The same question, plan and comparison survive switching views or changing inference providers."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.jobs: dict[str, dict[str, Any]] = {}
        self.requests: deque[float] = deque()
        self.experiments = Comparisons()

    def fetch(self, ident: str) -> dict[str, Any]:
        with self.lock:
            if ident not in self.jobs:
                raise HTTPException(404, "Question not found in this session.")
            return deepcopy(self.jobs[ident])

    def ask(self, req: Question, snap: dict[str, Any]) -> str:
        started = time.monotonic()
        with self.lock:
            if sum(j["status"] == "running" for j in self.jobs.values()) >= 2:
                raise HTTPException(429, "Two investigations are running. Wait for one to finish.")
            while self.requests and started - self.requests[0] > 3600:
                self.requests.popleft()
            if len(self.requests) >= int(os.getenv("TAZYN_AGENT_ASKS_PER_HOUR", "30")):
                raise HTTPException(429, "The hourly limit for investigations has been reached.")
            previous = self.fetch(req.previous_id) if req.previous_id else None
            event = req.event_id or (previous["event_id"] if previous else None)
            if previous and previous["event_id"] != event:
                raise HTTPException(409, "Start a new conversation for a different event.")
            try:
                evidence = city_evidence(snap, event)
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
            policy = city_policy()
            evidence.append({"specialist": "City policy", "source": "Taza", "detail": policy.model_dump_json()})
            job_id = uuid4().hex
            comparison = req.comparison_id
            if not comparison and _should_compare(req):
                priority = _priority_compare(req.question, event)
                comparison = _submit(
                    self, Experiment(kind="priority" if priority else "timing", event_id=event, request_id=job_id)
                )["id"]
            elif not comparison and previous:
                comparison = previous["comparison_id"]
            if comparison:
                _comparison(self, comparison)
            elif not snap.get("frame") and event != "replay:e11c":
                raise HTTPException(409, "No city readings available. Start a simulation or select the recorded trip.")
            prior_text = f"{previous['question']} {previous['answer']}" if previous and previous["answer"] else ""
            job: dict[str, Any] = {
                "id": job_id,
                "question": req.question,
                "event_id": event,
                "status": "running",
                "provider": None,
                "model": None,
                "answer": None,
                "error": None,
                "comparison_id": comparison,
                "steps": ["Collected timestamped evidence."],
                "evidence": evidence,
                "specialists": [],
            }
            if len(self.jobs) >= 32:
                self.jobs.pop(next(k for k, j in self.jobs.items() if j["status"] != "running"))
            self.jobs[job_id] = job
            self.requests.append(started)
            worker = threading.Thread(target=self._run, args=(job, req, prior_text, started), daemon=True)
            worker.start()
            return job_id

    def _run(self, job: dict[str, Any], req: Question, previous: str, started: float) -> None:
        def progress(text: str) -> None:
            with self.lock:
                job["steps"].append(text)

        try:
            if comparison := job["comparison_id"]:
                progress("Checking the isolated host comparison.")
                result = self.experiments.fetch(comparison)
                while result["status"] in ("queued", "running"):
                    if time.monotonic() - started > 1300:
                        raise TimeoutError
                    time.sleep(0.5)
                    result = self.experiments.fetch(comparison)
                if result["status"] == "cancelled":
                    raise inference.Unavailable("Comparison cancelled. No result was used.")
                with self.lock:
                    job["evidence"].extend(comparison_evidence(result))
            result = inference.investigate(
                req.question, req.role, job["evidence"], req.mode == "local", progress, previous
            )
            update = {**result, "status": "done"}
        except inference.Refusal as exc:
            update = {"status": "refused", "error": str(exc)}
        except inference.Unavailable as exc:
            update = {"status": "error", "error": str(exc)}
        except Exception:
            log.exception("Investigation %s failed", job["id"])
            update = {
                "status": "error",
                "error": "Unable to complete this investigation. The recorded evidence remains available.",
            }
        with self.lock:
            job.update(**update, seconds=round(time.monotonic() - started, 2))


def _priority_compare(question: str, event_id: str | None) -> bool:
    # A pinned ambulance is context, never an override for an explicitly requested timing experiment.
    if re.search(r"fixed|adaptive|timing|queue.weighted|fixe|adaptatif|توقيت", question, re.I):
        return False
    return event_id == "replay:e11c" or bool(
        re.search(r"ambulance|emergency|priority|priorit[eé]|إسعاف", question, re.I)
    )


def _should_compare(req: Question) -> bool:
    if req.compare is not None:
        return req.compare
    return bool(
        re.search(
            r"^(?:please |can you |could you )?(?:simulate\b|compare\b|"
            r"run (?:a |an )?(?:simulation|comparison|experiment)\b"
            r"|what if\b|simule\b|comparez\b|قارن|حاكي)",
            req.question,
            re.I,
        )
    )


def _session(request: Request) -> Session:
    with _init_lock:
        if not hasattr(request.app.state, "intelligence"):
            request.app.state.intelligence = Session()
        return request.app.state.intelligence


def _submit(session: Session, spec: Experiment) -> dict[str, Any]:
    try:
        return session.experiments.request(spec)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    except OverflowError as exc:
        raise HTTPException(429, str(exc)) from exc


def _comparison(session: Session, ident: str) -> dict[str, Any]:
    try:
        return session.experiments.fetch(ident)
    except KeyError as exc:
        raise HTTPException(404, "Comparison not found in this session.") from exc


@router.get("/status")
def status(request: Request) -> dict[str, Any]:
    ready, model = inference.local_status()
    return {
        "cloud_configured": inference.cloud_configured(),
        "local_ready": ready,
        "local_model": model,
        "policy": city_policy(),
        "latest_comparison": _session(request).experiments.latest(),
    }


@router.put("/policy")
def set_policy(policy: CityPolicy, x_tazyn_official: Annotated[str | None, Header()] = None) -> CityPolicy:
    expected = os.getenv("TAZYN_OFFICIAL_TOKEN")
    if not expected or not x_tazyn_official or not secrets.compare_digest(expected.encode(), x_tazyn_official.encode()):
        raise HTTPException(403, "A configured Taza official credential is required to change city priorities.")
    save_policy(policy)
    return policy


@router.get("/monitor")
def alerts(request: Request) -> dict[str, Any]:
    return monitor(request.app.state.city.snapshot(lite=True))


@router.post("/ask", status_code=202)
def ask(req: Question, request: Request) -> dict[str, str]:
    session = _session(request)
    live = request.app.state.city
    snap = live.snapshot(lite=True)
    event_id = req.event_id or (session.fetch(req.previous_id)["event_id"] if req.previous_id else None)
    frame = snap.get("frame")
    if event_id and event_id != "replay:e11c":
        if not frame or not snap.get("run_id"):
            raise HTTPException(409, "The selected city run is no longer available.")
        if not any(r["id"] == event_id for r in frame.get("events", [])):
            try:
                history = live.history(snap["run_id"])
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
            # Keep the other observations pinned to the original snapshot.
            older = [ev for ev in history["events"] if ev["id"] == event_id and ev["t_s"] <= frame["t_s"]]
            pinned = {event_id, *(ev.get("ambulance_id") for ev in older)}
            ids = {unit["id"] for unit in frame["ambulances"]}
            frame["events"] = frame["events"] + older
            frame["ambulances"] = frame["ambulances"] + [
                a for a in history["ambulances"] if a["id"] in pinned and a["id"] not in ids
            ]
    return {"id": session.ask(req, snap)}


@router.get("/jobs/{ident}")
def job(ident: str, request: Request) -> dict[str, Any]:
    return _session(request).fetch(ident)


@router.post("/jobs/{ident}/advisory")
def save(ident: str, request: Request) -> dict[str, Any]:
    state = _session(request)
    with state.lock:
        result = state.fetch(ident)
        if result["status"] != "done" or not result["answer"]:
            raise HTTPException(409, "Only a completed answer can be saved.")
        if "advisory" not in result:
            note = Advisory(
                title=result["question"][:120],
                detail=result["answer"][:1200],
                category="general",
                author="ai-agent",
                place="Taza",
            )
            state.jobs[ident]["advisory"] = post_advisory(note, request)
        return state.jobs[ident]["advisory"]


@router.post("/comparisons", status_code=202)
def compare(spec: Experiment, request: Request) -> dict[str, Any]:
    return _submit(_session(request), spec)


@router.get("/comparisons/{ident}")
def comparison(ident: str, request: Request) -> dict[str, Any]:
    return _comparison(_session(request), ident)


@router.post("/comparisons/{ident}/cancel")
def cancel(ident: str, request: Request) -> dict[str, Any]:
    try:
        return _session(request).experiments.cancel(ident)
    except KeyError as exc:
        raise HTTPException(404, "Comparison not found in this session.") from exc
