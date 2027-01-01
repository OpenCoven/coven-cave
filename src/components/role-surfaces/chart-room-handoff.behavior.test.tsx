import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LiveRegionProvider } from "@/components/ui/live-region";
import { testWindow } from "../../../tests/fixtures/memory-storage";
import { textContent } from "../../../tests/fixtures/react-rendered-text";
import { ChartRoomHandoff } from "./chart-room-handoff";
import type { ChartStep } from "./chart-room-model";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const step = (over: Partial<ChartStep> = {}): ChartStep => ({
  id: "card/1", title: "Ship notes", notes: "", stage: "running", state: "running", owner: "nova", project: "cave",
  needs: [], edges: [], external: [], needsHuman: false, labels: [], endDate: null, updatedAt: "2026-05-01T00:00:00.000Z",
  ...over,
});
const prepared = step({ handoff: {
  id: "h-1", marker: "moss-7", state: "prepared", sender: "nova", recipient: "echo",
  instruction: "Review the notes", preparedAt: "2026-05-01T10:00:00.000Z",
} });

let renderer: ReactTestRenderer;
const request = vi.fn<typeof fetch>();
const writeText = vi.fn<(text: string) => Promise<void>>();
beforeEach(() => {
  request.mockReset();
  writeText.mockReset();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("FormData", Map);
  vi.stubGlobal("window", testWindow({ dispatchEvent: () => true }));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(shown: ChartStep, current = true) {
  const refresh = vi.fn(async () => current);
  act(() => { renderer = create(<LiveRegionProvider><ChartRoomHandoff step={shown} refresh={refresh} /></LiveRegionProvider>); });
  return refresh;
}
const save = () => act(async () => {
  await renderer.root.findByType("form").props.onSubmit({
    preventDefault() {}, currentTarget: [["sender", "nova"], ["recipient", "echo"], ["instruction", "Review the notes"]],
  });
});
const status = () => textContent(renderer.root.findAll((node) => node.type === "p" && node.props.role === "status"));
const sentBodies = () => request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

test("trying again after a failure sends the same handoff, not a second one", async () => {
  request.mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValueOnce(Response.json({ ok: true }));
  const refresh = show(step());
  await save();
  expect(status()).toBe("Connection lost");
  await save();
  expect(status()).toBe("Handoff prepared.");
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toBe("/api/board/card%2F1/handoff");
  const [first, second] = sentBodies();
  expect(first).toMatchObject({ projectId: "cave", sender: "nova", recipient: "echo", instruction: "Review the notes" });
  expect(first.id).toBeTruthy();
  expect(second).toEqual(first);
});

test("a handoff that someone else prepared first brings in the newer task and says why", async () => {
  request.mockResolvedValue(Response.json({ error: "A handoff is already prepared." }, { status: 409 }));
  const refresh = show(step());
  await save();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(status()).toBe("A handoff is already prepared.");
});

test("a saved handoff the board could not show yet is still reported as saved", async () => {
  request.mockResolvedValue(Response.json({ ok: true }));
  show(step(), false);
  await save();
  expect(status()).toBe("Handoff prepared. Refresh the Board to view it.");
});

test("when copying fails the relay text appears to copy by hand, and goes once a copy works", async () => {
  writeText.mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce();
  show(prepared);
  const copy = renderer.root.findAllByType("button").find((button) => textContent(button) === "Copy handoff for relay");
  await act(async () => copy?.props.onClick());
  const text = renderer.root.findByType("textarea").props.value;
  for (const part of ["Ship notes (card/1)", "To: echo", "Review the notes", "h-1", "moss-7"]) expect(text).toContain(part);
  await act(async () => copy?.props.onClick());
  expect(renderer.root.findAllByType("textarea")).toHaveLength(0);
  expect(writeText).toHaveBeenLastCalledWith(text);
  expect(status()).toContain("Delivery is still pending");
});
