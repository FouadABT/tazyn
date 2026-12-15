import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OperatorBrief, type OperatorPage } from "./OperatorBrief";
import { incidentApi } from "../lib/incidents";
import type { Ambulance, CityFrame, CityNetwork } from "../lib/city";
import { type Mobility, RN29 } from "../lib/mobility";
import type { TrafficSession } from "../lib/trafficCheck";

const j = { id: RN29, x: 120, y: 90, name: "RN29 × Rue Anoual" };
const older: Ambulance = {
  id: "ambulance-1",
  target: RN29,
  status: "arrived",
  x: 0,
  y: 0,
  requests: [],
  approach: "W",
  departed_s: 20,
  arrived_s: 38,
};
const current: Ambulance = { ...older, id: "ambulance-2", status: "driving", arrived_s: null, departed_s: 54 };
function view(page: OperatorPage, trips: Ambulance[] = [older], live = true) {
  const frame = {
    signals: [
      {
        id: RN29,
        controlled_by: "tazyn",
        queue: 3,
        approaches: { W: { queue: 3 } },
        controller: {
          mode: "ADAPTIVE",
          platform: "qnx",
          advice: "on",
          strategy: "queue-weighted",
          monitor: { violations: 0 },
          ns: "R",
          ew: "G",
        },
      },
    ],
    vehicles: trips.map((a) => [a.id, 110, 88, 20, 90, "a", -1]),
    t_s: 60,
    stats: { on_network: 15, stopped: 4, mean_speed_kmh: 35 },
  } as unknown as CityFrame;
  const m = {
    frame,
    network: { pois: [], smart_junctions: [j] } as unknown as CityNetwork,
    focus: j,
    junctions: [j],
    source: "QNX 8.0",
    run: "run:test",
    trips,
    trip: trips[0],
    selectTrip: vi.fn(),
    link: "open",
    snap: { status: "running" },
    events: [],
  } as unknown as Mobility;
  const session = { live, expired: !live, start: vi.fn() } as unknown as TrafficSession;
  return {
    page,
    m,
    session,
    role: "operator" as const,
    ask: vi.fn(),
    incidents: vi.fn(),
    compare: vi.fn(),
    open: vi.fn(),
    locate: vi.fn(),
    follow: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("reviews the named queue and asks for an explicit action only in the operator view", () => {
  const props = view("brief");
  const r = render(<OperatorBrief {...props} />);
  fireEvent.click(screen.getByText("Review options"));
  expect(props.open).toHaveBeenCalledWith("review", RN29);
  fireEvent.click(screen.getByRole("button", { name: "Analyze this junction with AI" }));
  expect(props.ask).toHaveBeenCalledWith(RN29, expect.any(String));
  r.rerender(<OperatorBrief {...props} page="review" role="planner" />);
  expect(screen.queryByText("Approve pausing advice")).toBeNull();
  r.rerender(<OperatorBrief {...props} page="review" />);
  expect(props.session.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Approve pausing advice"));
  expect(props.session.start).toHaveBeenCalledExactlyOnceWith(RN29, "pause");
});

it("does not expose a change action or live forecast for a stale frame", () => {
  render(<OperatorBrief {...view("review", [], false)} />);
  expect(screen.getByText("Waiting for live updates")).toBeTruthy();
  expect(screen.queryByText("Approve pausing advice")).toBeNull();
  expect(screen.queryByText("Local forecast")).toBeNull();
});

it("pins one newly observed trip and opens that exact trip even after a second arrival", async () => {
  const send = vi.spyOn(incidentApi, "dispatch").mockResolvedValue({ queued: "ambulance" });
  const r = render(<OperatorBrief {...view("response")} />);
  expect(send).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByText("Send simulated ambulance"));
  });
  expect(send).toHaveBeenCalledExactlyOnceWith(RN29, "W");
  expect(screen.queryByText("Arrived")).toBeNull();
  const props = view("response", [older, current]);
  r.rerender(<OperatorBrief {...props} />);
  expect(props.m.selectTrip).toHaveBeenCalledWith(current);
  const next = view("response", [older, current, { ...current, id: "ambulance-3" }]);
  r.rerender(<OperatorBrief {...next} />);
  fireEvent.click(screen.getByText("Follow in 3D"));
  expect(next.follow).toHaveBeenCalledWith(current);
  fireEvent.click(screen.getByText("Incident details"));
  expect(next.m.selectTrip).toHaveBeenCalledWith(current);
  expect(next.incidents).toHaveBeenCalledOnce();
});

it.each(["rejected", "timeout", "ambiguous"])("does not present a previous trip for a %s dispatch", async (mode) => {
  vi.useFakeTimers();
  const send = vi.spyOn(incidentApi, "dispatch");
  if (mode === "rejected") send.mockRejectedValue(new Error("Queue full"));
  else send.mockResolvedValue({ queued: "ambulance" });
  const r = render(<OperatorBrief {...view("response")} />);
  await act(async () => {
    fireEvent.click(screen.getByText("Send simulated ambulance"));
  });
  if (mode === "timeout")
    act(() => {
      vi.advanceTimersByTime(12001);
    });
  if (mode === "ambiguous")
    r.rerender(<OperatorBrief {...view("response", [older, current, { ...current, id: "ambulance-3" }])} />);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.queryByText("Arrived")).toBeNull();
  expect(screen.queryByText("Follow in 3D")).toBeNull();
});
