import { useEffect, useRef, useState } from "react";
import { cityApi, type CityFrame, type CitySignal, type ControllerReport } from "./city";
import { messageOf, type Mobility } from "./mobility";
import { queueOutlook } from "./queueOutlook";

export type CheckKind = "watch" | "pause" | "resume";

export function reporting(c?: ControllerReport | null) {
  return !!c && !c.lost && !c.link?.resyncing && ["ADAPTIVE", "FIXED_TIME", "FALLBACK"].includes(c.mode);
}

export function canAdjust(signal?: CitySignal) {
  const c = signal?.controller;
  return (
    signal?.controlled_by === "tazyn" &&
    reporting(c) &&
    c?.strategy === "queue-weighted" &&
    (c.advice === "on" || c.advice === "paused")
  );
}

/** Equal simulation-time windows using the server's five-second detector samples, independent of UI frame rate. */
export function queueMinute(frame: CityFrame, id: string, end: number) {
  const rows = (frame.queue_samples ?? [])
    .filter((s) => s.t_s > end - 60 && s.t_s <= end)
    .sort((a, b) => a.t_s - b.t_s);
  if (
    rows.length !== 12 ||
    rows.some((s, i) => {
      const n = s.queues[id],
        prev = rows[i - 1];
      return n == null || !Number.isFinite(n) || n < 0 || (prev && s.t_s - prev.t_s !== 5);
    })
  )
    return null;
  return rows.reduce((sum, s) => sum + s.queues[id]!, 0) / rows.length;
}

function reading(frame: CityFrame, signal: CitySignal) {
  const c = signal.controller;
  return {
    t: frame.t_s,
    queue: signal.queue,
    mean: queueMinute(frame, signal.id, frame.t_s),
    accepted: c?.recommendations.accepted,
    violations: c?.monitor.violations,
    losses: c?.link?.losses,
    mode: c?.mode,
  };
}

export type TrafficCheck = {
  id: string;
  run: string;
  kind: CheckKind;
  start: ReturnType<typeof reading>;
  end?: ReturnType<typeof reading>;
  interrupted?: boolean;
  prediction?: { count: number; target: number; observed?: number };
};

export function updateCheck(check: TrafficCheck, run: string, frame: CityFrame): TrafficCheck {
  if (check.run !== run || check.end) return check;
  const signal = frame.signals.find((s) => s.id === check.id);
  const elapsed = frame.t_s - check.start.t;
  if (!signal || elapsed < 0) return check.interrupted ? check : { ...check, interrupted: true };
  const c = signal.controller;
  const interrupted =
    check.interrupted ||
    (check.start.mode != null && !reporting(c)) ||
    (check.start.losses != null && c?.link?.losses !== check.start.losses) ||
    (check.kind === "pause" && c?.advice !== "paused") ||
    (check.kind === "resume" && c?.advice !== "on");
  let prediction = check.prediction;
  if (prediction && prediction.observed == null && frame.t_s >= prediction.target) {
    const target = prediction.target;
    const observed = frame.queue_samples?.find((s) => s.t_s === target)?.queues[check.id];
    if (observed != null && Number.isSafeInteger(observed) && observed >= 0) prediction = { ...prediction, observed };
  }
  if (elapsed < 60)
    return (interrupted && !check.interrupted) || prediction !== check.prediction
      ? { ...check, interrupted, prediction }
      : check;
  return { ...check, prediction, end: reading(frame, signal), interrupted: interrupted || elapsed > 65 };
}

type Request = { id: string; run: string; kind: CheckKind; time: number };

/** This lives above the map so opening a street, AI, or the lab never resets an observation. */
export function useTrafficCheck(m: Mobility) {
  const { run, frame, link, snap } = m;
  const [expired, setExpired] = useState(false);
  const [check, setCheck] = useState<TrafficCheck>();
  const [pending, setPending] = useState<Request>();
  const [error, setError] = useState("");
  const lastRequest = useRef<Request | null>(null);
  const running = snap?.status === "running" && snap.run_id === run && !!frame && !m.replay;
  // Opening a socket does not refresh its retained frame. Require a new sample after an outage.
  const live = running && link === "open" && !expired;
  const time = frame?.t_s;
  useEffect(() => {
    setExpired(false);
    if (!running) return;
    const timer = window.setTimeout(() => setExpired(true), 5000);
    return () => window.clearTimeout(timer);
  }, [run, time, running]);
  useEffect(() => {
    if (running && link !== "open") setExpired(true);
  }, [running, link, time]);
  useEffect(() => {
    lastRequest.current = null;
    setCheck(undefined);
    setPending(undefined);
    setError("");
  }, [run]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      if (lastRequest.current !== pending) return;
      lastRequest.current = null;
      setPending(undefined);
      setError("Change unconfirmed. Check the latest advice state before trying again.");
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  useEffect(() => {
    if (!live || !frame) {
      if (check?.run === run && !check.end && !check.interrupted) setCheck({ ...check, interrupted: true });
      return;
    }
    if (pending && pending === lastRequest.current && pending.run === run) {
      const signal = frame.signals.find((s) => s.id === pending.id);
      const expected = pending.kind === "pause" ? "paused" : "on";
      if (!signal || !canAdjust(signal) || signal.controller?.advice !== expected || frame.t_s <= pending.time) return;
      lastRequest.current = null;
      setPending(undefined);
      setCheck({ id: pending.id, run, kind: pending.kind, start: reading(frame, signal) });
    } else if (check && !check.end) {
      const next = updateCheck(check, run, frame);
      if (next !== check) setCheck(next);
    }
  }, [pending, frame, run, live, check]);

  function start(id: string, kind: CheckKind) {
    if (!live || !frame || lastRequest.current || (check && !check.end)) return;
    const signal = frame.signals.find((s) => s.id === id);
    if (!signal) return;
    setError("");
    if (kind === "watch") {
      // Freeze the model prediction before observing the future count. Never score a refit.
      const model = queueOutlook(frame, id);
      const origin = frame.queue_samples?.filter((s) => s.t_s <= frame.t_s).at(-1)?.t_s;
      const prediction =
        model && origin != null ? { count: model.prediction, target: origin + model.seconds } : undefined;
      setCheck({ id, run, kind, start: reading(frame, signal), prediction });
      return;
    }
    if (!canAdjust(signal) || signal.controller?.advice !== (kind === "pause" ? "on" : "paused")) {
      setError("The controller state changed. Review the current plan.");
      return;
    }
    const request = { id, run, kind, time: frame.t_s };
    setCheck(undefined);
    lastRequest.current = request;
    setPending(request);
    // HTTP only confirms queuing. Start the observation when the city feed confirms the new state.
    void cityApi.advice(kind === "resume", id).catch((e) => {
      if (lastRequest.current !== request) return;
      lastRequest.current = null;
      setPending(undefined);
      setError(messageOf(e));
    });
  }

  return {
    live,
    expired,
    check: check?.run === run ? check : undefined,
    pending,
    error,
    start,
    dismiss: () => {
      setCheck(undefined);
      setError("");
    },
  };
}
export type TrafficSession = ReturnType<typeof useTrafficCheck>;
