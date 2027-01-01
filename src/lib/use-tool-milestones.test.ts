import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LiveRegionProvider } from "@/components/ui/live-region";
import type { Turn } from "./chat-turn-state";
import { useToolMilestones } from "./use-tool-milestones";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Tools = NonNullable<Turn["tools"]>;
const tool = (id: string, status: Tools[number]["status"]): Tools[number] => ({ id, name: "Read", status });
const turn = (id: string, tools: Tools, pending = true): Turn => ({
  id, role: "assistant", text: "", createdAt: "2026-06-30T10:00:00.000Z", pending, tools,
});

let view: ReactTestRenderer | undefined;
const Probe = ({ value }: { value: Turn | undefined }) => {
  useToolMilestones(value);
  return null;
};
const show = (value: Turn | undefined) => act(() => {
  const tree = createElement(LiveRegionProvider, null, createElement(Probe, { value }));
  if (view) view.update(tree);
  else view = create(tree);
});
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const spoken = () => view?.root.findByProps({ role: "status" }).children.join("");

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  vi.useRealTimers();
});

test("tools that change together are read out as one message", () => {
  show(turn("t1", [tool("a", "running")]));
  pass(100);
  show(turn("t1", [tool("a", "ok"), tool("b", "running")]));
  expect(spoken()).toBe("");
  pass(50);
  expect(spoken()).toBe("Tool 1: running. Tool 1: succeeded. Tool 2: running.");
});

test("a message is not repeated when the next tool changes", () => {
  show(turn("t1", [tool("a", "running")]));
  pass(150);
  show(turn("t1", [tool("a", "ok")]));
  pass(150);
  expect(spoken()).toBe("Tool 1: succeeded.");
});

test("finished history is not read out", () => {
  show(turn("t1", [tool("a", "ok")], false));
  pass(1000);
  expect(spoken()).toBe("");
});

test("leaving a reply drops what it had not said yet", () => {
  show(turn("t1", [tool("a", "running"), tool("b", "running")]));
  show(turn("t2", [tool("c", "error")]));
  pass(150);
  expect(spoken()).toMatch(/^Tool 1: [a-z ]+\.$/);
});
