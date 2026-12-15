import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Ambulance, CityFrame, ControllerReport } from "../lib/city";
import { AmbulanceRide } from "./AmbulanceRide";

const trip: Ambulance = {
  id: "ambulance-1",
  target: "junction:rn29",
  status: "driving",
  approach: "W",
  x: 1,
  y: 2,
  route_version: 1,
  requests: [
    { id: "req:1", route_version: 1, junction: "junction:rn29", group: "EW", verdict: "ACCEPTED", state: "requested" },
  ],
};

function feed(
  update: Partial<ControllerReport> = {},
  ambulance = trip,
): Pick<CityFrame, "vehicles" | "signals" | "ambulances" | "t_s"> {
  const controller: ControllerReport = {
    platform: "qnx",
    clock: "realtime",
    mode: "ADAPTIVE",
    state: "NS_GREEN",
    ns: "G",
    ew: "R",
    lost: null,
    plan_ns_ms: 12000,
    plan_ew_ms: 12000,
    strategy: "queue-weighted",
    last_decision: null,
    recommendations: { accepted: 0, rejected: 0, withheld: 0, optimizer_errors: 0 },
    monitor: {
      checks: 1,
      violations: 0,
      controller_violations: 0,
      display_checks: 1,
      display_violations: 0,
      last_violation: null,
    },
    ...update,
  };
  return {
    t_s: 100,
    vehicles: [[trip.id, 1, 2, 15, 90, "a", -1]],
    ambulances: [ambulance],
    signals: [{ id: trip.target, controlled_by: "tazyn", state: "", queue: 0, approaches: null, controller }],
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("keeps QNX acceptance distinct from the displayed lamp and only follows on click", () => {
  const follow = vi.fn();
  const { rerender } = render(<AmbulanceRide frame={feed()} follow={follow} junctions={[]} />);
  expect(screen.getByText("QNX accepted")).toBeTruthy();
  expect(screen.getByText("East–west red")).toBeTruthy();
  expect(follow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Follow ambulance" }));
  expect(follow).toHaveBeenCalledWith(trip.id);
  rerender(
    <AmbulanceRide
      frame={feed({ ns: "R", ew: "G", state: "EW_GREEN" })}
      following={trip.id}
      follow={follow}
      junctions={[]}
    />,
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("East–west green")).toBeTruthy();
});

it("only shows cleared for a confirmed release, discards old routes and ends at arrival", () => {
  const props = { junctions: [], follow: vi.fn() };
  const cleared = { ...trip, requests: [{ ...trip.requests[0]!, state: "cleared", clear_verdict: "ACCEPTED" }] };
  const { rerender } = render(<AmbulanceRide {...props} frame={feed({}, cleared)} />);
  expect(screen.getByText("Priority cleared")).toBeTruthy();
  rerender(<AmbulanceRide {...props} frame={feed({}, { ...trip, route_version: 2 })} />);
  expect(screen.getByText("En route")).toBeTruthy();
  rerender(<AmbulanceRide {...props} frame={feed({}, { ...trip, status: "arrived" })} />);
  expect(screen.queryByRole("region")).toBeNull();
});

it("does not label host or lost reports as QNX decisions and expires frozen data", () => {
  vi.useFakeTimers();
  const props = { junctions: [], follow: vi.fn() };
  const { rerender } = render(<AmbulanceRide {...props} frame={feed({ platform: "host" })} />);
  expect(screen.getByText("Controller accepted")).toBeTruthy();
  rerender(<AmbulanceRide {...props} frame={feed({ lost: "Timeout" })} />);
  expect(screen.getByText("Controller link lost")).toBeTruthy();
  expect(screen.queryByText(/QNX|East–west/)).toBeNull();
  act(() => vi.advanceTimersByTime(5001));
  expect(screen.queryByRole("region")).toBeNull();
  rerender(<AmbulanceRide {...props} frame={{ ...feed(), t_s: 101 }} />);
  expect(screen.getByText("QNX accepted")).toBeTruthy();
});
