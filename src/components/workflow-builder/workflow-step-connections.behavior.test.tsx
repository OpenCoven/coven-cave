import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { createNode } from "@/lib/flow/flow-catalog";
import { addNode, connect, emptyFlow, type FlowDoc } from "@/lib/flow/flow-doc";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { WorkflowStepConnections } from "./workflow-step-connections";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/popover")>()),
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const build = (...types: string[]) => types.reduce<FlowDoc>((doc, type) => addNode(doc, createNode(doc, type, { x: 0, y: 0 })!), emptyFlow("wf-1", "Flow", "2026-12-07T00:00:00.000Z"));
const wires = (doc: FlowDoc) => doc.edges.map((edge) => `${edge.source}:${edge.sourceHandle}>${edge.target}:${edge.targetHandle}`);
const event = { currentTarget: { parentElement: null, closest: () => null } };

const edit = vi.fn<(next: FlowDoc, label: string, affected: string[]) => void>();
function show(doc: FlowDoc, id: string) {
  edit.mockClear();
  act(() => { renderer = create(<WorkflowStepConnections doc={doc} node={doc.nodes.find((node) => node.id === id)!} onEdit={edit} />); });
}
const buttons = () => renderer.root.findAllByType("button");
const button = (name: string) => buttons().find((item) => (item.props["aria-label"] ?? textContent(item)).trim() === name)!;
const press = (name: string) => act(() => button(name).props.onClick(event));

test("each branch offers only the inputs it does not lead to yet", () => {
  const doc = connect(build("trigger.manual", "logic.if", "http", "logic.merge"), "if", "true", "http", "in");
  show(doc, "if");
  press("Connect true to");
  const choices = () => buttons().filter((item) => item.props.role === "menuitemradio").map(textContent);
  expect(choices()).toEqual(["Merge · 1", "Merge · 2"]);
  press("Connect true to");
  press("Connect false to");
  expect(choices()).toEqual(["HTTP Request", "Merge · 1", "Merge · 2"]);
});

test("choosing a step connects the branch it was chosen for", () => {
  show(build("trigger.manual", "logic.if", "logic.merge"), "if");
  press("Connect false to");
  act(() => buttons().find((item) => textContent(item) === "Merge · 2")!.props.onClick());
  const [next, label, affected] = edit.mock.calls[0];
  expect(wires(next)).toEqual(["if:false>merge:in-1"]);
  expect([label, affected]).toEqual(["Connected false to Merge", ["if", "merge"]]);
});

test("disconnecting one branch leaves the other, even when both lead to the same step", () => {
  const doc = connect(connect(build("logic.if", "http"), "if", "true", "http", "in"), "if", "false", "http", "in");
  show(doc, "if");
  const group = renderer.root.findByProps({ role: "group", "aria-label": "false output" });
  act(() => group.findAllByType("button").find((item) => textContent(item).includes("Disconnect HTTP Request"))!.props.onClick(event));
  expect(wires(edit.mock.calls[0][0])).toEqual(["if:true>http:in"]);
  expect(edit.mock.calls[0][1]).toBe("Disconnected false from HTTP Request");
});

test("a step in a chain can move only where there is a step to swap with", () => {
  const doc = connect(connect(build("trigger.manual", "http", "code"), "manual", "main", "http", "in"), "http", "main", "code", "in");
  show(doc, "code");
  expect(button("Move later").props.disabled).toBe(true);
  press("Move earlier");
  expect(wires(edit.mock.calls[0][0]).sort()).toEqual(["code:main>http:in", "manual:main>code:in"]);
  act(() => renderer.unmount());
  show(doc, "manual");
  expect(renderer.root.findAllByProps({ "aria-label": "Step order" })).toHaveLength(0);
});
