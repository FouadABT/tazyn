import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cityApi, type Ambulance, type DevicesState, type SignalDevice } from "../lib/city";
import * as clips from "../lib/geo/demoRecorder";
import { incidentApi } from "../lib/incidents";
import { RN29, type Mobility, type Role } from "../lib/mobility";
import type { OperatorTools } from "./OperatorBrief";
import { DemoClip, JunctionDemo } from "./JunctionDemo";

vi.mock("../lib/geo/demoRecorder", async (original) => ({
  ...(await original<typeof import("../lib/geo/demoRecorder")>()),
  useDemoRecording: vi.fn(),
  startDemo: vi.fn(),
  stopDemo: vi.fn(),
  downloadDemo: vi.fn(),
  discardDemo: vi.fn(),
}));

const run = "run:morning";
const edge = "104390873";
const trip: Ambulance = {
  id: "ambulance-1", target: RN29, approach: "W", status: "driving", requests: [],
  x: 12, y: 7, remaining: ["first", edge], departed_s: 28800,
};
const barrier: NonNullable<SignalDevice["barrier"]> = {
  run_id: run, edge, state: "closed", command: "down", reported: "up", ack_seq: null,
};

function board(changes: Partial<SignalDevice> = {}) {
  return {
    signals: [{
      junction_id: RN29, connected: true, hardware: "esp32", mode: "external", transport: "usb-serial",
      shown: "RG", errors: 0, link: "ok", barrier, ...changes,
    }],
  } as DevicesState;
}

type Setup = {
  role?: Role;
  live?: boolean;
  platform?: "qnx" | "host";
  speed?: number;
  advice?: "paused" | "on";
  ambulance?: Ambulance;
  road?: "open" | "reported" | "closed";
};

