// @ts-expect-error -- This existing test dependency does not ship declarations.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ChatActivityMap } from "./chat-run-rail";
import { copyText } from "@/lib/clipboard";
import type { InstrumentTurn } from "@/lib/chat-thread-instruments";

vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn(async () => true) }));
const announce = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));

let root: ReactTestRenderer | undefined;
let row: { clientWidth: number };
let resize: (() => void) | undefined;
const observe = vi.fn();
const disconnect = vi.fn();
const turns: InstrumentTurn[] = [{ id: "reply", role: "assistant", text: "", createdAt: "2026-10-04T04:00:00Z",
  tools: [{ id: "read-1", name: "Read", status: "ok", durationMs: 20 }] }];

beforeEach(() => {
  row = { clientWidth: 390 }; resize = undefined;
  observe.mockReset(); disconnect.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
});
afterEach(() => {
  act(() => root?.unmount()); root = undefined;
  vi.unstubAllGlobals();
});
function render(value: InstrumentTurn[]) {
  act(() => {
    const element = <ChatActivityMap turns={value} />;
    if (root) root.update(element);
    else root = create(element, { createNodeMock: (node: { type: string }) => node.type === "aside" ? { parentElement: row } : null });
  });
}
function narrow() { return root!.root.findByType("aside").props.className.includes("cave-runrail--narrow"); }

test("the first streamed tool measures a previously empty narrow row and follows resizes", () => {
  render([]);
  expect(observe).not.toHaveBeenCalled();
  render(turns);
  expect(narrow()).toBe(true);
  expect(observe).toHaveBeenCalledWith(row);
  row.clientWidth = 1400; act(() => resize?.());
  expect(narrow()).toBe(false);
  row.clientWidth = 800; act(() => resize?.());
  expect(narrow()).toBe(true);
});

test("clearing and repopulating the transcript observes the new row and disconnects the old one", () => {
  row.clientWidth = 1400; render(turns);
  expect(narrow()).toBe(false);
  render([]);
  expect(disconnect).toHaveBeenCalledTimes(1);
  row = { clientWidth: 390 }; render(turns);
  expect(narrow()).toBe(true);
  expect(observe).toHaveBeenLastCalledWith(row);
});

test("without ResizeObserver the first tool still measures the available width", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  render([]); render(turns);
  expect(narrow()).toBe(true);
});

const step = (id: string, input = JSON.stringify({ command: "first line\nsecond line" }), name = "Bash"): InstrumentTurn[] => [{
  id: "reply", role: "assistant", text: "", createdAt: "2026-10-04T04:00:00Z", tools: [{ id, name, status: "ok", input, durationMs: 20 }],
}];
const button = (label: string) => root!.root.findAll((node: { type: unknown; props: Record<string, unknown> }) =>
  node.type === "button" && (node.props["aria-label"] === label || [node.props.children].flat(3).includes(label)))[0];
const press = async (label: string) => { await act(async () => { button(label).props.onClick({}); }); };

test("the next step starts collapsed and uncopied, even when it runs the same command", async () => {
  row.clientWidth = 1400; render(step("one"));
  await press("Show full command");
  await press("Copy command");
  expect(button("Show first line")).toBeTruthy();
  expect(button("Copied command")).toBeTruthy();
  render(step("two"));
  expect(button("Show full command")).toBeTruthy();
  expect(button("Copy command")).toBeTruthy();
});

test("copying again keeps the confirmation up for its full time", async () => {
  vi.useFakeTimers();
  try {
    row.clientWidth = 1400; render(step("one"));
    await press("Copy command");
    act(() => { vi.advanceTimersByTime(1000); });
    await press("Copied command");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(button("Copied command")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(600); });
    expect(button("Copy command")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("a copy that didn't land never says it did", async () => {
  vi.mocked(copyText).mockResolvedValueOnce(false);
  row.clientWidth = 1400; render(step("one"));
  await press("Copy command");
  expect(button("Copied command")).toBeFalsy();
  expect(button("Couldn't copy the command")).toBeTruthy();
  expect(announce).toHaveBeenLastCalledWith("Couldn't copy the command", "assertive");
});

test("a file or a search isn't called a command", () => {
  row.clientWidth = 1400; render(step("read", JSON.stringify({ file_path: "/repo/a.md" }), "Read"));
  expect(button("Copy step")).toBeTruthy();
  expect(button("Copy command")).toBeFalsy();
});
