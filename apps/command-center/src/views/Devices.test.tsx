import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SignalDevice } from "../lib/city";
import { SignalCard } from "./Devices";

afterEach(cleanup);

const signal: SignalDevice = {
  id: "signal:rn29-anoual",
  junction_id: "junction:rn29-anoual",
  name: "RN29",
  mode: "external",
  hardware: "esp32",
  transport: "usb-serial",
  connected: true,
  age_s: 0.3,
  shown: "GR",
  link: "ok",
  errors: 0,
  commanded: "",
  reason: "",
  conflict: false,
  link_cut: false,
  controller_platform: "qnx",
};

const barrier = {
  run_id: "run:morning",
  edge: "104390873",
  state: "closed",
  command: "down",
  reported: "down",
  ack_seq: 16,
} as const;

describe("Tabletop telemetry", () => {
  it("separates the city controller, requested setting and firmware acknowledgement", () => {
    render(<SignalCard d={{ ...signal, barrier }} onChange={vi.fn()} />);
    expect(screen.getByText("QNX controller")).toBeTruthy();
    expect(screen.getByText("Requested")).toBeTruthy();
    expect(screen.getByText("Board reports")).toBeTruthy();
    expect(screen.getAllByText("down")).toHaveLength(2);
    expect(screen.getByText("Road segment 104390873")).toBeTruthy();
    expect(screen.getByText("Firmware acknowledged this command")).toBeTruthy();
    expect(screen.getByText("The servo has no position sensor.")).toBeTruthy();
  });

  it("does not infer an acknowledgement from older firmware", () => {
    render(<SignalCard d={{ ...signal, controller_platform: "host", barrier: { ...barrier, ack_seq: null } }} onChange={vi.fn()} />);
    expect(screen.getByText("Host controller")).toBeTruthy();
    expect(screen.getByText("Command acknowledgement unavailable")).toBeTruthy();
    expect(screen.queryByText(/QNX/)).toBeNull();
  });

  it("hides stale or absent model data", () => {
    const { rerender } = render(<SignalCard d={{ ...signal, connected: false, barrier }} onChange={vi.fn()} />);
    expect(screen.queryByText("Model barrier")).toBeNull();
    rerender(<SignalCard d={signal} onChange={vi.fn()} />);
    expect(screen.queryByText("Model barrier")).toBeNull();
  });
});
