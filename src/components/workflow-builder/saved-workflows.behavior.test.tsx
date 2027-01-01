import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ErrorState } from "@/components/ui/error-state";
import { emptyFlow, type FlowDoc } from "@/lib/flow/flow-doc";
import { FlowBuilderStore } from "@/lib/flow/flow-builder-store";
import { initialBuilderState } from "@/lib/flow/flow-builder-state";
import { memoryStorage, testWindow } from "../../../tests/fixtures/memory-storage.ts";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { SavedWorkflows } from "./saved-workflows";

const { confirm, announce } = vi.hoisted(() => ({ confirm: vi.fn(), announce: vi.fn() }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/confirm-dialog", () => ({ useConfirm: () => confirm }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOW = "2026-05-01T12:00:00.000Z";
const flow = (id: string, name: string, nodes: FlowDoc["nodes"] = []): FlowDoc => ({ ...emptyFlow(id, name, "2026-05-01T10:00:00.000Z"), nodes });
const digest = flow("digest", "Daily digest", [
  { id: "a", type: "trigger.schedule", name: "Every morning", position: { x: 0, y: 0 }, params: {} },
  { id: "b", type: "logic.if", name: "Only weekdays", position: { x: 0, y: 0 }, params: {} },
]);
const notes = flow("notes & plans", "Notes");

const onOpen = vi.fn();
const focus = vi.fn();
const request = vi.fn<(url: string, options?: RequestInit) => Promise<Response>>();
let storage: Storage;
let renderer: ReactTestRenderer;
beforeEach(() => {
  for (const mock of [confirm, announce, onOpen, focus, request]) mock.mockReset();
  request.mockResolvedValueOnce(Response.json({ ok: true, flows: [digest, notes] }));
  storage = memoryStorage();
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  vi.stubGlobal("window", testWindow({ localStorage: storage }));
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = () => act(async () => {
  renderer = create(<SavedWorkflows onOpen={onOpen} familiars={[{ id: "nova", display_name: "Nova", role: "Maker" }]} />, { createNodeMock: () => ({ focus }) });
});
const button = (name: string) => renderer.root.findAll((node) => node.type === "button" && (node.props["aria-label"] ?? textContent(node)) === name)[0];
const press = (name: string) => act(async () => button(name).props.onClick());
const rows = () => renderer.root.findAllByType("li").map(textContent);
const problem = () => renderer.root.findAllByType(ErrorState).map((error) => error.props.headline).join();

test("each workflow says what starts it, when it was saved and who is building it", async () => {
  new FlowBuilderStore(initialBuilderState(digest), { familiarId: "nova", sessionId: null }, storage).flush();
  await open();
  expect(rows()[0]).toMatch(/^Daily digestEvery morning · Saved 2h.* · NovaDelete$/);
  expect(rows()[1]).toMatch(/^NotesNo trigger · Saved 2h[^·]*Delete$/);
});

test("opening reads the saved copy again, and refuses an answer for another workflow", async () => {
  await open();
  const latest = { ...notes, name: "Notes, edited" };
  request.mockResolvedValueOnce(Response.json({ ok: true, flow: latest }));
  await press("Notes");
  expect(request.mock.lastCall?.[0]).toBe("/api/flows?id=notes%20%26%20plans");
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(latest);
  request.mockResolvedValueOnce(Response.json({ ok: true, flow: digest }));
  await press("Notes");
  expect(onOpen).toHaveBeenCalledOnce();
  expect(problem()).toBe("Couldn’t open the workflow.");
  expect(button("Notes").props.disabled).toBe(false);
});

test("nothing is deleted until the person agrees, then the row goes and focus stays in the list", async () => {
  await open();
  confirm.mockResolvedValueOnce(false);
  await press("Delete Notes");
  expect(request).toHaveBeenCalledOnce();
  confirm.mockResolvedValueOnce(true);
  request.mockResolvedValueOnce(Response.json({ ok: true }));
  await press("Delete Notes");
  expect(request.mock.lastCall?.[1]?.method).toBe("DELETE");
  expect(rows()).toHaveLength(1);
  expect(focus).toHaveBeenCalledOnce();
  expect(announce).toHaveBeenCalledExactlyOnceWith("Deleted Notes.");
});

test("a workflow in use keeps its row and says why it was not deleted", async () => {
  await open();
  confirm.mockResolvedValueOnce(true);
  request.mockResolvedValueOnce(Response.json({ ok: false, error: "Notes is running." }, { status: 409 }));
  await press("Delete Notes");
  expect(rows()).toHaveLength(2);
  expect(problem()).toBe("Notes is running.");
  expect(announce).toHaveBeenCalledExactlyOnceWith("Notes is running.", "assertive");
});

test("a list that did not load is an error, not an empty list, and can be loaded again", async () => {
  request.mockReset();
  request.mockResolvedValueOnce(Response.json({ ok: false }, { status: 500 }));
  await open();
  expect(problem()).toBe("Couldn’t load saved workflows.");
  expect(textContent(renderer.toJSON())).not.toContain("No saved workflows");
  request.mockResolvedValueOnce(Response.json({ ok: true, flows: [] }));
  await press("Reload workflows");
  expect(problem()).toBe("");
  expect(textContent(renderer.toJSON())).toContain("No saved workflows");
});
