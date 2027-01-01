import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LiveRegionProvider } from "@/components/ui/live-region";
import type { TaskClaim } from "@/lib/cave-board-types";
import { testWindow } from "../../../tests/fixtures/memory-storage";
import { textContent } from "../../../tests/fixtures/react-rendered-text";
import { ChartRoomClaims } from "./chart-room-claims";
import type { ChartStep } from "./chart-room-model";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const claim = (over: Partial<TaskClaim> = {}): TaskClaim => ({
  id: "claim-1", subject: "Notes sent", state: "claimed", source: "chat", observer: "Nova",
  observedAt: "2026-05-01T12:00:00.000Z", revision: "rev-1", ...over,
});
const step = (claims: TaskClaim[]): ChartStep => ({
  id: "card/1", title: "Ship notes", notes: "", stage: "running", state: "running", owner: "nova", project: "cave",
  needs: [], edges: [], external: [], needsHuman: false, labels: [], endDate: null, updatedAt: "2026-05-01T00:00:00.000Z",
  claims,
});

let renderer: ReactTestRenderer;
const request = vi.fn<typeof fetch>();
const dispatchEvent = vi.fn<(event: Event) => boolean>(() => true);
beforeEach(() => {
  request.mockReset();
  dispatchEvent.mockClear();
  vi.useFakeTimers({ now: new Date("2026-05-04T12:00:00Z") });
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("FormData", Map);
  vi.stubGlobal("window", testWindow({ dispatchEvent }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(claims: TaskClaim[], { current = true, thresholdDays }: { current?: boolean; thresholdDays?: number } = {}) {
  const refresh = vi.fn(async () => current);
  act(() => {
    renderer = create(<LiveRegionProvider><ChartRoomClaims step={step(claims)} thresholdDays={thresholdDays} refresh={refresh} /></LiveRegionProvider>);
  });
  return refresh;
}
const button = (label: string) => renderer.root.findAll((node) => node.type === "button" && textContent(node) === label)[0];
const press = (label: string) => act(() => button(label).props.onClick({}));
const record = () => act(async () => {
  await renderer.root.findByType("form").props.onSubmit({
    preventDefault() {}, currentTarget: [["subject", "Typed subject"], ["source", "inbox"], ["observer", "Echo"]],
  });
});
const status = () => textContent(renderer.root.findAll((node) => node.type === "p" && node.props.role === "status"));
const sentBodies = () => request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

test("trying again after a failure sends the same new claim, not a second one", async () => {
  request.mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValueOnce(Response.json({ ok: true }));
  const refresh = show([]);
  press("Record a claim");
  await record();
  expect(status()).toBe("Connection lost");
  expect(dispatchEvent).not.toHaveBeenCalled();
  await record();
  expect(status()).toBe("Evidence recorded.");
  expect(refresh).toHaveBeenCalledOnce();
  expect(dispatchEvent.mock.calls[0][0].type).toBe("cave:board:reload");
  expect(request.mock.calls[0][0]).toBe("/api/board/card%2F1/claims");
  const [first, second] = sentBodies();
  expect(first).toMatchObject({ expectedRevision: null, projectId: "cave", subject: "Typed subject", state: "claimed", source: "inbox", observer: "Echo" });
  expect(first.id).toBeTruthy();
  expect(second).toEqual(first);
  expect(button("Record a claim")).toBeDefined();
});

test("evidence added to a claim keeps its subject and names the version it was read at", async () => {
  request.mockResolvedValue(Response.json({ ok: true }));
  show([claim()], { current: false });
  press("Attach evidence");
  await record();
  const [body] = sentBodies();
  expect(body).toMatchObject({ id: "claim-1", subject: "Notes sent", expectedRevision: "rev-1" });
  expect(body.revision).not.toBe("rev-1");
  expect(status()).toBe("Evidence recorded. Refresh the Board to view it.");
});

test.each([
  ["closes once the newer claim is on screen", true, 0],
  ["stays open when the board could not be read", false, 1],
])("when someone changed the claim first, the form %s", async (_name, current, forms) => {
  request.mockResolvedValue(Response.json({ error: "This claim changed." }, { status: 409 }));
  show([claim()], { current });
  press("Attach evidence");
  await record();
  expect(status()).toBe("This claim changed.");
  expect(renderer.root.findAllByType("form")).toHaveLength(forms);
});

test("a follow-up opens only when the project's days have passed since the acknowledgment", () => {
  const acknowledged = [claim({ state: "acknowledged" })];
  const shown = () => textContent(renderer.toJSON());
  show(acknowledged, { thresholdDays: 3 });
  expect(button("Record follow-up")).toBeDefined();
  act(() => renderer.unmount());
  show(acknowledged, { thresholdDays: 4 });
  expect(button("Record follow-up")).toBeUndefined();
  expect(shown()).toContain("Follow up after 4 days from acknowledgment.");
  act(() => renderer.unmount());
  show(acknowledged);
  expect(button("Record follow-up")).toBeUndefined();
  expect(shown()).toContain("Set a project inactivity threshold");
});
