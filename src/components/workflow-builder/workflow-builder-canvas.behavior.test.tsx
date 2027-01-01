import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyFlow, type FlowDoc, type FlowNode } from "@/lib/flow/flow-doc";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { WorkflowBuilderCanvas } from "./workflow-builder-canvas";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AT = "2026-12-07T10:00:00.000Z";
const step = (id: string, type: string, x: number, more: Partial<FlowNode> = {}): FlowNode =>
  ({ id, type, name: id, position: { x, y: 0 }, params: {}, ...more });
const edge = (source: string, sourceHandle: string, target: string) =>
  ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target, targetHandle: "in" });
const doc: FlowDoc = {
  ...emptyFlow("flow-1", "Digest", AT),
  nodes: [step("Begin", "trigger.manual", 0), step("Check", "logic.if", 0), step("Yes", "logic.if", 0), step("No", "logic.if", 200), step("Send", "logic.if", 0)],
  edges: [edge("Begin", "main", "Check"), edge("Check", "true", "Yes"), edge("Check", "false", "No"), edge("Yes", "true", "Send")],
};

type Props = Parameters<typeof WorkflowBuilderCanvas>[0];
const onSelect = vi.fn();
const onRemove = vi.fn();
const page = { body: "body", activeElement: "body" };
let renderer: ReactTestRenderer;

const view = (props: Partial<Props> = {}) => (
  <WorkflowBuilderCanvas doc={doc} selectedId={null} recentIds={new Set()} runStates={new Map()} zoom={1} onSelect={onSelect}
    onRemove={onRemove} renderAddStep={(_id, label) => `Add after ${label}`} empty={<button type="button">Add a trigger</button>} {...props} />
);
const show = (props?: Partial<Props>) => act(() => {
  renderer = create(view(props), {
    createNodeMock: (element) => {
      const { "aria-label": label } = element.props as { "aria-label"?: string };
      const name = label?.split(".")[0] ?? "empty canvas";
      return { focus: () => { page.activeElement = name; }, querySelector: () => ({ focus: () => { page.activeElement = name; } }) };
    },
  });
});
const card = (name: string) => renderer.root.find((node) => node.type === "button" && String(node.props["aria-label"]).startsWith(`${name}.`));
const key = (name: string, pressed: string) => {
  page.activeElement = name;
  act(() => card(name).props.onKeyDown({ key: pressed, preventDefault() {} }));
  return page.activeElement;
};

beforeEach(() => {
  vi.clearAllMocks();
  page.activeElement = "body";
  vi.stubGlobal("document", page);
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

test("the arrow keys walk the steps as they are laid out, and stop at the edges", () => {
  show();
  expect(key("Begin", "ArrowDown")).toBe("Check");
  expect(key("Check", "ArrowDown")).toBe("Yes");
  expect(key("Yes", "ArrowRight")).toBe("No");
  expect(key("No", "ArrowLeft")).toBe("Yes");
  expect(key("Yes", "ArrowDown")).toBe("Send");
  expect(key("No", "ArrowDown")).toBe("Send");
  expect(key("No", "ArrowUp")).toBe("Check");
  for (const [name, pressed] of [["Begin", "ArrowUp"], ["Send", "ArrowDown"], ["No", "ArrowRight"], ["Yes", "ArrowLeft"]]) {
    expect(key(name, pressed)).toBe(name);
  }
  expect(onSelect).not.toHaveBeenCalled();
});

test("deleting a step moves to the next one, or back from the last", () => {
  show();
  expect(key("Check", "Delete")).toBe("Yes");
  expect(key("Send", "Backspace")).toBe("No");
  expect(onRemove.mock.calls).toEqual([["Check"], ["Send"]]);
  expect(key("Yes", "Enter")).toBe("Yes");
  expect(onSelect).toHaveBeenCalledWith("Yes");
});

test("closing the settings returns to the step, or to what is left when it was removed", () => {
  const without = (...gone: string[]): FlowDoc => ({
    ...doc, nodes: doc.nodes.filter(({ id }) => !gone.includes(id)), edges: doc.edges.filter(({ source, target }) => !gone.includes(source) && !gone.includes(target)),
  });
  show({ selectedId: "Check" });
  act(() => renderer.update(view()));
  expect(page.activeElement).toBe("Check");

  page.activeElement = "body";
  act(() => renderer.update(view({ selectedId: "Send" })));
  act(() => renderer.update(view({ doc: without("Send") })));
  expect(page.activeElement).toBe("No");

  page.activeElement = "a field elsewhere";
  act(() => renderer.update(view({ selectedId: "Yes" })));
  act(() => renderer.update(view()));
  expect(page.activeElement).toBe("a field elsewhere");

  page.activeElement = "body";
  act(() => renderer.update(view({ selectedId: "Begin", doc: without("Check", "Yes", "No", "Send") })));
  act(() => renderer.update(view({ doc: without("Begin", "Check", "Yes", "No", "Send") })));
  expect(page.activeElement).toBe("empty canvas");
  expect(textContent(renderer.toJSON())).toBe("Add a trigger");
});

test("a step says what it follows, what it still needs and how its run went", () => {
  show({
    doc: { ...doc, nodes: doc.nodes.map((node) => (node.id === "Yes" ? { ...node, disabled: true, requiredParams: ["condition"] } : node)) },
    runStates: new Map([["Check", "failed"]]),
  });
  expect(card("Check").props["aria-label"]).toBe("Check. IF, after Begin, failed");
  expect(card("Yes").props["aria-label"]).toBe("Yes. IF, after Check, needs condition, disabled");
  expect(textContent(card("Yes"))).toContain("Needs condition");
});

test("pressing the empty canvas clears the choice, but pressing inside it does not", () => {
  show({ selectedId: "Check" });
  const canvas = renderer.root.findAllByType("div")[0];
  act(() => canvas.props.onClick({ target: "a card", currentTarget: "the canvas" }));
  expect(onSelect).not.toHaveBeenCalled();
  act(() => canvas.props.onClick({ target: "the canvas", currentTarget: "the canvas" }));
  expect(onSelect).toHaveBeenCalledWith(null);
});

test("a step both branches lead to names the step before it once", () => {
  show({ doc: { ...doc, edges: [edge("Check", "true", "Yes"), edge("Check", "false", "Yes")] } });
  expect(card("Yes").props["aria-label"]).toBe("Yes. IF, after Check");
});
