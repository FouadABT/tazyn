import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cityApi, type CitySnapshot, type ControllerReport, type QnxTiming, type SmartJunction } from "../lib/city";
import { ControllerPanel } from "./ControllerPanel";

const junctions: SmartJunction[] = Array.from({ length: 5 }, (_, i) => ({
  id: "junction:" + i,
  name: "Street " + i,
  sumo_id: String(i),
  x: 100 + i,
  y: 300,
  incoming: 4,
  snap_m: 0,
}));
const selected = junctions[2]!.id;
const props = { junctions, selected, select: vi.fn(), locate: vi.fn(), stale: false };
const timing: QnxTiming = {
  status: "fresh",
  observed_at: "2026-12-14T12:00:00Z",
  age_s: 1,
  stale_after_s: 15,
  controllers: {
    [selected]: {
      period_us: 10000,
      budget_us: 500,
      samples: 380,
      misses: 1,
      late_min_us: 7,
      late_mean_us: 24,
      late_max_us: 615,
      hist: [100, 275, 2, 2, 1, 0, 0],
    },
  },
};

function snapshot(changes: Partial<ControllerReport> = {}): CitySnapshot {
  const controller: ControllerReport = {
    platform: "host",
    clock: "simulation",
    mode: "ADAPTIVE",
    state: "NS_GREEN",
    ns: "G",
    ew: "R",
    fallbacks: 0,
    advice: "on",
    lost: null,
    plan_ns_ms: 12000,
    plan_ew_ms: 12000,
    strategy: "queue-weighted",
    last_decision: null,
    recommendations: { accepted: 2, rejected: 0, withheld: 0, optimizer_errors: 0 },
    monitor: {
      checks: 37,
      violations: 0,
      controller_violations: 0,
      display_checks: 12,
      display_violations: 0,
      last_violation: null,
    },
  };
  return {
    run_id: "run:test",
    status: "running",
    speed: 1,
    error: null,
    run: { signals: "tazyn" },
    frame: {
      t_s: 20,
      clock: "00:00:20",
      vehicles: [],
      hotspots: [],
      provenance: {},
      stats: { arrived: 0, on_network: 0, mean_speed_kmh: 0, stopped: 0, teleports: 0, demand_this_hour: 0 },
      parking: { areas: [], parked: 0, heading: 0, assigned_total: 0, redirected_total: 0, no_space_total: 0 },
      signals: junctions.map(({ id }) => ({
        id,
        controlled_by: "tazyn",
        queue: 0,
        state: "Gr",
        approaches: null,
        controller: id === selected ? { ...controller, ...changes } : controller,
      })),
    },
  };
}

beforeEach(() => {
  vi.spyOn(cityApi, "advice").mockResolvedValue({ queued: "advice" });
  vi.spyOn(cityApi, "ambulance").mockResolvedValue({ queued: "ambulance" });
  vi.spyOn(cityApi, "qnxTiming").mockResolvedValue(timing);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("separates simulated host lights, independent timing, and per-junction navigation", async () => {
  render(<ControllerPanel {...props} snap={snapshot()} />);
  expect(screen.getByText("5 of 5 reporting")).toBeTruthy();
  expect(screen.getAllByText("Host · Adaptive")).toHaveLength(5);
  const row = screen.getByRole("button", { name: /Street 2.*North–south green.*East–west red/i });
  expect(row.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /^Street 3/ }));
  fireEvent.click(screen.getByRole("button", { name: "Locate Street 4" }));
  expect(props.select).toHaveBeenCalledWith("junction:3");
  expect(props.locate).toHaveBeenCalledWith("junction:4");
  expect(cityApi.advice).not.toHaveBeenCalled();
  expect(cityApi.ambulance).not.toHaveBeenCalled();
  expect(await screen.findByText("615 µs")).toBeTruthy();
  expect(screen.getByText(/Separate feed/)).toBeTruthy();
});

