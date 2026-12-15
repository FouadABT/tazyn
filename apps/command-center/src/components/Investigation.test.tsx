import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { intelligence } from "../lib/intelligence";
import type { Mobility } from "../lib/mobility";
import { Assistant, type AssistantOpen, type Investigation } from "./Investigation";

const junction = "junction:central";
const open = { question: "What changed?", junction };
const run = "run:1";

function model() {
  const event = { id: "event:1", kind: "signal", junction, run_id: run };
  return {
    replay: false,
    run,
    link: "open",
    snap: { status: "running", run_id: run, revision: 12 },
    junctions: [
      { id: junction, name: "Central Avenue" },
      { id: "junction:other", name: "Other Street" },
    ],
    eventId: "event:trip",
    trip: { id: "ambulance:2" },
    frame: {
      t_s: 90,
      clock: "00:01:30",
      signals: [
        { id: "junction:other", queue: 70 },
        { id: junction, queue: 7, approaches: { N: { queue: 7 }, S: { queue: null } } },
      ],
      queue_samples: [{ t_s: 60, queues: { [junction]: 2 } }],
      events: [
        event,
        { ...event, id: "event:2" },
        { ...event, id: "event:trip", kind: "ambulance" },
        { ...event, id: "event:other", junction: "junction:other" },
        { ...event, id: "event:stale", run_id: "run:old" },
      ],
    },
  } as unknown as Mobility;
}

function view(m: Mobility, request: AssistantOpen = open, cloud = false, roads?: (id: string) => void) {
  const ai = {
    refresh: vi.fn(),
    status: { local_ready: false, cloud_configured: cloud },
    comparisonId: "comparison",
  } as unknown as Investigation;
  return <Assistant m={m} ai={ai} open={request} close={vi.fn()} role="operator" results={vi.fn()} roads={roads} />;
}

const send = () => screen.getByRole("button", { name: "Send question" }) as HTMLButtonElement;
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(intelligence, "ask").mockResolvedValue({ id: "job1" });
  vi.spyOn(intelligence, "job").mockResolvedValue({
    id: "job1",
    status: "done",
    answer: "Model response",
    model: "test",
    provider: "cloud",
    steps: [],
    evidence: [],
    specialists: [],
    error: null,
    comparison_id: null,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

it("provides a measured local analysis without a model and retires stale readings", () => {
  vi.useFakeTimers();
  render(view(model()));
  expect(screen.getByText("Local analysis · Rule-based")).toBeTruthy();
  expect(screen.getByText("7 vehicles waiting")).toBeTruthy();
  expect(screen.getByText(/\+5 over 30 s/)).toBeTruthy();
  expect(screen.getByText(/The queue grew/)).toBeTruthy();
  expect(send().disabled).toBe(true);
  expect(intelligence.ask).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.queryByText("7 vehicles waiting")).toBeNull();
  expect(screen.getByText(/Waiting for a fresh reading/)).toBeTruthy();
});

it("sends only on an explicit request and pins the matching junction event in follow-ups", async () => {
  const m = model();
  const { rerender } = render(view(m, open, true));
  const input = screen.getByLabelText("Question for TAZYN");
  fireEvent.change(input, { target: { value: "Check this queue" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(intelligence.ask).not.toHaveBeenCalled();
  fireEvent.click(send());
  await screen.findByText("Model response");
  expect(intelligence.ask).toHaveBeenCalledWith(
    expect.objectContaining({
      question: expect.stringMatching(/^Check this queue\n.*Central Avenue.*junction:central/),
      event_id: "event:2",
      role: "operator",
      mode: "auto",
    }),
  );
  m.frame!.events = [];
  rerender(view(m, open, true));
  fireEvent.change(input, { target: { value: "What next?" } });
  fireEvent.click(send());
  expect(intelligence.ask).toHaveBeenLastCalledWith(
    expect.objectContaining({ previous_id: "job1", event_id: "event:2" }),
  );
  await screen.findAllByText("Model response");
  rerender(view(m, { ...open, junction: "junction:other" }, true));
  expect(screen.queryByText("Model response")).toBeNull();
  expect(screen.getByText("70 vehicles waiting")).toBeTruthy();
  expect(screen.getByText(/One reading/)).toBeTruthy();
});

it("keeps local-only requests offline when only the cloud is available and hides disconnected data", () => {
  const m = model();
  const { rerender } = render(view(m, open, true));
  fireEvent.click(screen.getByLabelText("Local only"));
  expect(send().disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Local only"));
  rerender(view({ ...m, link: "closed" }, open, true));
  expect(send().disabled).toBe(true);
  expect(screen.queryByLabelText("Local junction analysis")).toBeNull();
  expect(intelligence.ask).not.toHaveBeenCalled();
});

it("opens a local road request at the selected junction without sending it to a model", () => {
  const roads = vi.fn();
  render(view(model(), open, false, roads));
  fireEvent.change(screen.getByLabelText("Question for TAZYN"), { target: { value: "Can you suggest new roads?" } });
  expect(roads).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open local road study" }));
  expect(roads).toHaveBeenCalledExactlyOnceWith(junction);
  expect(intelligence.ask).not.toHaveBeenCalled();
});

it("answers a traffic question locally and carries the same junction into the road study", () => {
  const roads = vi.fn();
  render(view(model(), open, false, roads));
  fireEvent.change(screen.getByLabelText("Question for TAZYN"), { target: { value: "Can you improve traffic here?" } });
  fireEvent.click(screen.getByRole("button", { name: "Get local traffic advice" }));
  expect(screen.getByLabelText("Traffic recommendation").textContent).toContain(
    "7 waiting, including 7 from the north",
  );
  fireEvent.click(screen.getByText("Study roads here"));
  expect(roads).toHaveBeenCalledExactlyOnceWith(junction);
  expect(intelligence.ask).not.toHaveBeenCalled();
});

it("leaves the recording question and explicit comparison untouched", async () => {
  const m = { ...model(), replay: true, eventId: "replay:e11c" };
  render(view(m, { ...open, comparison: true }, true));
  expect(screen.queryByLabelText("Local junction analysis")).toBeNull();
  fireEvent.click(send());
  await screen.findByText("Model response");
  expect(intelligence.ask).toHaveBeenCalledWith(
    expect.objectContaining({
      question: open.question,
      event_id: "replay:e11c",
      comparison_id: "comparison",
      compare: false,
    }),
  );
});
