import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { emptyFlow, type FlowDoc } from "@/lib/flow/flow-doc";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import type { TestRunState } from "./use-workflow-test-run";
import { WorkflowBuilderRunLog } from "./workflow-builder-run-log";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const doc: FlowDoc = {
  ...emptyFlow("flow-1", "Morning brief", "2026-12-07T10:00:00.000Z"),
  nodes: [{ id: "read", type: "action.read", name: "Read the inbox", position: { x: 0, y: 0 }, params: {} }],
};
type Run = Extract<TestRunState, { phase: "running" | "finished" }>;
const run = (over: Partial<Run>): Run => ({
  phase: "running", runId: "run-1", sessionId: null, status: "running", steps: [], markersFound: false,
  startedAt: "2026-12-07T10:00:00.000Z", finishedAt: null, summary: null, ...over,
});

function show(state: TestRunState, onClose = () => {}) {
  act(() => { renderer = create(<WorkflowBuilderRunLog doc={doc} state={state} onClose={onClose} />); });
  return textContent(renderer.root);
}

test("the log stays closed until a test starts, and closes on request", () => {
  expect(show({ phase: "idle" })).toBe("");
  act(() => renderer.unmount());
  const onClose = vi.fn();
  expect(show({ phase: "starting" }, onClose)).toContain("Starting…");
  act(() => renderer.root.findByProps({ "aria-label": "Close test run", type: "button" }).props.onClick());
  expect(onClose).toHaveBeenCalledOnce();
});

test("each step shows its name, how it went and any note, and a removed step keeps its id", () => {
  show(run({
    status: "failed", markersFound: true, summary: "Stopped at step 2",
    steps: [{ id: "read", status: "succeeded", detail: "" }, { id: "deleted-step", status: "failed", detail: "", note: "No access" }],
  }));
  expect(renderer.root.findAllByType("li").map((step) => textContent(step))).toEqual(["Read the inboxDone", "deleted-stepFailedNo access"]);
  expect(textContent(renderer.root)).toContain("Stopped at step 2");
});

test("steps are not listed as waiting when the run never reported any", () => {
  const steps: Run["steps"] = [{ id: "read", status: "pending", detail: "" }];
  expect(show(run({ steps }))).toContain("Waiting for the first step to report…");
  expect(renderer.root.findAllByType("li")).toHaveLength(0);
  act(() => renderer.unmount());
  const finished = show(run({ phase: "finished", status: "succeeded", steps }));
  expect(finished).toContain("Finished");
  expect(finished).toContain("This run didn’t report step-by-step progress.");
});

test("a refused run is an alert, milder when the service is only out of reach", () => {
  const alert = (unavailable: boolean) => {
    show({ phase: "refused", message: "Coven isn't running.", unavailable });
    const node = renderer.root.findByProps({ role: "alert" });
    return { text: textContent(node).trim(), tone: node.props["data-tone"] };
  };
  expect(alert(true)).toEqual({ text: "Coven isn't running.", tone: "warning" });
  act(() => renderer.unmount());
  expect(alert(false)).toEqual({ text: "Coven isn't running.", tone: "danger" });
});