it("requests advice changes only at the selected junction and waits for reported recovery", async () => {
  const { rerender } = render(<ControllerPanel {...props} snap={snapshot({ platform: "qnx" })} />);
  expect(screen.getByText(/gateway, unverified/)).toBeTruthy();
  fireEvent.click(screen.getByText("Pause advice"));
  expect(cityApi.advice).toHaveBeenCalledWith(false, selected);
  expect(screen.getByText("Waiting…")).toBeTruthy();
  expect(screen.queryByText(/Fallback/)).toBeNull();
  rerender(<ControllerPanel {...props} snap={snapshot({ mode: "FALLBACK", advice: "paused" })} />);
  fireEvent.click(screen.getByText("Resume advice"));
  expect(cityApi.advice).toHaveBeenLastCalledWith(true, selected);
  const recovered = snapshot({ fallbacks: 1 });
  recovered.frame!.events = ["ADAPTIVE", "ADAPTIVE", "FALLBACK", "ADAPTIVE", "FAULT"].map((mode, i) => ({
    id: "event:" + i,
    run_id: i === 4 ? "run:old" : "run:test",
    junction: selected,
    mode,
    t_s: 5 * i,
    kind: "signal",
    detail: "",
  }));
  rerender(<ControllerPanel {...props} snap={recovered} />);
  const track = screen.getByRole("list", { name: /Recent controller modes/ });
  expect(
    within(track)
      .getAllByRole("listitem")
      .map((el) => el.textContent),
  ).toEqual(["Adaptive00:00:00", "Fallback00:00:10", "Adaptive00:00:15"]);
  expect(await screen.findByText("615 µs")).toBeTruthy();
});

it("explains when the simulated display fell short independently of controller checks", async () => {
  const sample = {
    ...timing.controllers[selected]!,
    period_us: 50000,
    budget_us: 25000,
    late_max_us: 1229061,
    misses: 1,
  };
  vi.mocked(cityApi.qnxTiming).mockResolvedValue({ ...timing, controllers: { [selected]: sample } });
  const snap = snapshot({ platform: "qnx", fallbacks: 1 });
  const monitor = snap.frame!.signals[2]!.controller!.monitor;
  monitor.violations = monitor.display_violations = 1;
  monitor.last_violation = { t_ms: 5000, invariant: "INV-3 displayed green too short", detail: "NS 6500 ms" };
  render(<ControllerPanel {...props} snap={snap} />);
  expect(screen.getByText("Controller violations 0 · Display violations 1")).toBeTruthy();
  expect(screen.getByText(/displayed green too short/)).toBeTruthy();
  expect(screen.getByText("1 fallback")).toBeTruthy();
  expect((await screen.findByText("1.23 s")).title).toBe("1229061 µs");
  expect(screen.getByText(/25 ms budget/)).toBeTruthy();
});

it("suppresses stale city readings and hides stale or missing timing counters", async () => {
  vi.mocked(cityApi.qnxTiming).mockResolvedValue({ ...timing, status: "stale", age_s: 17 });
  const { rerender } = render(<ControllerPanel {...props} snap={snapshot()} stale />);
  expect(await screen.findByText("Stale · 17s ago")).toBeTruthy();
  expect(screen.queryByText("615 µs")).toBeNull();
  expect(screen.queryByText("Pause advice")).toBeNull();
  expect(screen.queryByText("Send simulated ambulance")).toBeNull();
  expect(screen.queryByText("green")).toBeNull();
  rerender(<ControllerPanel {...props} snap={null} />);
  expect(screen.getByText(/Start a TAZYN simulation/)).toBeTruthy();
});

it("keeps SUMO signals independent of a fresh timing feed and never offers TAZYN controls", async () => {
  const sumo = snapshot();
  sumo.run.signals = "sumo";
  sumo.frame!.signals = sumo.frame!.signals.map((s) => ({ ...s, controller: null, controlled_by: "sumo" }));
  render(<ControllerPanel {...props} snap={sumo} />);
  expect(await screen.findByText("615 µs")).toBeTruthy();
  expect(screen.getAllByText("SUMO")).toHaveLength(5);
  expect(screen.queryByText("Pause advice")).toBeNull();
  expect(screen.queryByText("Send simulated ambulance")).toBeNull();
  expect(screen.queryByText(/reported by gateway/)).toBeNull();
});

