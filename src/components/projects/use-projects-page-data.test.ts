import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PROJECT_ACCESS_CHANGED_EVENT } from "@/lib/project-access-events";
import { invalidateSurfaceResources } from "@/lib/surface-warmup-registry";
import { useBoardCards, useProjectGrants } from "./use-projects-page-data";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let page: EventTarget;
const request = vi.fn<typeof fetch>();

async function mount<T>(useData: () => T) {
  const shown: { current: T | null } = { current: null };
  const Probe = () => { shown.current = useData(); return null; };
  await act(async () => { renderer = create(createElement(Probe)); });
  return () => shown.current;
}
const say = (event: string) => act(async () => { page.dispatchEvent(new Event(event)); });
const grants = (...ids: string[]) => Response.json({
  ok: true,
  grants: ids.map((projectId) => ({ projectId, familiarId: "nova", access: "read" })),
  accessGroups: [],
  privateStateProjectIds: ["cave-home"],
});
const board = (...ids: string[]) => Response.json({ ok: true, cards: ids.map((id) => ({ id })) });
const down = () => Response.json({ ok: false, error: "down" }, { status: 500 });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00Z") });
  page = new EventTarget();
  request.mockReset();
  invalidateSurfaceResources("board:cards");
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false, visibilityState: "visible" }));
  vi.stubGlobal("fetch", request);
});
afterEach(async () => {
  await act(async () => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("access is read again when it changes elsewhere, and a failed read hides the old picture", async () => {
  request.mockResolvedValueOnce(grants("cave")).mockResolvedValueOnce(down()).mockResolvedValueOnce(grants("site"));
  const access = await mount(useProjectGrants);
  expect(access()).toMatchObject({ loading: false, failed: false, data: { grants: [{ projectId: "cave" }] } });
  expect(access()?.data?.privateStateProjectIds.has("cave-home")).toBe(true);

  await say(PROJECT_ACCESS_CHANGED_EVENT);
  expect(access()).toMatchObject({ data: null, failed: true });
  await say(PROJECT_ACCESS_CHANGED_EVENT);
  expect(access()).toMatchObject({ failed: false, data: { grants: [{ projectId: "site" }] } });
});

test("an access answer that arrives after a newer one is dropped, whether good or failed", async () => {
  const late = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  request.mockReturnValueOnce(late[0].promise).mockReturnValueOnce(late[1].promise).mockResolvedValueOnce(grants("new"));
  const access = await mount(useProjectGrants);
  await say(PROJECT_ACCESS_CHANGED_EVENT);
  await say(PROJECT_ACCESS_CHANGED_EVENT);
  await act(async () => { late[0].resolve(grants("old")); late[1].reject(new TypeError("offline")); });
  expect(access()).toMatchObject({ loading: false, failed: false, data: { grants: [{ projectId: "new" }] } });
});

test("task cards are read again on a change and every half minute, and outlive a failed read", async () => {
  request.mockResolvedValueOnce(board("a")).mockResolvedValueOnce(board("a", "b")).mockResolvedValueOnce(down());
  const tasks = await mount(useBoardCards);
  expect(tasks()).toMatchObject({ loading: false, failed: false, cards: [{ id: "a" }] });

  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  await say("cave:board:reload");
  expect(tasks()?.cards.map((card) => card.id)).toEqual(["a", "b"]);

  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(request).toHaveBeenCalledTimes(3);
  expect(tasks()?.failed).toBe(false);
  expect(tasks()?.cards.map((card) => card.id)).toEqual(["a", "b"]);
});

test.each([
  ["a failed answer", down],
  ["an answer without cards", () => Response.json({ ok: true })],
])("with no cards yet, %s says the tasks could not be read, and a good one clears it", async (_name, answer) => {
  request.mockResolvedValueOnce(answer()).mockResolvedValueOnce(board("a"));
  const tasks = await mount(useBoardCards);
  expect(tasks()).toMatchObject({ loading: false, failed: true, cards: [] });
  await say("cave:board:reload");
  expect(tasks()).toMatchObject({ failed: false, cards: [{ id: "a" }] });
});
