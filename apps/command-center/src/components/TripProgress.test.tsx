import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ambulance } from "../lib/city";
import type { Vehicle } from "../lib/cars";
import type { CityEvent, PriorityRequest } from "../lib/incidents";
import type { Mobility } from "../lib/mobility";
import { TripProgress } from "./TripProgress";

afterEach(cleanup);

const req: PriorityRequest = {
  id: "priority-1",
  junction: "junction:centre",
  group: "NS",
  verdict: "ACCEPTED",
  state: "requested",
};
const trip: Ambulance = {
  id: "ambulance-1",
  incident_id: "incident:1",
  target: req.junction,
  approach: "N",
  status: "driving",
  x: 50,
  y: 40,
  departed_s: 28800,
  free_flow_s: 48,
  requests: [req],
};
const car: Vehicle = [trip.id, 50, 40, 30, 0, "a", -1];
const event: CityEvent = {
  run_id: "run:1",
  id: "event:1",
  kind: "request",
  detail: "",
  t_s: 28812,
  ambulance_id: trip.id,
  junction: req.junction,
  request_id: req.id,
  verdict: req.verdict,
};

function show(changes: Partial<Ambulance> = {}, events: CityEvent[] = [], vehicles = [car], stale = false) {
  const follow = vi.fn();
  const review = vi.fn();
  const m = {
    run: event.run_id,
    snap: { status: "running" },
    frame: { t_s: 28865, vehicles, events },
    events: [],
    junctions: [{ id: trip.target, name: "Market Street" }],
  } as unknown as Mobility;
  render(<TripProgress m={m} trip={{ ...trip, ...changes }} follow={follow} review={review} stale={stale} />);
  return { follow, review };
}

describe("Ambulance trip progress", () => {
  it("uses simulation time and leaves follow and route review to the operator", () => {
    const { follow, review } = show({ routing: "Awaiting approval" });
    expect(screen.getByText("01:05")).toBeTruthy();
    expect(screen.getByText("Priority accepted")).toBeTruthy();
    expect(screen.getByText("Route needs review")).toBeTruthy();
    expect(screen.queryByText("Priority ended")).toBeNull();
    expect(follow).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Follow in 3D" }));
    expect(follow).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Review route" }));
    expect(review).toHaveBeenCalledOnce();
  });

  it("shows actual travel time and both controller acknowledgements separately", () => {
    show(
      { status: "arrived", arrived_s: 28832.5, requests: [{ ...req, state: "cleared", clear_verdict: "ACCEPTED" }] },
      [event, { ...event, t_s: 28825, clear_verdict: "ACCEPTED" }],
    );
    for (const text of [
      "Travel time",
      "00:32.5",
      "Priority accepted",
      "08:00:12",
      "Priority ended",
      "08:00:25",
      "Arrived",
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow in 3D" })).toBeNull();
  });

  it("does not equate arrival or a cleared state with controller confirmation", () => {
    show({ status: "arrived", requests: [{ ...req, state: "cleared" }] });
    expect(screen.getByText("Arrived")).toBeTruthy();
    expect(screen.getByText("Release unconfirmed")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("Priority ended")).toBeNull();
  });

  it.each([
    ["QUEUED", "Release queued"],
    ["REJECTED", "Release rejected"],
    ["LOST", "Release unconfirmed"],
  ])("keeps a %s release distinct from an earlier route's acceptance", (clear_verdict, label) => {
    show({
      status: "unconfirmed",
      route_version: 2,
      requests: [{ ...req, route_version: 1, clear_verdict }],
    });
    expect(screen.getByText(/Earlier route/)).toBeTruthy();
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText("Arrival unconfirmed")).toBeTruthy();
    expect(screen.queryByText("Priority ended")).toBeNull();
  });

  it.each([
    ["WAITING", "Priority deferred"],
    ["QUEUED", "Priority queued"],
    ["REJECTED", "Priority rejected"],
    ["LOST", "Priority unconfirmed"],
  ])("handles %s without borrowing another junction's acceptance", (verdict, title) => {
    show({
      requests: [
        { ...req, verdict },
        { ...req, junction: "junction:other" },
      ],
    });
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByText("Priority accepted")).toBeNull();
    expect(screen.queryByText("Priority ended")).toBeNull();
  });

  it("keeps timestamps and target crossing specific to this run, incident, vehicle and request", () => {
    show({}, [
      { ...event, run_id: "run:previous" },
      { ...event, incident_id: "incident:2" },
      { ...event, ambulance_id: "ambulance-2", kind: "crossing" },
      { ...event, request_id: "priority-2" },
    ]);
    expect(screen.queryByText("08:00:12")).toBeNull();
    expect(screen.queryByText("Target junction passed")).toBeNull();
  });

  it("does not turn a failed dispatch into a departure or claim a priority request", () => {
    const { review } = show({ status: "failed: dispatch road is closed", departed_s: null, requests: [] });
    expect(screen.getByText("Dispatch failed")).toBeTruthy();
    expect(screen.getByText("dispatch road is closed")).toBeTruthy();
    expect(screen.queryByText("Ambulance dispatched")).toBeNull();
    expect(screen.queryByText("Priority accepted")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Incident details" }));
    expect(review).toHaveBeenCalledOnce();
  });

  it("shows a last reading without offering a stale follow action", () => {
    show({}, [], [car], true);
    expect(screen.getByText("Last elapsed time")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow in 3D" })).toBeNull();
  });

  it("requires matching live map coordinates to follow", () => {
    show(
      { requests: [] },
      [],
      [
        ["ambulance-2", 2, 2, 10, 30, "a", -1],
        [trip.id, NaN, 2, 10, 30, "a", -1],
      ],
    );
    expect(screen.getByText("No request recorded at this junction")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow in 3D" })).toBeNull();
  });
});