function setup({ role = "operator", live = true, platform = "qnx", speed = 1, advice = "on", ambulance, road }: Setup = {}) {
  const controller = {
    platform, strategy: "queue-weighted", advice, mode: "ADAPTIVE", ns: "R", ew: "G", lost: null,
    monitor: { violations: 3, controller_violations: 1, display_violations: 2 },
  };
  const frame = {
    clock: "08:00:15", t_s: 28815, stats: { on_network: 23 },
    signals: [{ id: RN29, state: "Gr", controlled_by: "tazyn", controller }],
    ambulances: ambulance ? [ambulance] : [],
    vehicles: ambulance ? [[ambulance.id, 12, 7, 28, 0, "a", -1]] : [],
    closures: road ? [{ edge, status: road }] : [],
  };
  const m = {
    run, frame, snap: { status: "running", frame, run_id: run, speed }, events: [],
    network: { smart_junctions: [{ id: RN29, heads: [{ group: "NS", links: [0] }, { group: "EW", links: [1] }] }] },
    junctions: [{ id: RN29, name: "RN29" }], selectTrip: vi.fn(),
  } as unknown as Mobility;
  const tools = { role, session: { live }, incidents: vi.fn() } as unknown as OperatorTools;
  return { m, tools, goBack: vi.fn(), locate: vi.fn(), follow: vi.fn(), threeD: true };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => {
  vi.mocked(clips.useDemoRecording).mockReturnValue({ state: "idle", seconds: 0 });
  vi.spyOn(cityApi, "devices").mockResolvedValue(board());
  vi.spyOn(cityApi, "advice").mockResolvedValue({});
  vi.spyOn(incidentApi, "dispatch").mockResolvedValue({ queued: "ambulance" });
  vi.spyOn(incidentApi, "closure").mockResolvedValue({ queued: "closure" });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("RN29 demonstration", () => {
  it("shows SUMO display links separately from the USB board and distinguishes the two barrier readings", async () => {
    const props = setup();
    render(<JunctionDemo {...props} />);
    expect(await screen.findByText(/requested down \/ reported up/)).toBeTruthy();
    expect(screen.getByText(/No sequence acknowledgement/)).toBeTruthy();
    expect(screen.getByText(/LEDs · red \/ green/)).toBeTruthy();
    expect(screen.getByText("green")).toBeTruthy();
    expect(screen.getByText(/1 controller · 2 display findings/)).toBeTruthy();
    fireEvent.click(button("Center in 3D"));
    fireEvent.click(button("Briefing"));
    expect(props.locate).toHaveBeenCalledOnce();
    expect(props.goBack).toHaveBeenCalledOnce();
    expect(incidentApi.dispatch).not.toHaveBeenCalled();
    expect(incidentApi.closure).not.toHaveBeenCalled();
    expect(cityApi.advice).not.toHaveBeenCalled();
    expect(clips.startDemo).not.toHaveBeenCalled();
  });

  it("keeps a previous run's barrier out of current device evidence", async () => {
    vi.mocked(cityApi.devices).mockResolvedValue(board({
      barrier: { ...barrier, run_id: "run:older", reported: "down", ack_seq: 30 },
    }));
    render(<JunctionDemo {...setup()} />);
    expect(await screen.findByText(/Barrier · No current report/)).toBeTruthy();
    expect(screen.queryByText(/Command acknowledged/)).toBeNull();
    expect(screen.queryByText(/requested down/)).toBeNull();
  });

  it("withdraws the QNX operator footer and current readings when the city feed goes stale", async () => {
    vi.mocked(cityApi.devices).mockResolvedValue(board({ barrier: { ...barrier, reported: "down", ack_seq: 15 } }));
    const { rerender } = render(<JunctionDemo {...setup()} />);
    expect(await screen.findByText(/Command acknowledged/)).toBeTruthy();
    expect(screen.getByText(/QNX decides the lights/)).toBeTruthy();
    const calls = vi.mocked(cityApi.devices).mock.calls.length;
    rerender(<JunctionDemo {...setup({ live: false })} />);
    expect(screen.getByText("No recent report")).toBeTruthy();
    expect(screen.getByText(/Feed stale/)).toBeTruthy();
    expect(screen.queryByText(/Command acknowledged/)).toBeNull();
    expect(screen.queryByText(/QNX decides the lights/)).toBeNull();
    expect(button("Send simulated ambulance").disabled).toBe(true);
    expect(button("Record 3D city").disabled).toBe(true);
    expect(cityApi.devices).toHaveBeenCalledTimes(calls);
  });

  it("allows observation without operator controls", async () => {
    render(<JunctionDemo {...setup({ role: "planner", road: "closed" })} />);
    expect(await screen.findByText("Reporting")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ambulance|timing advice|Reopen/i })).toBeNull();
    expect(screen.queryByText(/QNX decides the lights/)).toBeNull();
    expect(screen.queryByLabelText("Operator access token")).toBeNull();
  });

  it.each([{ platform: "host" as const }, { speed: 2 }])("blocks dispatch and advice outside live QNX at 1×", async (options) => {
    render(<JunctionDemo {...setup(options)} />);
    expect(await screen.findByText(/Waiting for a live QNX/)).toBeTruthy();
    expect(screen.queryByText(/QNX decides the lights/)).toBeNull();
    expect(button("Send simulated ambulance").disabled).toBe(true);
    expect(button("Pause timing advice here").disabled).toBe(true);
  });

  it("sends one west approach request and waits for an ambulance before enabling follow and incident review", async () => {
    const { rerender } = render(<JunctionDemo {...setup()} />);
    await screen.findByText("Reporting");
    fireEvent.click(button("Send simulated ambulance"));
    expect(await screen.findByText(/Waiting for the city to confirm/)).toBeTruthy();
    expect(button("Send simulated ambulance").disabled).toBe(true);
    expect(incidentApi.dispatch).toHaveBeenCalledExactlyOnceWith(RN29, "W");
    const next = setup({ ambulance: trip });
    rerender(<JunctionDemo {...next} />);
    expect(screen.queryByText(/Waiting for the city to confirm/)).toBeNull();
    expect(button("Pause timing advice here").disabled).toBe(true);
    fireEvent.click(button("Follow in 3D"));
    fireEvent.click(button("Incident details"));
    expect(next.follow).toHaveBeenCalledWith(trip);
    expect(next.m.selectTrip).toHaveBeenCalledWith(trip);
    expect(next.tools.incidents).toHaveBeenCalledOnce();
  });

  it("requires a token and explicit closure, then waits for the actual state before reopening", async () => {
    const { rerender } = render(<JunctionDemo {...setup({ ambulance: trip, road: "reported" })} />);
    await screen.findByText("Reporting");
    fireEvent.click(screen.getByText(/Model barrier · Rue Anoual/));
    expect(button("Confirm simulated closure").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Operator access token"), { target: { value: "fixture-only" } });
    expect(incidentApi.closure).not.toHaveBeenCalled();
    fireEvent.click(button("Confirm simulated closure"));
    expect(await screen.findByText(/Waiting for the city to confirm/)).toBeTruthy();
    expect(incidentApi.closure).toHaveBeenCalledWith(run, edge, "closed", "fixture-only");
    rerender(<JunctionDemo {...setup({ ambulance: trip, road: "closed" })} />);
    fireEvent.click(button("Reopen Rue Anoual"));
    expect(await screen.findByText(/Waiting for the city to confirm/)).toBeTruthy();
    expect(incidentApi.closure).toHaveBeenLastCalledWith(run, edge, "open", "fixture-only");
    rerender(<JunctionDemo {...setup({ ambulance: trip })} />);
    expect(screen.getByText(/Waiting for the city to confirm/)).toBeTruthy();
    rerender(<JunctionDemo {...setup({ ambulance: trip, road: "reported" })} />);
    expect(screen.getByText(/Waiting for the city to confirm/)).toBeTruthy();
    rerender(<JunctionDemo {...setup({ ambulance: trip, road: "open", live: false })} />);
    expect(screen.getByText(/Waiting for the city to confirm/)).toBeTruthy();
    rerender(<JunctionDemo {...setup({ ambulance: trip, road: "open" })} />);
    await screen.findByText("Reporting");
    expect(screen.queryByText(/Waiting for the city to confirm/)).toBeNull();
  });

  it("prevents a closure at the vehicle's current edge", async () => {
    render(<JunctionDemo {...setup({ ambulance: { ...trip, remaining: [edge, "next"] } })} />);
    await screen.findByText("Reporting");
    expect(screen.queryByText("Confirm simulated closure")).toBeNull();
  });

  it("waits for advice confirmation and surfaces a refused resume", async () => {
    const { rerender } = render(<JunctionDemo {...setup()} />);
    await screen.findByText("Reporting");
    fireEvent.click(button("Pause timing advice here"));
    expect(await screen.findByText(/Waiting for the city to confirm/)).toBeTruthy();
    expect(cityApi.advice).toHaveBeenCalledExactlyOnceWith(false, RN29);
    rerender(<JunctionDemo {...setup({ advice: "paused" })} />);
    vi.mocked(cityApi.advice).mockRejectedValueOnce(new Error("Controller unavailable"));
    fireEvent.click(button("Resume timing advice"));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Controller unavailable");
    expect(cityApi.advice).toHaveBeenLastCalledWith(true, RN29);
  });

  it("requires explicit capture, save and two-step discard actions", () => {
    const { rerender } = render(<DemoClip enabled={false} />);
    expect(button("Record 3D city").disabled).toBe(true);
    rerender(<DemoClip enabled />);
    fireEvent.click(button("Record 3D city"));
    expect(clips.startDemo).toHaveBeenCalledOnce();
    vi.mocked(clips.useDemoRecording).mockReturnValue({ state: "recording", seconds: 8 });
    rerender(<DemoClip enabled />);
    fireEvent.click(button(/Stop clip/));
    expect(clips.stopDemo).toHaveBeenCalledOnce();
    vi.mocked(clips.useDemoRecording).mockReturnValue({ state: "ready", seconds: 8, format: "webm" });
    rerender(<DemoClip enabled />);
    fireEvent.click(button(/Save WEBM/));
    expect(clips.downloadDemo).toHaveBeenCalledOnce();
    fireEvent.click(button("Discard clip"));
    expect(clips.discardDemo).not.toHaveBeenCalled();
    fireEvent.click(button("Confirm discard"));
    expect(clips.discardDemo).toHaveBeenCalledOnce();
  });
});
