import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LiveRegionProvider } from "@/components/ui/live-region";
import type { Card, TaskDependency } from "@/lib/cave-board-types";
import { textContent } from "../../tests/fixtures/react-rendered-text";
import { BoardGateReview } from "./board-gate-review";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const dependency = (over: Partial<TaskDependency> = {}): TaskDependency => ({
  id: "gate",
  kind: "human",
  label: "Val approves the copy",
  state: "unresolved",
  origin: "human",
  createdAt: "2026-05-01T00:00:00.000Z",
  ...over,
});
const other = dependency({ id: "other", kind: "service", label: "Service is up" });
const card = (over: Partial<Card> = {}): Card => ({
  id: "card/1", title: "Ship", notes: "", status: "blocked", priority: "high", familiarId: null, sessionId: null, cwd: null,
  links: [], github: [], asana: [], labels: [], steps: [], retryCount: 0, maxRetries: 0,
  createdAt: "2026-05-01T00:00:00.000Z", updatedAt: "2026-05-02T00:00:00.000Z",
  lifecycle: "queued", lifecycleAt: "2026-05-01T00:00:00.000Z",
  dependencies: [dependency(), other], primaryBlockerId: "gate",
  ...over,
});

let renderer: ReactTestRenderer;
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  request.mockReset();
  vi.useFakeTimers({ now: new Date("2026-05-03T09:00:00.000Z") });
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("FormData", Map);
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(shown: Card) {
  const onSaved = vi.fn();
  act(() => { renderer = create(<LiveRegionProvider><BoardGateReview card={shown} onSaved={onSaved} /></LiveRegionProvider>); });
  return onSaved;
}
const submit = (actor: string, evidence: string) => act(async () => {
  await renderer.root.findByType("form").props.onSubmit({ preventDefault() {}, currentTarget: [["actor", actor], ["evidence", evidence]] });
});
const alert = () => textContent(renderer.root.findAll((node) => node.type === "p" && node.props.role === "alert"));

test.each<[string, Partial<Card>]>([
  ["already settled", { dependencies: [dependency({ state: "resolved" })] }],
  ["not something a person decides", { dependencies: [dependency({ kind: "service" })] }],
  ["not what holds the task", { primaryBlockerId: "other" }],
  ["pinned by the operator", { primaryBlockerPinned: true }],
  ["missing from an older card", { dependencies: undefined }],
])("no approval is offered for a gate that is %s", (_why, over) => {
  show(card(over));
  expect(renderer.root.findAllByType("form")).toHaveLength(0);
});

test("recording a decision settles only the gate, against the card that was read", async () => {
  const saved = card({ status: "backlog" });
  request.mockResolvedValue(Response.json({ card: saved }));
  const onSaved = show(card());
  await submit(" Val ", " Approved in the review call ");
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("/api/board/card%2F1");
  expect(new Headers(init?.headers).get("x-cave-expected-updated-at")).toBe("2026-05-02T00:00:00.000Z");
  expect(JSON.parse(String(init?.body))).toEqual({ dependencies: [
    { ...dependency(), state: "resolved", resolvedBy: "Val", resolvedAt: "2026-05-03T09:00:00.000Z", evidence: "Approved in the review call" },
    other,
  ] });
  expect(onSaved).toHaveBeenCalledWith(saved);
});

test.each([["", "Approved"], ["System", "Approved"], ["Val", "   "]])("a decision by %j saying %j is not recorded", async (actor, evidence) => {
  show(card());
  await submit(actor, evidence);
  expect(request).not.toHaveBeenCalled();
  expect(alert()).toBe("Enter the recorder’s name and a decision record.");
});

test("a refused decision says why and can be sent again", async () => {
  request.mockResolvedValue(Response.json({ errors: [{ message: "This task changed. Reload it." }] }, { status: 409 }));
  const onSaved = show(card());
  await submit("Val", "Approved");
  expect(alert()).toBe("This task changed. Reload it.");
  expect(onSaved).not.toHaveBeenCalled();
  expect(renderer.root.findByProps({ type: "submit" }).props.disabled).toBe(false);
});
