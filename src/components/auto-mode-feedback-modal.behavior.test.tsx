import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { AutoModeFeedbackModal } from "./auto-mode-feedback-modal";

const announce = vi.hoisted(() => vi.fn());
vi.mock("react-dom", async (original) => ({ ...await original<typeof import("react-dom")>(), createPortal: (children: ReactNode) => children }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
vi.mock("@opencoven/ui/components/ui/segmented-control", () => ({
  SegmentedRadioGroup: ({ options, value, onValueChange }: {
    options: { value: string; accessibleLabel: string }[]; value: string; onValueChange: (value: string) => void;
  }) => options.map((option) => (
    <button key={option.value} type="button" role="radio" aria-checked={option.value === value} aria-label={option.accessibleLabel} onClick={() => onValueChange(option.value)} />
  )),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const onClose = vi.fn();
let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.clearAllMocks();
  request.mockImplementation(async () => Response.json({ ok: true }));
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const show = (outcome: Parameters<typeof AutoModeFeedbackModal>[0]["outcome"] = "done") => act(() => {
  renderer = create(<AutoModeFeedbackModal open onClose={onClose} familiarId="nova" mission="Tidy the docs" outcome={outcome} />);
});
const button = (label: string) =>
  renderer.root.find((node) => node.type === "button" && (node.props["aria-label"] === label || textContent(node) === label));
const press = (label: string) => act(async () => { await button(label).props.onClick(); });
const write = (value: string) => act(() => renderer.root.findByType("textarea").props.onChange({ target: { value } }));
const sent = () => request.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
const shown = () => textContent(renderer.toJSON());

test("without a rating nothing is sent, and picking one clears the reminder", async () => {
  show();
  await press("Save feedback");
  expect(textContent(renderer.root.findByProps({ role: "alert" }))).toContain("Pick a rating");
  expect(request).not.toHaveBeenCalled();
  await press("1 star");
  expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
});

test("praise and a note after a good mission are kept as praise", async () => {
  show();
  await press("5 stars");
  await press("Clear summary");
  await press("Nailed the goal");
  await press("Clear summary");
  write("  Lovely.  ");
  await press("Save feedback");
  expect(sent()).toEqual([{ familiarId: "nova", mission: "Tidy the docs", rating: 5, liked: "Nailed the goal", disliked: "", freeform: "Lovely." }]);
  expect(onClose).toHaveBeenCalledOnce();
  expect(announce).toHaveBeenCalledOnce();
});

test("once something went wrong, the note is asked for and sent as a correction", async () => {
  show();
  await press("5 stars");
  expect(shown()).toContain("Anything to add?");
  await press("Misread the goal");
  expect(shown()).toContain("What should it do differently?");
  write("Ask first");
  await press("Save feedback");
  expect(sent()[0]).toMatchObject({ rating: 5, liked: "", disliked: "Misread the goal — Ask first", freeform: "" });
});

test("a mission that failed is not asked about as if it went well", () => {
  show("failed");
  expect(shown()).toContain("It couldn't finish.");
  expect(shown()).toContain("What should it do differently?");
});

test("when saving fails the answers stay, so it can be tried again", async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 500 })).mockRejectedValueOnce(new TypeError("offline"));
  show();
  await press("2 stars");
  write("Too slow");
  await press("Save feedback");
  expect(shown()).toContain("Couldn't save feedback");
  await press("Save feedback");
  expect(shown()).toContain("Couldn't reach the server.");
  expect(onClose).not.toHaveBeenCalled();
  await press("Save feedback");
  expect(sent()[2]).toMatchObject({ rating: 2, disliked: "Too slow" });
  expect(onClose).toHaveBeenCalledOnce();
});
