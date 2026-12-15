import { describe, expect, it, vi } from "vitest";
import { type Proj, type Vehicle, drawVehicle, interpolate, lerpAngle, paint, speedColour, sx, sy, toWorld } from "./cars";

function render(scale: number, kind = "c", braking = false, tint?: string) {
  const fills: string[] = [];
  const g = {
    fillStyle: "",
    fill() { fills.push(this.fillStyle); },
    fillRect() { fills.push(this.fillStyle); },
    transform: vi.fn(), translate: vi.fn(), roundRect: vi.fn(), moveTo: vi.fn(), restore: vi.fn(),
    save: vi.fn(), beginPath: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), closePath: vi.fn(),
  };
  const p = { scale, ox: 100, oy: 200, k: 0.8, lift: 0.6 * scale };
  drawVehicle(g as unknown as CanvasRenderingContext2D, p, 10, 5, 90, kind, "car1", braking, tint);
  return { g, fills };
}

describe("2.5D car rendering helpers", () => {
  it("turns through the short way across north", () => {
    expect(lerpAngle(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngle(10, 350, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngle(90, 180, 0.5)).toBeCloseTo(135, 6);
  });

  it("glides between frames, but never slides a teleported or new vehicle", () => {
    const prev = new Map<string, Vehicle>([
      ["a", ["a", 0, 0, 36, 90, "c", -1]],
      ["far", ["far", 0, 0, 0, 0, "b", -1]],
    ]);
    const curr: Vehicle[] = [
      ["a", 10, 0, 36, 90, "c", -1],
      ["far", 500, 0, 0, 0, "b", -1],
      ["new", 5, 5, 20, 0, "k", 2],
    ];
    const out = interpolate(prev, curr, 0.5);
    expect(out[0]![1]).toBeCloseTo(5);
    expect(out[1]![1]).toBe(500);
    expect(out[2]).toEqual(curr[2]);
    expect(out[0]!.slice(5)).toEqual(["c", -1]); // type and parking target survive interpolation
  });

  it("curves north then east through a turn and bounds drift on longer segments", () => {
    const prev = new Map<string, Vehicle>([["a", ["a", 0, 0, 36, 0, "c", -1]]]);
    for (const d of [6, 60]) {
      const end: Vehicle = ["a", d, d, 36, 90, "c", -1];
      const [, x, y, speed, heading] = interpolate(prev, [end], 0.5)[0]!;
      expect(x).toBeLessThan(d / 2);
      expect(y).toBeGreaterThan(d / 2);
      expect(Math.hypot(x - d / 2, y - d / 2)).toBeLessThan(1.8);
      expect(speed).toBe(36);
      expect(heading).toBe(45);
      expect(interpolate(prev, [end], 1)[0]).toEqual(end);
    }
  });

  it("slows to a stop without overshooting and keeps straight constant-speed travel linear", () => {
    const prev = new Map<string, Vehicle>([["a", ["a", 0, 0, 36, 90, "c", -1]]]);
    const stop: Vehicle = ["a", 5, 0, 0, 90, "c", -1];
    const steady: Vehicle = ["a", 10, 0, 36, 90, "c", -1];
    expect(interpolate(prev, [stop], 0.5)[0]!.slice(1, 4)).toEqual([3.75, 0, 18]);
    for (const t of [0, 0.25, 0.75, 0.99, 1, 1.1]) {
      const [, x, y] = interpolate(prev, [stop], t)[0]!;
      expect(x).toBeCloseTo(5 * (1 - Math.max(0, 1 - t) ** 2));
      expect(y).toBe(0);
      expect(interpolate(prev, [steady], t)[0]![1]).toBeCloseTo(10 * Math.min(1, t));
    }
  });

  it("allows plausible high-playback distances while rejecting teleports", () => {
    const prev = new Map<string, Vehicle>([["a", ["a", 0, 0, 54, 90, "c", -1]]]);
    const car: Vehicle = ["a", 180, 0, 54, 90, "c", -1];
    expect(interpolate(prev, [car], 0.5)[0]![1]).toBe(180);
    expect(interpolate(prev, [car], 0.5, 12)[0]![1]).toBe(90);
    const jump: Vehicle = ["a", 500, 0, 54, 90, "c", -1];
    expect(interpolate(prev, [jump], 0.5, 12)[0]).toEqual(jump);
  });

  it("maps screen points back to the ground in the tilted view (hover works in 2.5D)", () => {
    const p: Proj = { scale: 2, ox: 100, oy: 400, k: Math.cos(0.9), lift: 2 * Math.sin(0.9) };
    const [x, y] = toWorld(p, sx(p, 123), sy(p, 45));
    expect(x).toBeCloseTo(123);
    expect(y).toBeCloseTo(45);
  });

  it("gives each vehicle a stable colour", () => {
    expect(paint("h07_12")).toBe(paint("h07_12"));
  });

  it("uses compact city markers, legible district cars and metre-accurate street models", () => {
    expect(render(0.25).g.roundRect).not.toHaveBeenCalled();
    for (const scale of [0.7, 1.5, 2.5]) {
      const { g } = render(scale);
      const length = g.roundRect.mock.calls[0]![2];
      expect(length).toBeGreaterThanOrEqual(12);
      expect(length).toBeLessThanOrEqual(14);
      expect(g.restore).toHaveBeenCalledOnce();
    }
    // The first street polygon (headlight beam) starts at the front bumper.
    expect(render(4).g.moveTo.mock.calls[0]![0]).toBeCloseTo(100 + 10 * 4 + (4.5 * 4) / 2);
  });

  it("keeps the projected heading, speed tint and brake light at district zoom", () => {
    const tint = speedColour(0);
    const { g, fills } = render(1, "c", true, tint);
    const [fx, fy, rx, ry, x] = g.transform.mock.calls[0]!;
    expect(fx).toBeCloseTo(1);
    expect(fy).toBeCloseTo(0);
    expect(rx).toBeCloseTo(0);
    expect(ry).toBeCloseTo(0.8);
    expect(x).toBeCloseTo(110);
    expect(fills).toContain(tint);
    expect(fills).toContain("#ff3030");
    expect(render(1, "c", false, tint).fills).not.toContain("#ff3030");
  });

  it("keeps motorcycles, taxis and buses distinct when colour indicates speed", () => {
    const tint = speedColour(32);
    const bike = render(1, "m", false, tint);
    const taxi = render(1, "t", false, tint);
    const bus = render(1, "b", false, tint);
    for (const { fills } of [bike, taxi, bus]) expect(fills).toContain(tint);
    expect(bike.g.arc).toHaveBeenCalledOnce(); // helmet
    const taxiLength = taxi.g.roundRect.mock.calls[0]![2];
    expect(bike.g.roundRect.mock.calls[0]![2]).toBeLessThan(taxiLength);
    expect(bus.g.roundRect.mock.calls[0]![2]).toBeGreaterThan(taxiLength);
  });
});
