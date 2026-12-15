import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { incidentApi, type Detour } from "../lib/incidents";
import { recordedEvents, RN29, type Mobility, type Sample } from "../lib/mobility";
import { Incidents, EventSummary, Parking } from "./Response";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Recorded signal history", () => {
  it("keeps the green before the request and deduplicates repeated readings", () => {
    const sample = (t_s: number, cmd?: string): Sample => ({
      clock: new Date(t_s * 1000).toISOString().slice(11, 19),
      ambulances: [],
      t_s,
      signals: {
        [RN29]: {
          platform: "qnx",
          state: "EW_GREEN",
          mode: "ADAPTIVE",
          ns: "R",
          ew: "G",
          lost: null,
          preempt: "none",
          controller_violations: 0,
          display_violations: 0,
          fallbacks: 0,
          advice: "on",
          last_emergency: cmd ? { cmd, id: "a", verdict: "ACCEPTED", code: "OK" } : null,
        },
      },
    });
    const events = recordedEvents([sample(0), sample(6, "EMERG"), sample(7, "EMERG"), sample(9, "EMERG_CLEAR")], RN29);
    expect(events.map((e) => [e.kind, e.t_s])).toEqual([
      ["state", 0],
      ["EMERG", 6],
      ["EMERG_CLEAR", 9],
    ]);
    expect(events.every((e) => e.run_id === "replay:e11c" && e.platform === "qnx")).toBe(true);
  });
});

function model(remaining: string[], ids: string[] = []) {
  const trip = {
    id: "a",
    target: RN29,
    status: "driving",
    requests: [],
    remaining,
    route_version: 2,
    proposals: ids.map(
      (id): Detour => ({
        id,
        status: "pending",
        path: [],
        reason: "Reported closure",
        shape: [],
        turn_edge: "turn",
        shared_junctions: [],
        distance_m: 10,
        free_flow_s: 2,
        expires_s: 90,
        route_version: 2,
        run_id: "city:1",
        ambulance_id: "a",
      }),
    ),
  };
  return {
    trips: [trip],
    trip,
    junctions: [{ id: RN29, name: "RN29" }],
    junction: RN29,
    events: [],
    run: "city:1",
    link: "open",
    snap: { status: "running", run: { signals: "tazyn" } },
  } as unknown as Mobility;
}
const incidents = (m: Mobility) => <Incidents m={m} role="operator" start={() => {}} ask={() => {}} />;
const authorize = () =>
  fireEvent.change(screen.getByLabelText("Operator access token"), { target: { value: "test-only" } });

describe("Operator approval", () => {
  it("shows a completed detour without claiming the original junction gave clearance", () => {
    const m = model([]);
    m.focus = m.junctions[0];
    m.trip!.status = "arrived";
    m.trip!.arrived_s = 29530;
    render(<EventSummary m={m} ask={() => {}} inspect={() => {}} systems={() => {}} />);
    expect(screen.getByText("Ambulance arrived")).toBeTruthy();
    expect(screen.getByText(/08:12:10.*No priority request/)).toBeTruthy();
    expect(screen.queryByText(/approaching/)).toBeNull();
  });
  it("never advertises space from an incomplete parking reading", () => {
    const m = {
      ...model([]),
      network: { parking: [{ id: "lot", name: "Park" }] },
      frame: { parking: { areas: [{ id: "lot", occupied: 1, heading: 1 }] } },
    } as unknown as Mobility;
    render(<Parking m={m} ask={() => {}} selection="lot" select={() => {}} />);
    expect(screen.getByText("Capacity unknown")).toBeTruthy();
    expect(screen.queryByText("available after incoming trips")).toBeNull();
  });
  it("never silently substitutes the next road after the selected turn disappears", () => {
    const { rerender } = render(incidents(model(["start", "turn", "next"])));
    authorize();
    const button = screen.getByRole("button", { name: "Confirm closure" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Road ahead"), { target: { value: "turn" } });
    expect(button.disabled).toBe(false);
    rerender(incidents(model(["turn", "next"])));
    expect(button.disabled).toBe(true);
  });
  it("ties each decision to its own proposal, route version and reason", async () => {
    const decide = vi.spyOn(incidentApi, "decide").mockResolvedValue({ queued: "a" });
    const { rerender } = render(incidents(model([], ["first", "second"])));
    authorize();
    const buttons = () => screen.getAllByRole("button", { name: "Approve detour" }) as HTMLButtonElement[];
    fireEvent.change(screen.getAllByLabelText("Reason for decision")[0]!, { target: { value: "Review complete" } });
    expect(buttons()[0]!.disabled).toBe(false);
    expect(buttons()[1]!.disabled).toBe(true);
    expect(decide).not.toHaveBeenCalled();
    fireEvent.click(buttons()[0]!);
    await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "first", route_version: 2 }),
      "approve",
      "Review complete",
      "test-only",
    );
    rerender(incidents(model([], ["third"])));
    expect(buttons()[0]!.disabled).toBe(true);
  });
  it("hides the credentials and action controls from other roles", () => {
    render(<Incidents m={model(["one", "two"], ["first"])} role="planner" start={() => {}} ask={() => {}} />);
    expect(screen.queryByLabelText("Operator access token")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve detour" })).toBeNull();
  });
});
