import { describe, expect, it } from "vitest";
import { sx, sy, toWorld, type Vehicle } from "./cars";
import type { CityNetwork, Street } from "./city";
import { anchor, closestVehicle, fitBounds, matchingPlaces, project, searchPlaces, zoomCamera } from "./mapCamera";

const box = { w: 1200, h: 800, inset: 320 };
const cam = { x: 75, y: -100, scale: 2 };
const road: Street = {
  n: "Boulevard des Écoles شارع المدارس", k: "primary", p: [10, 20, 90, 60],
  l: [1, 1], ls: 0, v: 40, vs: 0, cap: 800,
};
const net: CityNetwork = {
  city: "test", name: "Test", attribution: "", lane_capacity_vph: 400,
  bounds: [-50, -500, 150, 700],
  population: { total: 0, source: "", method: "", cell_m: 10, cells: [] },
  streets: [{ ...road, p: [1, 2, 5, 6] }, road, { ...road, n: "" }],
  junctions: [],
  smart_junctions: [{ id: "junction:center", name: "Centre", sumo_id: "1", snap_m: 0, incoming: 2, x: 15, y: 5 }],
  pois: [{ name: "Marché", kind: "market_place", x: 5, y: 10 }],
  parking: [],
};

describe.each([false, true])("map camera with tilt %s", (tilt) => {
  it("centres the camera in the visible area beside the panel", () => {
    const p = project(cam, box, tilt);
    const [x, y] = anchor(box);
    expect(x).toBe((box.w + box.inset) / 2);
    expect(sx(p, cam.x)).toBeCloseTo(x);
    expect(sy(p, cam.y)).toBeCloseTo(y);
  });

  it.each([[1.5, 3], [0.01, 0.25], [100, 15]])("keeps the pointer anchored at zoom factor %s", (factor, scale) => {
    const [x, y] = toWorld(project(cam, box, tilt), 930, 212);
    const next = zoomCamera(cam, box, tilt, factor, 930, 212, 0.25);
    const p = project(next, box, tilt);
    expect(next.scale).toBeCloseTo(scale);
    expect(sx(p, x)).toBeCloseTo(930);
    expect(sy(p, y)).toBeCloseTo(212);
  });

  it("fits both wide and tall networks within the unobscured map", () => {
    const bounds: CityNetwork["bounds"][] = [net.bounds, [-550, 40, 1450, 160]];
    for (const [x0, y0, x1, y1] of bounds) {
      const fit = fitBounds({ ...net, bounds: [x0, y0, x1, y1] }, box, tilt);
      const p = project(fit, box, tilt);
      expect(fit.x).toBeCloseTo((x0 + x1) / 2);
      expect(fit.y).toBeCloseTo((y0 + y1) / 2);
      expect(sx(p, x0)).toBeGreaterThan(box.inset);
      expect(sx(p, x1)).toBeLessThan(box.w);
      expect(sy(p, y1)).toBeGreaterThan(0);
      expect(sy(p, y0)).toBeLessThan(box.h);
      expect(Math.max((sx(p, x1) - sx(p, x0)) / (box.w - box.inset), (sy(p, y0) - sy(p, y1)) / box.h)).toBeGreaterThan(0.7);
    }
  });
});

describe("map interactions", () => {
  it("picks the nearest raised vehicle even when another ground point is closer", () => {
    const p = project({ ...cam, scale: 12 }, box, true);
    const car: Vehicle = ["car", cam.x, cam.y, 20, 90, "c", -1];
    const bus: Vehicle = ["bus", cam.x, cam.y + 1, 10, 0, "b", -1];
    const x = sx(p, cam.x);
    const y = sy(p, cam.y) - p.lift * 0.85;
    expect(closestVehicle([bus, car], p, x, y)).toBe(car);
    expect(closestVehicle([bus, car], p, x + 80, y)).toBeUndefined();
    expect(closestVehicle([], p, x, y)).toBeUndefined();
  });

  it("indexes the longest named street segment once and defaults to intersections", () => {
    const places = searchPlaces(net);
    expect(places.filter((p) => p.type === "Street")).toEqual([{ type: "Street", name: road.n, x: 50, y: 40 }]);
    expect(matchingPlaces(places, "   ").map((p) => p.id)).toEqual(["junction:center"]);
  });

  it("matches accents, abbreviations and the original Arabic name", () => {
    const places = searchPlaces(net);
    for (const query of ["  ECOLES  ", "Bd. des écoles", "المدارس"]) {
      expect(matchingPlaces(places, query).map((p) => p.name)).toEqual([road.n]);
    }
    expect(matchingPlaces(places, "marche")).toMatchObject([{ name: "Marché", type: "market place" }]);
    expect(matchingPlaces(places, "unknown")).toEqual([]);
  });
});
