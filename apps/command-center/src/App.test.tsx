import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProvenanceBanner } from "./components/ProvenanceBanner";
import { humanState, seconds, simClock } from "./lib/format";

describe("format helpers", () => {
  it("formats milliseconds and simulation clock", () => {
    expect(seconds(3500)).toBe("3.5 s");
    expect(seconds("-1")).toBe("—");
    expect(simClock(125_000)).toBe("T+02:05");
    expect(humanState("ALL_RED_AFTER_NS")).toBe("all red after NS");
  });
});

describe("ProvenanceBanner", () => {
  it("never presents a host controller as QNX or as field equipment", () => {
    render(
      <ProvenanceBanner
        source={{ data: "simulation", controller: "host-controller", controller_impl: "tazyn-controller-host", clock: "simulation", field_equipment: "none" }}
      />,
    );
    expect(screen.getByText("SIMULATION")).toBeTruthy();
    expect(screen.getByText(/NOT QNX/)).toBeTruthy();
    expect(screen.getByText(/not connected to any traffic signal/)).toBeTruthy();
  });

  it("shows a neutral label when no controller is connected", () => {
    render(<ProvenanceBanner source={undefined} />);
    expect(screen.getByText(/No controller connected/)).toBeTruthy();
  });
});
