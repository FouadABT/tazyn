import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults } from "./MapTools";
import type { CityNetwork } from "../lib/city";
import { createWorld } from "../lib/geo/world";
import GeoMap from "./GeoMap";

vi.mock("../lib/geo/world", () => ({ createWorld: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("offers a working 2.5D fallback when local 3D data is absent", async () => {
  const fallback = vi.fn();
  const fetch = vi.fn(async () => new Response("", { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const net = { city: "city:taza", bounds: [0, 0, 13293.6, 12125.5] } as CityNetwork;
  render(
    <GeoMap
      {...defaults}
      reduced={false}
      net={net}
      signs={[]}
      snap={null}
      inset={0}
      fallback={fallback}
      exploreHill={vi.fn()}
    />,
  );
  expect((await screen.findByRole("alert")).textContent).toContain("Missing local map file");
  fireEvent.click(screen.getByRole("button", { name: "Open 2.5D map" }));
  expect(fallback).toHaveBeenCalledOnce();
  expect(createWorld).not.toHaveBeenCalled();
});
