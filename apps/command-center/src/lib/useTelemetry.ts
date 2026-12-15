import { useEffect, useRef, useState } from "react";
import type { ControllerEvent, Frame, TelemetryMessage } from "./types";

export type LinkState = "connecting" | "open" | "closed";

export interface TelemetryState {
  frame: Frame | null;
  link: LinkState;
  history: { t: number; queue: number }[];
  lastFrameAt: number | null;
  events: ControllerEvent[];
  error: string | null;
}

const HISTORY = 240;
const EVENT_LOG = 400;

/** Subscribes to /ws/telemetry with automatic reconnect. */
export function useTelemetry(): TelemetryState {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<LinkState>("connecting");
  const [history, setHistory] = useState<{ t: number; queue: number }[]>([]);
  const [lastFrameAt, setLastFrameAt] = useState<number | null>(null);
  const [events, setEvents] = useState<ControllerEvent[]>([]);
  const retry = useRef<number | undefined>(undefined);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    const connect = () => {
      setLink("connecting");
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws/telemetry`);
      ws.onopen = () => {
        if (!closed) setLink("open");
      };
      ws.onmessage = (ev) => {
        if (closed) return;
        const f = JSON.parse(ev.data as string) as TelemetryMessage;
        if ("stopped" in f || "error" in f || f.signal?.state === "LOST") {
          setFrame(null);
          setError("stopped" in f ? null : f.error || "Controller state unavailable.");
          setEvents([]);
          setHistory([]);
          setLastFrameAt(null);
          return;
        }
        setError(null);
        setFrame(f);
        setLastFrameAt(Date.now());
        if (f.events) {
          setEvents((log) => {
            const reset = log.length > 0 && f.t_ms < log[log.length - 1]!.t_ms;
            return [...(reset ? [] : log), ...f.events].slice(-EVENT_LOG);
          });
        }
        if (f.approaches) {
          const q = Object.values(f.approaches).reduce((acc, a) => acc + a.queue, 0);
          setHistory((h) => {
            const reset = h.length > 0 && f.t_ms < h[h.length - 1]!.t;
            return [...(reset ? [] : h), { t: f.t_ms, queue: q }].slice(-HISTORY);
          });
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setFrame(null);
        setLastFrameAt(null);
        setEvents([]);
        setHistory([]);
        setLink("closed");
        if (!closed) retry.current = window.setTimeout(connect, 1500);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(retry.current);
      ws?.close();
    };
  }, []);

  return { frame, link, history, lastFrameAt, events, error };
}
