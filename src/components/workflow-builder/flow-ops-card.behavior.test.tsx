import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { newBuilderStore } from "@/lib/flow/flow-builder-store";
import { FlowBuilderBridgeContext } from "./flow-builder-bridge";
import { FlowOpsCard } from "./flow-ops-card";

const announce = vi.fn();
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderer!: ReactTestRenderer;
afterEach(() => {
  act(() => renderer?.unmount());
  announce.mockReset();
});

function payloadFor(flowId: string, id = "b1") {
  return JSON.stringify({
    flow_id: flowId,
    base_revision: 0,
    id,
    summary: "Drafted a manual workflow",
    ops: [
      { op: "set_trigger", type: "trigger.manual" },
      { op: "add_node", ref: "send", type: "http", name: "Send email", after: "manual" },
    ],
  });
}

function innerText(instance: ReactTestInstance): string {
  return instance.children.map((child) => (typeof child === "string" ? child : innerText(child))).join("");
}

function text(node: ReactTestRenderer) {
  return JSON.stringify(node.toJSON());
}

test("inside the studio a card applies its batch once and re-renders never re-apply it", () => {
  const store = newBuilderStore(null, { familiarId: "nova", sessionId: null });
  const raw = payloadFor(store.flowId);
  act(() => {
    renderer = create(
      <FlowBuilderBridgeContext.Provider value={store}>
        <FlowOpsCard raw={raw} />
      </FlowBuilderBridgeContext.Provider>,
    );
  });
  const afterFirst = store.getState();
  expect(afterFirst.doc.nodes.map((node) => node.type)).toEqual(expect.arrayContaining(["trigger.manual", "http"]));
  expect(afterFirst.doc.edges).toHaveLength(1);
  expect(announce).toHaveBeenCalledTimes(1);

  // A second card with the same block (a reopened transcript) and a re-render
  // leave the draft alone.
  act(() => {
    renderer.update(
      <FlowBuilderBridgeContext.Provider value={store}>
        <FlowOpsCard raw={raw} />
        <FlowOpsCard raw={raw} />
      </FlowBuilderBridgeContext.Provider>,
    );
  });
  expect(store.getState().doc).toBe(afterFirst.doc);
  expect(store.getState().revision).toBe(afterFirst.revision);
  expect(text(renderer)).toContain("Drafted a manual workflow");
});

test("Undo these changes reverts the batch and marks the card undone", () => {
  const store = newBuilderStore(null, { familiarId: null, sessionId: null });
  const before = store.getState().doc;
  act(() => {
    renderer = create(
      <FlowBuilderBridgeContext.Provider value={store}>
        <FlowOpsCard raw={payloadFor(store.flowId)} />
      </FlowBuilderBridgeContext.Provider>,
    );
  });
  const undo = renderer.root.findAll((node) => node.type === "button")
    .find((node) => innerText(node).includes("Undo these changes"));
  expect(undo).toBeTruthy();
  act(() => undo!.props.onClick());
  expect(store.getState().doc.nodes).toEqual(before.nodes);
  expect(text(renderer)).toContain("Changes undone");
});

test("a batch written for another workflow changes nothing and says so", () => {
  const store = newBuilderStore(null, { familiarId: null, sessionId: null });
  act(() => {
    renderer = create(
      <FlowBuilderBridgeContext.Provider value={store}>
        <FlowOpsCard raw={payloadFor("some-other-flow")} />
      </FlowBuilderBridgeContext.Provider>,
    );
  });
  expect(store.getState().doc.nodes).toHaveLength(0);
  expect(text(renderer)).toContain("Workflow not changed");
});

test("outside the studio the card is inert and applies nothing", () => {
  act(() => {
    renderer = create(<FlowOpsCard raw={payloadFor("wf-anything")} />);
  });
  const rendered = text(renderer);
  expect(rendered).toContain("Open this chat in the workflow builder to apply these changes.");
  expect(renderer.root.findAll((node) => node.type === "button")).toHaveLength(0);
});

test("an unreadable block shows why instead of applying", () => {
  const store = newBuilderStore(null, { familiarId: null, sessionId: null });
  act(() => {
    renderer = create(
      <FlowBuilderBridgeContext.Provider value={store}>
        <FlowOpsCard raw="{not json" />
      </FlowBuilderBridgeContext.Provider>,
    );
  });
  expect(text(renderer)).toContain("couldn’t be read");
  expect(store.getState().revision).toBe(0);
});