it("shows advice request errors without claiming fallback or changing a signal", async () => {
  vi.mocked(cityApi.advice).mockRejectedValue(new Error("Queue full"));
  render(<ControllerPanel {...props} snap={snapshot()} />);
  fireEvent.click(screen.getByText("Pause advice"));
  expect((await screen.findByRole("alert")).textContent).toBe("Queue full");
  expect(screen.queryByText(/Fallback/)).toBeNull();
  expect(screen.getAllByText("Host · Adaptive")).toHaveLength(5);
});

it("expires timing even if the next observer read hangs", async () => {
  vi.useFakeTimers();
  vi.mocked(cityApi.qnxTiming)
    .mockResolvedValueOnce(timing)
    .mockImplementation(() => new Promise(() => {}));
  render(<ControllerPanel {...props} snap={snapshot()} />);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("615 µs")).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByText(/Stale/)).toBeTruthy();
  expect(screen.queryByText("615 µs")).toBeNull();
});

it("disables lost or resyncing controls and reports HTTP errors without inventing counters", async () => {
  vi.mocked(cityApi.qnxTiming).mockRejectedValue(new Error("offline"));
  const { rerender } = render(<ControllerPanel {...props} snap={snapshot({ lost: "timeout" })} />);
  expect(await screen.findByText("Unavailable")).toBeTruthy();
  expect(screen.getByText("Controller link lost")).toBeTruthy();
  for (const label of ["Pause advice", "Send simulated ambulance"]) fireEvent.click(screen.getByText(label));
  expect(cityApi.ambulance).not.toHaveBeenCalled();
  expect(cityApi.advice).not.toHaveBeenCalled();
  rerender(
    <ControllerPanel
      {...props}
      snap={snapshot({ link: { losses: 1, reconnects: 1, resyncing: true, can_reconnect: true } })}
    />,
  );
  expect(screen.getByText("Waiting for the controller’s next all-red clearance")).toBeTruthy();
  fireEvent.click(screen.getByText("Pause advice"));
  expect(cityApi.advice).not.toHaveBeenCalled();
});

it("opens an operator review on the map before making a change", async () => {
  const review = vi.fn();
  const { rerender } = render(<ControllerPanel {...props} snap={snapshot()} review={review} />);
  fireEvent.click(screen.getByText("Review advice"));
  fireEvent.click(screen.getByText("Ambulance drill"));
  expect(review.mock.calls).toEqual([
    ["review", selected],
    ["response", selected],
  ]);
  expect(cityApi.advice).not.toHaveBeenCalled();
  expect(cityApi.ambulance).not.toHaveBeenCalled();
  rerender(<ControllerPanel {...props} snap={snapshot()} review={review} operator={false} />);
  expect(screen.queryByText("Review advice")).toBeNull();
  expect(screen.queryByText("Ambulance drill")).toBeNull();
  expect(await screen.findByText("615 µs")).toBeTruthy();
});

it("queues a simulated trip on explicit click only, respecting the city limit", async () => {
  const full = snapshot();
  full.frame!.ambulances = ["a", "b", "c"].map((id) => ({
    id,
    status: "driving",
    target: selected,
    approach: "N",
    requests: [],
    x: 10,
    y: 100,
  }));
  const { rerender } = render(<ControllerPanel {...props} snap={full} />);
  fireEvent.click(screen.getByText("3 simulated ambulances active"));
  expect(cityApi.ambulance).not.toHaveBeenCalled();
  rerender(<ControllerPanel {...props} snap={snapshot()} />);
  fireEvent.click(screen.getByText("Send simulated ambulance"));
  expect(await screen.findByText("Ambulance request queued")).toBeTruthy();
  expect(cityApi.ambulance).toHaveBeenCalledExactlyOnceWith(selected);
});
