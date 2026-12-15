import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cityApi, type CitySnapshot } from "../lib/city";
import type { Mobility } from "../lib/mobility";
import { defaults, MapTools, SimulationBar } from "./MapTools";
import { useVehicleMotion } from "../lib/vehicleMotion";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.spyOn(cityApi, "start").mockResolvedValue({});
  vi.spyOn(cityApi, "stop").mockResolvedValue({});
  vi.spyOn(cityApi, "speed").mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  localStorage.removeItem("tazyn.vehicleMotion");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
function select(name: string, value: string) {
  fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
}

function expectNoCommands() {
  expect(cityApi.start).not.toHaveBeenCalled();
  expect(cityApi.stop).not.toHaveBeenCalled();
  expect(cityApi.speed).not.toHaveBeenCalled();
}

function MapHarness() {
  const [display, setDisplay] = useState(defaults);
  const motion = useVehicleMotion();
  return (
    <>
      <output>{motion.reduced ? "Snapshot playback" : "Continuous playback"}</output>
      <MapTools
        display={display}
        motion={motion}
        update={(patch) => setDisplay((d) => ({ ...d, ...patch }))}
        signError="Sign data unavailable"
      />
    </>
  );
}

describe("Map controls", () => {
  it.each(["2.5D", "Flat"])("offers estimated slopes only in 3D and clears them on switching to %s", (view) => {
    render(<MapHarness />);
    fireEvent.click(button("Map layers"));
    expect(screen.getByRole("option", { name: "Road slope" })).toBeTruthy();
    select("Road colors", "slope");
    const legend = screen.getByRole("region", { name: "Estimated road slope" });
    for (const text of ["0–3%", "3–6%", "6–10%", "≥10%"]) expect(within(legend).getByText(text)).toBeTruthy();
    select("Vehicles", "speed");
    expect(screen.getByText("Vehicles · km/h")).toBeTruthy();
    fireEvent.click(button(view));
    expect(screen.queryByRole("option", { name: "Road slope" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Estimated road slope" })).toBeNull();
    const mode = screen.getByRole<HTMLSelectElement>("combobox", { name: "Road colors" });
    expect(mode.value).toBe("class");
    fireEvent.click(button("3D"));
    expect(mode.value).toBe("class");
    select("Road colors", "speed");
    fireEvent.click(button(view));
    expect(mode.value).toBe("speed");
    expect(screen.getByText("Vehicles · km/h")).toBeTruthy();
    expectNoCommands();
  });

  it("can enable continuous playback on a reduced-motion device and remember it independently of simulation speed", () => {
    const first = render(<MapHarness />);
    expect(screen.getByText("Snapshot playback")).toBeTruthy();
    fireEvent.click(button("Map layers"));
    select("Vehicle motion", "smooth");
    expect(screen.getByText("Continuous playback")).toBeTruthy();
    fireEvent.click(button("Reset layers"));
    first.unmount();
    render(<MapHarness />);
    expect(screen.getByText("Continuous playback")).toBeTruthy();
    fireEvent.click(button("Map layers"));
    const counter = screen.getByRole<HTMLInputElement>("switch", { name: "Show frame rate" });
    expect(counter.checked).toBe(false);
    fireEvent.click(counter);
    expect(counter.checked).toBe(true);
    select("Vehicle motion", "system");
    expect(screen.getByText("Snapshot playback")).toBeTruthy();
    expectNoCommands();
  });

  it("allows stepped playback on a device with no reduced motion preference", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    render(<MapHarness />);
    expect(screen.getByText("Continuous playback")).toBeTruthy();
    fireEvent.click(button("Map layers"));
    select("Vehicle motion", "stepped");
    expect(screen.getByText("Snapshot playback")).toBeTruthy();
    expectNoCommands();
  });
  it("resets only layer choices and keeps the chosen perspective and screen size", () => {
    render(<MapHarness />);
    expect(button("3D").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("2.5D"));
    expect(button("3D").getAttribute("aria-pressed")).toBe("false");
    expect(button("2.5D").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("Flat"));
    fireEvent.click(button("Full screen"));
    fireEvent.click(button("Map layers"));
    select("Road colors", "lanes");
    select("Vehicles", "speed");
    expect(screen.getByText("Lanes")).toBeTruthy();
    expect(screen.getByText("Vehicles · km/h")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: /Road signs/ }));
    expect(screen.getByRole("alert").textContent).toContain("Sign data unavailable");
    fireEvent.click(button("Reset layers"));
    expect(screen.queryByText("Lanes")).toBeNull();
    expect(screen.queryByText("Vehicles · km/h")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button("Flat").getAttribute("aria-pressed")).toBe("true");
    expect(button("Exit full screen")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(button("Map layers").getAttribute("aria-expanded")).toBe("false");
    expectNoCommands();
  });
});

function model(status: CitySnapshot["status"], realtime = false): Mobility {
  const snap: CitySnapshot = {
    status,
    run: { start_hour: 8, hours: 3, signals: "tazyn", realtime },
    error: null,
    speed: 1,
    frame: null,
  };
  return { snap, link: "open", network: {}, source: "Test controller" } as Mobility;
}

describe("Simulation bar", () => {
  it("waits for Start and keeps late starts within the same day", async () => {
    render(<SimulationBar m={model("idle")} />);
    fireEvent.click(button("10×"));
    fireEvent.click(button("Simulation settings"));
    select("Timing", "fixed-time");
    select("Start time", "23");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Duration" }).value).toBe("1");
    expect(screen.queryByRole("option", { name: "3 h" })).toBeNull();
    fireEvent.click(button("Done"));
    expectNoCommands();
    fireEvent.click(button("Start simulation"));
    await waitFor(() => expect(button("Start simulation").disabled).toBe(false));
    expect(cityApi.start).toHaveBeenCalledExactlyOnceWith(23, 1, 10, "tazyn", "fixed-time");
    expect(cityApi.speed).not.toHaveBeenCalled();
  });

  it("changes speed on an existing run and shows a failed request", async () => {
    vi.mocked(cityApi.speed).mockRejectedValueOnce(new Error("Speed change unavailable"));
    render(<SimulationBar m={model("running")} />);
    expectNoCommands();
    fireEvent.click(button("5×"));
    expect((await screen.findByRole("alert")).textContent).toContain("Speed change unavailable");
    expect(cityApi.speed).toHaveBeenCalledExactlyOnceWith(5);
    fireEvent.click(button("Dismiss error"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button("5×").disabled).toBe(false);
  });

  it("locks speed for real-time control and prevents changes while disconnected", () => {
    const { rerender } = render(<SimulationBar m={model("running", true)} />);
    const speeds = screen.getByRole("group", { name: "Simulation speed" });
    for (const b of within(speeds).getAllByRole<HTMLButtonElement>("button")) {
      expect(b.disabled).toBe(true);
      fireEvent.click(b);
    }
    expect(button("1×").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("Simulation settings"));
    expect(screen.getByText(/Real-time control requires 1×/)).toBeTruthy();
    rerender(<SimulationBar m={{ ...model("running"), link: "closed" }} />);
    expect(button("Stop simulation").disabled).toBe(true);
    expect(button("10×").disabled).toBe(true);
    expectNoCommands();
  });

  it("cancels a stop without sending a command, then stops once on confirmation", async () => {
    const { container } = render(<SimulationBar m={model("running")} />);
    // jsdom lacks native modal methods. Approximate open/close on this dialog only.
    const dialog = container.querySelector("dialog")!;
    dialog.showModal = () => {
      dialog.open = true;
    };
    dialog.close = () => {
      dialog.open = false;
    };
    fireEvent.click(button("Stop simulation"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep running" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expectNoCommands();
    fireEvent.click(button("Stop simulation"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop simulation" }));
    await waitFor(() => expect(button("Stop simulation").disabled).toBe(false));
    expect(cityApi.stop).toHaveBeenCalledTimes(1);
  });
});
