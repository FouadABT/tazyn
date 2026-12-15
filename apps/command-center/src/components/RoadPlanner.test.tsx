import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CityNetwork } from "../lib/city";
import * as studies from "../lib/roadStudy";
import { RoadPlanner } from "./RoadPlanner";

const first: studies.Idea = {
  id: "a",
  junctionId: "j1",
  approach: "N",
  from: "North",
  to: "South",
  name: "First junction",
  existing: [0, 0, 50, 40, 100, 0],
  link: [0, 0, 100, 0],
  distance: 150,
  trips: 10,
  junction: [50, 40],
  peakGrade: 4,
  buildings: 0,
  elevationChange: 1,
  spans: 0,
  direct: 100,
};
const next: studies.Idea = { ...first, id: "b", junctionId: "j2", name: "Second junction", buildings: 2, trips: 45 };
const net = {
  smart_junctions: [
    { id: "j1", name: first.name },
    { id: "j2", name: next.name },
  ],
} as unknown as CityNetwork;
const view = () => ({ net, initial: "", preview: vi.fn(), locate: vi.fn(), compare: vi.fn(), review: vi.fn() });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps the local overlay in sync with place, scenario, camera and cleanup", async () => {
  vi.spyOn(studies, "loadRoads").mockResolvedValue({ tripCount: 100, ideas: [first, next] });
  const controls = view();
  const r = render(<RoadPlanner {...controls} />);
  await screen.findByText("Worth studying");
  await waitFor(() => expect(controls.preview).toHaveBeenLastCalledWith(first));
  expect(screen.getByText("0.25 km less")).toBeTruthy();
  fireEvent.change(screen.getByRole("slider"), { target: { value: "100" } });
  expect(screen.getByText("0.50 km less")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "j2" } });
  expect(screen.getByText("Rethink alignment")).toBeTruthy();
  await waitFor(() => expect(controls.preview).toHaveBeenLastCalledWith(next));
  fireEvent.click(screen.getByText("See in 3D"));
  expect(controls.locate).toHaveBeenCalledWith(next);
  expect(screen.getByText(/Live queues unavailable/)).toBeTruthy();
  expect(controls.compare).not.toHaveBeenCalled();
  r.unmount();
  expect(controls.preview).toHaveBeenLastCalledWith(undefined);
});

it("does not invent ideas when geography cannot load and supports an explicit retry", async () => {
  vi.spyOn(studies, "loadRoads")
    .mockRejectedValueOnce(new Error("Missing"))
    .mockResolvedValue({ tripCount: 200, ideas: [first] });
  const controls = view();
  render(<RoadPlanner {...controls} />);
  await screen.findByRole("alert");
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByText("Retry study"));
  await screen.findByText("Worth studying");
  await waitFor(() => expect(controls.preview).toHaveBeenLastCalledWith(first));
});
