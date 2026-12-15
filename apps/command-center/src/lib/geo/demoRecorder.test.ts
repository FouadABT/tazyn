import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CitySnapshot, ControllerReport, SignalHead } from "../city";
import { RN29 } from "../mobility";
import {
  DEMO_LIMIT, demoReadings, demoSource, discardDemo, downloadDemo, startDemo, stopDemo, useDemoRecording,
} from "./demoRecorder";

const heads: SignalHead[] = [
  { edge: "n", group: "NS", approach: "N", links: [0], x: 0, y: 0, dir: [0, -1], stop: [0, 0, 1, 0] },
  { edge: "e", group: "EW", approach: "E", links: [1], x: 0, y: 0, dir: [-1, 0], stop: [0, 0, 0, 1] },
];

function feed(change: Partial<ControllerReport> = {}): CitySnapshot {
  const controller: ControllerReport = {
    platform: "qnx", clock: "realtime", state: "NS_GREEN", mode: "ADAPTIVE", strategy: "queue-weighted",
    advice: "on", ns: "G", ew: "R", lost: null, plan_ns_ms: 12000, plan_ew_ms: 12000, last_decision: null,
    recommendations: { accepted: 0, rejected: 0, withheld: 0, optimizer_errors: 0 },
    monitor: {
      checks: 24, violations: 3, controller_violations: 1, display_checks: 24, display_violations: 2, last_violation: null,
    },
    ...change,
  };
  return {
    run_id: "run:demo", run: { realtime: true }, status: "running", speed: 1, error: null,
    frame: {
      t_s: 28800, clock: "08:00:00", vehicles: [], hotspots: [], provenance: {},
      stats: { on_network: 15, arrived: 1, mean_speed_kmh: 20, stopped: 0, teleports: 0, demand_this_hour: 3 },
      parking: { areas: [], parked: 0, heading: 0, assigned_total: 0, redirected_total: 0, no_space_total: 0 },
      signals: [{ id: RN29, state: "ry", queue: 7, controlled_by: "tazyn", controller, approaches: null }],
      closures: [{ status: "closed", edge: "e", street: "Road", t_s: 28799, affected: [], shape: [] }],
      ambulances: [{
        id: "ambulance-1", target: RN29, approach: "W", x: 0, y: 0, status: "driving", route_version: 2,
        requests: [
          { id: "old", junction: RN29, group: "EW", verdict: "ACCEPTED", state: "requested", route_version: 1 },
          { id: "new", junction: RN29, group: "EW", verdict: "QUEUED", state: "requested", route_version: 2 },
        ],
      }],
    },
  };
}

it("records displayed SUMO aspects, cumulative local alerts and only the matching trip request", () => {
  const snap = feed();
  expect(demoReadings(snap, heads, false)).toMatchObject({
    ns: "R", ew: "Y", source: "QNX · gateway report", mode: "Adaptive · Advice on", alerts: 3,
    trip: "Ambulance · driving", priority: "RN29 · Priority requested", closures: "1 road closed",
  });
  const request = snap.frame!.ambulances![0]!.requests[1]!;
  request.verdict = "ACCEPTED";
  expect(demoReadings(snap, heads, false).priority).toContain("EW priority accepted");
  request.state = "cleared";
  request.clear_verdict = "ACCEPTED";
  expect(demoReadings(snap, heads, false).priority).toContain("Priority cleared");
  expect(demoReadings(snap, [], false).ns).toBe("?");
});

it("never claims an active QNX source from host, lost, stale, or finished telemetry", () => {
  expect(demoReadings(feed({ platform: "host" }), heads, false).source).toBe("Host controller");
  expect(demoReadings(feed({ lost: "timeout" }), heads, false).source).toBe("Controller offline");
  expect(demoReadings(feed({ mode: "FALLBACK", advice: "paused" }), heads, false).mode).toBe("Fallback · Advice paused");
  expect(demoReadings(feed(), heads, true)).toMatchObject({ ns: "?", ew: "?", alerts: undefined, clock: "Feed stale" });
  expect(demoReadings({ ...feed(), status: "finished" }, heads, false).source).toBe("Source unavailable");
});

