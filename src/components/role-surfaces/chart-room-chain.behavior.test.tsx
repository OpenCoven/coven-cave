import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { ChartRoomChain } from "./chart-room-chain";
import type { ChartStep } from "./chart-room-model";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const step = (id: string, state: ChartStep["state"], needs: string[] = []): ChartStep => ({
  id, title: `Step ${id}`, notes: "", stage: "backlog", state, owner: null, project: null, needsHuman: false,
  needs, edges: needs.map((parent) => ({ needs: parent, origin: "human", state: "unresolved", primary: false, pinned: false })),
  readiness: needs.length ? "waiting" : "ready", external: [], labels: [], endDate: null, updatedAt: "2026-07-31T00:00:00.000Z",
});

const select = vi.fn();
function show(chain: ChartStep[], shape: "strip" | "diagram" = "strip") {
  act(() => {
    renderer = create(
      <ChartRoomChain chain={chain} component={{ width: 10, height: 10, nodes: chain.map((item) => ({ step: item, x: 0, y: 0 })), edges: [] }} shape={shape} selectedId="b" summary="held at step 2" projectColor={() => null} onShape={vi.fn()} onSelect={select} onOpenStep={vi.fn()} onClose={vi.fn()} />,
    );
  });
}
const steps = () => renderer.root.findAll((node: ReactTestInstance) => node.type === "button" && textContent(node).includes("Step "));

test("the strip numbers the route and marks the one step that holds the rest", () => {
  show([step("a", "done"), step("b", "overdue", ["a"]), step("c", "queued", ["b"])]);
  const shown = steps().map(textContent);
  expect(shown[0]).toMatch(/^✓Step a.*landed$/);
  expect(shown[1]).toMatch(/^2Step b.*everything after waits here$/);
  expect(shown[2]).toMatch(/^3Step c.*not started$/);
  const links = renderer.root.findAllByType("li").map((item) => textContent(item).endsWith("blocks"));
  expect(links).toEqual([false, true, false]);
  expect(textContent(renderer.toJSON())).toContain("nothing to its right can start until that step lands");
});

test("a route with nothing holding it says every step can run", () => {
  show([step("a", "done"), step("b", "queued", ["a"])]);
  const words = textContent(renderer.toJSON());
  expect(words).toContain("Nothing is holding it");
  expect(words).not.toContain("blocks");
});

test("the diagram tells a step that can start from one that waits", () => {
  show([step("a", "running"), step("b", "queued", ["a"]), step("c", "queued"), step("d", "done")], "diagram");
  expect(steps().map((node) => textContent(node).replace(/^.*Step /, ""))).toEqual([
    "aeverything after waits here", "bwaits upstream", "ccan start", "dlanded",
  ]);
});

test("the diagram says a step can start once the work before it has landed", () => {
  const next = step("b", "queued", ["a"]);
  show([step("a", "done"), { ...next, readiness: "ready", edges: next.edges.map((edge) => ({ ...edge, state: "resolved" })) }], "diagram");
  expect(textContent(steps()[1])).toMatch(/can start$/);
});

test.each(["strip", "diagram"] as const)("pressing a step in the %s selects it, and the selected one is marked", (shape) => {
  select.mockClear();
  show([step("a", "queued"), step("b", "queued", ["a"])], shape);
  expect(steps().map((node) => node.props["aria-current"])).toEqual([false, true]);
  act(() => steps()[0].props.onClick());
  expect(select).toHaveBeenCalledExactlyOnceWith("a");
});
