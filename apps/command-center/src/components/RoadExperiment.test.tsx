import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as model from "../lib/roadExperiment";
import type { Idea } from "../lib/roadStudy";
import { RoadExperiment } from "./RoadExperiment";

const idea: Idea = {
  id: "r", junctionId: "j", approach: "N", trips: 1, link: [0, 0, 100, 0],
  distance: 130, direct: 100, existing: [0, 0, 50, 40, 100, 0], junction: [50, 40],
  from: "A", to: "B", name: "Test", buildings: 0, spans: 0, peakGrade: 1, elevationChange: 1,
};
const demand: model.RoadDemand = {
  version: 1, seed: 2034, departures: [0, 0, 50],
  arms: { "j/N": [[0, 30], [1, 30]] },
  merges: { b: [[0, 120], [2, 40]] },
  studies: { r: { arm: "j/N", end: "b", link: idea.link, matches: [[0, 0, 120]] } },
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("recomputes the pair as the share, speed and merge headway change", async () => {
  const load = vi.spyOn(model, "loadRoadDemand").mockResolvedValue(demand);
  const view = render(<RoadExperiment idea={idea} share={0} />);
  await screen.findByText("No net change");
  view.rerender(<RoadExperiment idea={idea} share={100} />);
  fireEvent.click(screen.getByText("20 km/h"));
  expect(screen.getByText("4 s more travel time")).toBeTruthy();
  fireEvent.click(screen.getByText("40 km/h"));
  expect(screen.getByText("3 s less travel time")).toBeTruthy();
  fireEvent.click(screen.getByText("4 s"));
  expect(screen.getByText("2 s less travel time")).toBeTruthy();
  expect(screen.getByText(/Other traffic waited 2 s longer/)).toBeTruthy();
  expect(load).toHaveBeenCalledOnce();
});

it("does not invent traffic for absent, unavailable or mismatched demand", async () => {
  const load = vi.spyOn(model, "loadRoadDemand").mockRejectedValueOnce(new Error()).mockResolvedValue(demand);
  const view = render(<RoadExperiment idea={{ ...idea, trips: 0 }} share={50} />);
  expect(load).not.toHaveBeenCalled();
  view.rerender(<RoadExperiment idea={idea} share={50} />);
  fireEvent.click(await screen.findByText("Retry traffic test"));
  await screen.findByText("Morning traffic test");
  view.rerender(<RoadExperiment idea={{ ...idea, id: "unknown" }} share={50} />);
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText(/No time estimate/)).toBeTruthy();
});
