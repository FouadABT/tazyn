import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TrafficCanvas } from "./TrafficCanvas";
import { defaults } from "./MapTools";
import type { CityFrame, CityNetwork, CitySnapshot } from "../lib/city";
import { paintTraffic } from "../lib/trafficPaint";

vi.mock("../lib/trafficPaint", () => ({
  prepareTerrain: () => ({}),
  paintBase: vi.fn(),
  paintTraffic: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("renders continuous vehicle positions on a reduced-motion device when Smooth is selected", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  let tick: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    tick = fn;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(860);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(640);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    setTransform: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);

  const net = { smart_junctions: [], bounds: [0, 0, 1000, 1000] } as unknown as CityNetwork;
  const props = { ...defaults, showFps: true, net, signs: [], inset: 0 };
  const draw = (second: number, reduced: boolean) => {
    const snap: CitySnapshot = {
      status: "running",
      speed: 1,
      run: {},
      run_id: "city:map",
      error: null,
      frame: { t_s: second, vehicles: [["car", second * 10, 0, 36, 90, "c", -1]] } as CityFrame,
    };
    return <TrafficCanvas {...props} reduced={reduced} snap={snap} />;
  };
  const view = render(draw(0, true));
  const runSecond = (second: number, reduced: boolean) => {
    vi.mocked(paintTraffic).mockClear();
    view.rerender(draw(second, reduced));
    for (let i = 0; i < 60; i++) tick(second * 1000 + (i * 1000) / 60);
    return vi.mocked(paintTraffic).mock.calls.map((call) => call[7][0]![1]);
  };
  runSecond(0, true);
  expect(runSecond(1, true)).toEqual([10]);
  runSecond(2, true);
  expect(screen.getByLabelText("Traffic layer frame rate").textContent).toBe("1.0 FPS");

  runSecond(3, false);
  runSecond(4, false);
  const positions = runSecond(5, false);
  expect(positions).toHaveLength(60);
  expect(positions.every((x, i) => !i || x > positions[i - 1]!)).toBe(true);
  runSecond(6, false);
  runSecond(7, false);
  runSecond(8, false);
  expect(screen.getByLabelText("Traffic layer frame rate").textContent).toBe("60.0 FPS");
  expect(runSecond(9, true)).toEqual([90]);
});
