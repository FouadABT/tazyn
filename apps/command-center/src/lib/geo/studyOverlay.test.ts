// @vitest-environment node
import { OrthographicCamera } from "three";
import { expect, it, vi } from "vitest";
import type { CityNetwork } from "../city";
import type { RoadPreview } from "../roadStudy";
import { drawLabels } from "./labels";
import { drawStudyOverlay } from "./studyOverlay";

const study: RoadPreview = {
  junction: [500, 250],
  link: [300, 350, 700, 350],
  existing: [300, 350, 500, 250, 700, 350],
};

function canvas() {
  const strokes: { color: string; dash: number[] }[] = [];
  const ctx = {
    strokeStyle: "",
    dash: [] as number[],
    setLineDash(dash: number[]) {
      this.dash = dash;
    },
    stroke() {
      strokes.push({ color: this.strokeStyle, dash: this.dash });
    },
    measureText: () => ({ width: 60 }),
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    roundRect: vi.fn(),
  };
  return { g: ctx as unknown as CanvasRenderingContext2D, ctx, strokes };
}

it("uses the 3D camera and samples both paths over terrain, then clears the study when removed", () => {
  const { g, ctx, strokes } = canvas();
  const camera = new OrthographicCamera(-500, 500, 350, -350, 1, 1000);
  camera.position.set(500, 500, -350);
  camera.up.set(0, 0, -1);
  camera.lookAt(500, 0, -350);
  camera.updateMatrixWorld();
  const field = { x0: 0, y0: 0, step: 30, rows: 50, cols: 50, at: vi.fn((x: number, y: number) => x / 10 + y / 20) };
  const view = { scale: 1, x: 500, y: 350, height: 50, bearing: 0, pitch: 0 };
  const layers = { signals: false, places: false, parking: false, scenery: false, signs: false, population: false };
  const net: CityNetwork = {
    city: "city:test",
    name: "Test",
    attribution: "",
    lane_capacity_vph: 400,
    bounds: [0, 0, 1000, 700],
    streets: [],
    smart_junctions: [],
    junctions: [],
    parking: [],
    pois: [],
    population: { total: 0, source: "", method: "", cell_m: 100, cells: [] },
  };
  const draw = (preview?: RoadPreview) =>
    drawLabels(g, camera, 1000, 700, net, field, view, null, layers, [], undefined, 0, preview);
  draw(study);
  expect(field.at).toHaveBeenCalledWith(396, 350);
  expect(field.at).toHaveBeenCalledWith(500, 250);
  expect(strokes).toContainEqual({ color: "#1467df", dash: [] });
  expect(strokes).toContainEqual({ color: "#7c3aed", dash: [10, 10] });
  expect(ctx.fillText.mock.calls.map((call) => call[0])).toEqual(["Study only", "A", "B"]);
  expect(ctx.restore).toHaveBeenCalledOnce();
  const total = strokes.length;
  draw();
  expect(ctx.clearRect).toHaveBeenCalledTimes(2);
  expect(strokes).toHaveLength(total);
  expect(ctx.fillText).toHaveBeenCalledTimes(3);
});

it("separates endpoint badges at regional zoom and never connects across hidden terrain", () => {
  const { ctx, g } = canvas();
  const reserved = drawStudyOverlay(
    g,
    { ...study, existing: [] },
    (x, y) => (x > 450 && x < 550 ? undefined : { x: x / 20, y }),
    1000,
    700,
    0,
  );
  expect(reserved).toHaveLength(2);
  expect(reserved[1]!.x - reserved[0]!.x).toBeGreaterThan(26);
  expect(ctx.moveTo).toHaveBeenCalledWith(552 / 20, 350);
  expect(ctx.lineTo).not.toHaveBeenCalledWith(552 / 20, 350);
  expect(ctx.fillText.mock.calls.map((call) => call[0])).toEqual(["A", "B"]);
});
