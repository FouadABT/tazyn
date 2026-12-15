import { describe, expect, it, vi } from "vitest";
import type { Street } from "./city";
import { createCityBlocks, layoutCityBlocks } from "./cityBlocks";
import { pitch } from "./mapCamera";

const street = (...p: number[]): Street => ({ k: "residential", n: "", p, l: [1, 1], ls: 0, v: 50, vs: 0, cap: 1800 });
const crossroads = {
  streets: [street(-220, 0, 0, 0, 220, 0), street(0, -180, 0, 180)],
  junctions: [[-18, -18, 18, -18, 18, 18, -18, 18]],
};

describe("illustrative city blocks", () => {
  it("keeps the same lots and depth order across renders", () => {
    const lots = layoutCityBlocks(crossroads);
    expect(layoutCityBlocks(crossroads)).toEqual(lots);
    expect(new Set(lots.map((lot) => lot.kind))).toEqual(new Set(["house", "garden", "tree"]));
    expect(lots.every((lot, i) => !i || lot.y <= lots[i - 1]!.y)).toBe(true);
  });

  it("leaves both directions, crossing, and neighbouring lots clear", () => {
    const lots = layoutCityBlocks(crossroads);
    const radius = (lot: (typeof lots)[number]) => (lot.kind === "tree" ? lot.w : Math.hypot(lot.w, lot.d));
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i]!;
      const r = radius(lot);
      expect(Math.min(Math.abs(lot.x), Math.abs(lot.y))).toBeGreaterThanOrEqual(4.8 + r);
      expect(Math.hypot(lot.x, lot.y)).toBeGreaterThanOrEqual(Math.hypot(18, 18) + r);
      const raised = lot.y + Math.tan(pitch) * lot.height;
      expect(Math.abs(raised)).toBeGreaterThanOrEqual(4.8 + r);
      expect(Math.hypot(lot.x, raised)).toBeGreaterThanOrEqual(Math.hypot(18, 18) + r);
      for (let j = 0; j < i; j++) {
        const other = lots[j]!;
        if (Math.hypot(lot.x - other.x, lot.y - other.y) < r + radius(other)) {
          throw new Error(`Lots ${i} and ${j} overlap`);
        }
      }
    }
  });

  it("skips zero-length geometry and motorway frontage", () => {
    const motorway = { ...street(0, 0, 200, 0), k: "motorway" };
    expect(layoutCityBlocks({ streets: [street(0, 0, 0, 0), motorway], junctions: [[]] })).toEqual([]);
  });

  it("avoids city-wide detail, culls distant lots and paints the cache margin", () => {
    const fillRect = vi.fn();
    const g = { save: vi.fn(), restore: vi.fn(), fillRect } as unknown as CanvasRenderingContext2D;
    const draw = createCityBlocks(crossroads);
    const camera = { ox: -180, oy: 80, scale: 0.5, k: 1, lift: 0 };
    draw(g, { ...camera, scale: 0.1 }, 160, 160, 200);
    draw(g, camera, 160, 160, 0);
    expect(fillRect).not.toHaveBeenCalled();
    draw(g, camera, 160, 160, 150);
    expect(fillRect).toHaveBeenCalled();
  });

  it("extrudes façades only with tilt and restores canvas transforms", () => {
    const save = vi.fn();
    const restore = vi.fn();
    const lineTo = vi.fn();
    const ellipse = vi.fn();
    const g = {
      save, restore, lineTo, ellipse, closePath: vi.fn(), fill: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
      transform: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), roundRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const draw = createCityBlocks(crossroads);
    const camera = { ox: 600, oy: 450, scale: 5, k: 1, lift: 0 };
    draw(g, camera, 1200, 900, 0);
    expect(ellipse).toHaveBeenCalled();
    expect(lineTo).not.toHaveBeenCalled();
    draw(g, { ...camera, k: Math.cos(pitch), lift: camera.scale * Math.sin(pitch) }, 1200, 900, 0);
    expect(lineTo).toHaveBeenCalled();
    expect(restore).toHaveBeenCalledTimes(save.mock.calls.length);
  });
});
