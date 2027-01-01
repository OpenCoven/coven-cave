import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newBuilderStore, type FlowBuilderStore } from "@/lib/flow/flow-builder-store";
import type { FlowDoc } from "@/lib/flow/flow-doc";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { WorkflowBuilderPane } from "./workflow-builder-pane";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
vi.mock("@/components/ui/popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/popover")>()),
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let store: FlowBuilderStore;
let answer: (flow: FlowDoc) => Response;
const sent: { flow: FlowDoc; expectedUpdatedAt: string | null }[] = [];
const keepCopy = vi.fn();
beforeEach(() => {
  sent.length = 0;
  announce.mockClear();
  answer = (flow) => Response.json({ ok: true, flow: { ...flow, updatedAt: "2026-12-07T10:00:00.000Z" } });
  vi.stubGlobal("document", { activeElement: null, body: {} });
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    expect(url).toBe("/api/flows");
    sent.push(JSON.parse(init.body));
    return answer(sent[sent.length - 1].flow);
  });
  store = newBuilderStore(null, { familiarId: null, sessionId: null });
  act(() => { renderer = create(<WorkflowBuilderPane store={store} familiars={[]} starters={null} onOpenRoutine={vi.fn()} onKeepCopy={keepCopy} onNewDraft={vi.fn()} onDiscardDraft={vi.fn()} />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const button = (name: string) => renderer.root.findAllByType("button").find((item) => (item.props["aria-label"] ?? textContent(item)).trim() === name);
const press = (name: string) => act(async () => button(name)!.props.onClick({ detail: 1 }));
const alert = () => renderer.root.findAll((item) => typeof item.type === "string" && item.props.role === "alert").map(textContent).join();
const wires = () => store.getState().doc.edges.map((edge) => `${edge.source}>${edge.target}`).sort();

/** Manual Trigger, then HTTP Request after it. */
async function twoSteps() {
  await press("Add a trigger yourself");
  await press("Manual Trigger");
  await press("Add a step after Manual Trigger");
  await press("HTTP Request");
}

test("the first step must be a trigger, and later steps cannot be", async () => {
  await press("Add a trigger yourself");
  expect(button("HTTP Request")).toBeUndefined();
  await press("Manual Trigger");
  await press("Add a step after Manual Trigger");
  expect(button("Webhook")).toBeUndefined();
  expect(button("HTTP Request")).toBeDefined();
});

test("a step added in the middle joins both sides, and removing it joins them again", async () => {
  await twoSteps();
  await press("Add a step after Manual Trigger");
  await press("Familiar");
  expect(wires()).toEqual(["familiar>http", "manual>familiar"]);
  expect(button("Close step settings")).toBeDefined();
  await press("Remove step");
  expect(wires()).toEqual(["manual>http"]);
  expect(button("Close step settings")).toBeUndefined();
  expect(announce).toHaveBeenLastCalledWith("Removed Familiar");
});

test("a save the server refuses keeps the draft unsaved and can be tried again", async () => {
  await twoSteps();
  answer = () => Response.json({ ok: false, error: "disk full" }, { status: 500 });
  await press("Save");
  expect(alert()).toContain("Couldn’t save the workflow: disk full.");
  expect(store.getState().saved).toBeNull();
  answer = (flow) => Response.json({ ok: true, flow: { ...flow, updatedAt: "2026-12-07T10:00:00.000Z" } });
  await press("Try again");
  expect(alert()).toBe("");
  expect(button("Saved")!.props.disabled).toBe(true);
  expect(sent.map((body) => body.expectedUpdatedAt)).toEqual([null, null]);
});

test.each([
  ["another workflow", (flow: FlowDoc) => ({ ...flow, id: "wf-other" })],
  ["half a workflow", (flow: FlowDoc) => ({ id: flow.id })],
])("a save answered with %s does not replace the draft", async (_name, reply) => {
  await twoSteps();
  const before = store.getState().doc;
  answer = (flow) => Response.json({ ok: true, flow: reply(flow) });
  await press("Save");
  expect(alert()).toContain("Couldn’t save the workflow");
  expect(store.getState().doc).toBe(before);
  expect(store.getState().saved).toBeNull();
});

test("a workflow changed elsewhere offers a copy and cannot be saved over", async () => {
  await twoSteps();
  answer = () => Response.json({ ok: false }, { status: 409 });
  await press("Save");
  expect(alert()).toContain("This workflow changed elsewhere");
  expect(button("Save")!.props.disabled).toBe(true);
  await press("Keep a copy");
  expect(keepCopy).toHaveBeenCalledOnce();
});

test("Test says what it is waiting for until the workflow can run", async () => {
  const waiting = () => button("Test")!.props.disabled && button("Test")!.props.title;
  await press("Add a trigger yourself");
  await press("Manual Trigger");
  expect(waiting()).toBe("Save the workflow once before testing it.");
  await press("Save");
  expect(waiting()).toBe("Add a step after the trigger.");
  await press("Add a step after Manual Trigger");
  await press("HTTP Request");
  expect(waiting()).toBe(false);
});

test("a blank workflow name goes back to the one it had", () => {
  const name = () => renderer.root.findByProps({ "aria-label": "Workflow name" });
  const rename = (value: string) => {
    act(() => name().props.onChange({ target: { value } }));
    act(() => name().props.onBlur());
  };
  rename("   ");
  expect(name().props.value).toBe("Untitled workflow");
  expect(store.getState().revision).toBe(0);
  rename(`  ${"n".repeat(130)}`);
  expect(store.getState().doc.name).toBe("n".repeat(120));
});
