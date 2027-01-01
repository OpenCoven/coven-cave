import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TaskClaim } from "@/lib/cave-board-types";
import { textContent } from "../../../tests/fixtures/react-rendered-text";
import { ChartRoomGraph } from "./chart-room-graph";
import { graphLayout, type ChartStep } from "./chart-room-model";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type GraphProps = Parameters<typeof ChartRoomGraph>[0];
const step = (id: string, needs: string[] = [], over: Partial<ChartStep> = {}): ChartStep => ({
  id, title: id, notes: "", stage: "backlog", state: "queued", owner: "nova", project: null, needs,
  edges: needs.map((need) => ({ needs: need, origin: "human", state: "unresolved", primary: false, pinned: false })),
  external: [], needsHuman: false, labels: [], endDate: null, updatedAt: "2026-05-01T00:00:00.000Z",
  ...over,
});
const claim = (id: string, state: TaskClaim["state"]): TaskClaim => ({
  id, state, subject: id, source: "", observer: "nova", observedAt: "2026-05-01T00:00:00.000Z", revision: "1",
});
// "a" and "b" share the first column; "a2" and "b2" wait on them in the second.
const STEPS = [step("a"), step("b"), step("a2", ["a"]), step("b2", ["b"])];
const frame = { clientWidth: 632, clientHeight: 464 };
let renderer: ReactTestRenderer;
let resize = () => {};

beforeEach(() => {
  Object.assign(frame, { clientWidth: 632, clientHeight: 464 });
  vi.stubGlobal("CSS", { escape: (id: string) => id });
  vi.stubGlobal("ResizeObserver", class {
    constructor(notify: () => void) { resize = notify; }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

function show(over: Partial<GraphProps> = {}, steps = STEPS) {
  const chain = over.chain ?? new Set<string>();
  const handlers = { onTrace: vi.fn(), onFit: vi.fn(), onPanStart: vi.fn(), onZoomIn: vi.fn(), onZoomOut: vi.fn(), onReset: vi.fn() };
  const layout = graphLayout(steps, { nodeWidth: 200, nodeHeight: 100, columnGap: 100, rowGap: 50, chain });
  act(() => {
    renderer = create(
      <ChartRoomGraph
        steps={steps} scopedIds={new Set(steps.map(({ id }) => id))} layout={layout} selectedId={null} chain={chain} routeVisibility="dim"
        zoom={1} pan={{ x: 0, y: 0 }} panning={false} nodeHeight={100} ownerName={(id) => id ?? "Unassigned"}
        projectColor={() => null} projectName={() => "Cave"} {...handlers} {...over}
      />,
      { createNodeMock: ({ props }) => ((props as { role?: string }).role === "presentation" ? frame : null) },
    );
  });
  return { ...handlers, layout };
}
const node = (id: string) => renderer.root.findByProps({ "data-step-id": id });
const edges = () => renderer.root.findAllByType("g").map((edge) => edge.props["data-off-route"]);
function arrow(from: string, key: string) {
  let focused = "";
  const querySelector = (selector: string) => ({ focus: () => { focused = /"(.+)"/.exec(selector)?.[1] ?? ""; } });
  act(() => node(from).props.onKeyDown({ key, preventDefault() {}, currentTarget: { parentElement: { querySelector } } }));
  return focused;
}

test("tracing one chain sets the rest back, and hiding it removes the other lines", () => {
  const traced = { selectedId: "a", chain: new Set(["a", "a2"]) };
  show(traced);
  expect(node("a").props["aria-pressed"]).toBe(true);
  expect(["a", "a2", "b", "b2"].map((id) => node(id).props["data-off-route"])).toEqual([undefined, undefined, "dim", "dim"]);
  expect(edges().sort()).toEqual([false, true]);
  act(() => renderer.unmount());
  show({ ...traced, routeVisibility: "hide" });
  expect(edges()).toEqual([false]);
  act(() => renderer.unmount());
  show({ ...traced, routeVisibility: "show" });
  expect(edges()).toEqual([false, false]);
});

test("arrow keys move to the nearest task that way, never to a hidden one", () => {
  show();
  expect(arrow("a", "ArrowRight")).toBe("a2");
  expect(arrow("b2", "ArrowLeft")).toBe("b");
  expect(arrow("a", "ArrowDown")).toBe("b");
  expect(arrow("a", "ArrowUp")).toBe("");
  act(() => renderer.unmount());
  show({ selectedId: "a", chain: new Set(["a", "a2"]), routeVisibility: "hide" });
  expect(arrow("a", "ArrowDown")).toBe("");
});

test("the graph fits its frame once per size, and stays readable on a phone", () => {
  const { onFit, layout } = show();
  act(() => resize());
  const [zoom, pan] = onFit.mock.calls[0];
  expect(zoom).toBeLessThanOrEqual(1);
  expect(pan.x + layout.width * zoom).toBeLessThanOrEqual(632);
  expect(pan.y + layout.height * zoom).toBeLessThanOrEqual(464);
  act(() => renderer.unmount());
  const again = show({ fittedFrame: { width: 632, height: 464 } });
  act(() => resize());
  expect(again.onFit).not.toHaveBeenCalled();
  Object.assign(frame, { clientWidth: 200, clientHeight: 300 });
  act(() => resize());
  expect(again.onFit.mock.calls[0][0]).toBe(0.75);
  Object.assign(frame, { clientWidth: 0, clientHeight: 0 });
  act(() => resize());
  expect(again.onFit).toHaveBeenCalledTimes(1);
});

test("a task shows how far its claims were checked, or its owner when it has none", () => {
  show({}, [
    step("none"),
    step("agreed", [], { claims: [claim("1", "verified"), claim("2", "verified")] }),
    step("mixed", ["none"], { claims: [claim("1", "verified"), claim("2", "claimed")] }),
  ]);
  expect(textContent(node("none"))).toContain("nova1 downstream");
  expect(textContent(node("agreed"))).toContain("2 verified");
  expect(textContent(node("mixed"))).toContain("2 claims · mixed evidence");
});