function camera(mp4 = true) {
  vi.useFakeTimers();
  const city = document.createElement("canvas");
  const labels = document.createElement("canvas");
  city.width = labels.width = 1600;
  city.height = labels.height = 800;
  const output = {
    drawImage: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), roundRect: vi.fn(),
    fillText: vi.fn(), fill: vi.fn(),
  };
  const stop = vi.fn();
  const capture = vi.fn(() => ({ getTracks: () => [{ stop }] }));
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(tag => {
    const el = create(tag);
    if (tag === "canvas") Object.assign(el, { getContext: () => output, captureStream: capture });
    return el;
  });
  class Recorder {
    static isTypeSupported(mime: string) { return mp4 || mime.startsWith("video/webm"); }
    state = "inactive";
    mimeType: string;
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    constructor(_: MediaStream, options: MediaRecorderOptions) { this.mimeType = options.mimeType!; }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["video"]) });
      this.onstop?.();
    }
  }
  vi.stubGlobal("MediaRecorder", Recorder);
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:test";
    static revokeObjectURL = revoke;
  });
  const source = demoSource(city, labels, heads, "elevation attribution");
  const { result } = renderHook(useDemoRecording);
  return { source, result, output, city, labels, capture, stop, revoke };
}

describe("local demo capture", () => {
  afterEach(() => {
    cleanup();
    stopDemo();
    discardDemo();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("copies only the two city canvases with the same crop, rate-limits and releases the recording", () => {
    const { source, result, output, city, labels, capture, stop, revoke } = camera();
    expect(source.needsFrame(100)).toBe(false);
    act(() => { startDemo(); startDemo(); });
    expect(capture).toHaveBeenCalledExactlyOnceWith(20);
    expect(source.needsFrame(100)).toBe(true);
    source.draw(100, feed(), 0.25);
    source.draw(120, feed(), 0.25);
    expect(output.drawImage).toHaveBeenCalledTimes(2);
    expect(output.drawImage.mock.calls[0]![0]).toBe(city);
    expect(output.drawImage.mock.calls[1]![0]).toBe(labels);
    expect(output.drawImage.mock.calls[0]!.slice(1)).toEqual(output.drawImage.mock.calls[1]!.slice(1));
    expect(output.drawImage.mock.calls[0]!.slice(-2)).toEqual([1280, 720]);
    source.draw(5100, feed(), 0.25);
    expect(output.fillText.mock.calls.some(([line]) => line === "Feed stale")).toBe(true);
    act(stopDemo);
    expect(result.current).toMatchObject({ state: "ready", url: "blob:test", format: "mp4" });
    expect(stop).toHaveBeenCalledOnce();
    let filename = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download;
    });
    downloadDemo();
    expect(filename).toMatch(/\.mp4$/);
    act(discardDemo);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:test");
    source.dispose();
  });

  it("falls back to WebM and stops at the limit without timers or tracks left running", () => {
    const { source, result, stop } = camera(false);
    act(startDemo);
    source.draw(0, feed(), 0);
    act(() => { vi.advanceTimersByTime(DEMO_LIMIT * 1000); });
    expect(result.current).toMatchObject({ state: "ready", seconds: 160, format: "webm" });
    expect(stop).toHaveBeenCalledOnce();
    expect(source.needsFrame(200000)).toBe(false);
    source.dispose();
  });

  it("ends when leaving 3D and reports unavailable sources without starting another recording", () => {
    const { source, result, capture } = camera();
    act(startDemo);
    source.draw(0, feed(), 0);
    act(source.dispose);
    expect(result.current.state).toBe("ready");
    act(startDemo);
    expect(result.current.state).toBe("error");
    expect(capture).toHaveBeenCalledOnce();
  });

  it("contains canvas capture failures without throwing into the renderer", () => {
    const { source, result, output, stop } = camera();
    act(startDemo);
    output.drawImage.mockImplementation(() => { throw new Error("Capture unavailable"); });
    act(() => source.draw(0, feed(), 0));
    expect(result.current).toMatchObject({ state: "error", error: "Capture unavailable" });
    expect(stop).toHaveBeenCalledOnce();
    source.dispose();
  });
});
