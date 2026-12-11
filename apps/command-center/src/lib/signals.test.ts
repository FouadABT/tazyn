import { describe, expect, it } from "vitest";
import type { CitySignal, SignalHead } from "./city";
import { groupAspect, headAspect } from "./signals";

const head = (group: "NS" | "EW", links: number[]): SignalHead => ({
  edge: `e${links[0]}`,
  group,
  approach: group === "NS" ? "N" : "E",
  links,
  x: 0,
  y: 0,
  dir: [1, 0],
  stop: [0, 0, 0, 3],
});

const sig = (over: Partial<CitySignal>): CitySignal => ({
  id: "junction:x",
  state: "GGrr",
  queue: 0,
  controlled_by: "sumo",
  controller: null,
  approaches: null,
  ...over,
});

describe("headAspect", () => {
  it("reads green, yield-green, yellow and red from the displayed link states", () => {
    expect(headAspect("GGrr", [0, 1])).toBe("G");
    expect(headAspect("gGrr", [0])).toBe("G");
    expect(headAspect("yyrr", [0, 1])).toBe("Y");
    expect(headAspect("GGrr", [2, 3])).toBe("R");
  });
  it("is unknown for a missing state, a missing link or an unexpected character", () => {
    expect(headAspect("", [0])).toBe("?");
    expect(headAspect(undefined, [0])).toBe("?");
    expect(headAspect("Gr", [5])).toBe("?");
    expect(headAspect("ox", [0, 1])).toBe("?");
  });
});

describe("groupAspect", () => {
  const heads = [head("NS", [0, 1]), head("EW", [2, 3])];
  it("uses the TAZYN controller's aspect when it decides", () => {
    const s = sig({
      controlled_by: "tazyn",
      controller: { ns: "Y", ew: "R", lost: null } as CitySignal["controller"],
    });
    expect(groupAspect(s, heads, "NS")).toBe("Y");
    expect(groupAspect(s, heads, "EW")).toBe("R");
  });
  it("shows red for a lost controller", () => {
    const s = sig({ controlled_by: "tazyn", controller: { ns: "G", ew: "R", lost: "gone" } as CitySignal["controller"] });
    expect(groupAspect(s, heads, "NS")).toBe("R");
  });
  it("derives the group from its heads when SUMO programs decide", () => {
    expect(groupAspect(sig({ state: "GGrr" }), heads, "NS")).toBe("G");
    expect(groupAspect(sig({ state: "GGrr" }), heads, "EW")).toBe("R");
    expect(groupAspect(undefined, heads, "NS")).toBe("?");
  });
});
