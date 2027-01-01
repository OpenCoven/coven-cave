import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sessionRow } from "../../tests/fixtures/session-row.ts";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { CodeWorkScheduler } from "./code-work-scheduler";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
vi.mock("@/components/ui/overflow-menu", () => ({
  OverflowMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ready = { id: "#12", title: "Fix login", priority: 3, status: "open", assignee: "nova", updated_at: "2026-12-01T00:00:00Z" };
const good: Record<string, unknown> = {
  "/api/queue/readiness": { readiness: { ok: true, message: "", project: { id: "a", name: "Alpha", root: "/repo/a b" } } },
  "mode=ready": { data: [ready] },
  "mode=blocked": { data: [], blockers: [] },
  "mode=show": { data: [{ ...ready, description: "Retry once." }] },
  "/api/familiars": { familiars: [{ id: "nova", display_name: "Nova", role: "" }] },
  "/api/sessions/list": { sessions: [] },
  POST: { ok: true },
};
let replies: Record<string, unknown>;
const request = vi.fn(async (url: string, init?: RequestInit) => {
  const key = init?.method ?? Object.keys(replies).find((part) => url.includes(part));
  const reply = key ? replies[key] : undefined;
  return reply ? Response.json(reply) : Response.json({ ok: false }, { status: 502 });
});

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("fetch", request);
  request.mockClear();
  announce.mockClear();
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

async function show(changed: Record<string, unknown> = {}, onJumpToSession?: (id: string, familiarId?: string | null) => void) {
  replies = { ...good, ...changed };
  await act(async () => { renderer = create(<CodeWorkScheduler onJumpToSession={onJumpToSession} />); });
}
const text = () => textContent(renderer.toJSON());
const button = (label: string) => renderer.root.find((node) => node.type === "button" && textContent(node) === label).props;
const press = (label: string) => act(async () => button(label).onClick());
const sent = () => request.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));

test("with no project it says why and reads no issues", async () => {
  await show({ "/api/queue/readiness": { readiness: { ok: false, message: "Connect GitHub first.", project: null } } });
  expect(text()).toContain("No project to schedule");
  expect(text()).toContain("Connect GitHub first.");
  expect(request.mock.calls.some(([url]) => url.includes("/api/queue/issues"))).toBe(false);
});

test("a read that failed is called unavailable, never empty", async () => {
  await show({ "mode=ready": null, "mode=blocked": null, "/api/sessions/list": null });
  expect(text()).toContain("Queue unavailable");
  expect(text()).toContain("Gates unavailable");
  expect(text()).toContain("The familiar roster could not be read.");
  expect(text()).not.toMatch(/Nothing ready|Nothing blocked/);
});

test("when a later read fails, the issues stay and are called the last good read", async () => {
  vi.useFakeTimers();
  try {
    await show();
    replies = { ...replies, "mode=ready": null };
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(text()).toContain("Could not read: queue. Those sections show their last good read, if there was one.");
    expect(text()).toContain("Fix login");
  } finally {
    vi.useRealTimers();
  }
});

test("a changed priority is listed with an undo that sends the old one back", async () => {
  await show();
  await press("High");
  await press("History");
  expect(text()).toContain("Priority Low → High");
  await press("Undo");
  expect(sent()).toEqual([
    { action: "priority", id: "#12", priority: 1, projectRoot: "/repo/a b" },
    { action: "priority", id: "#12", priority: 3, projectRoot: "/repo/a b" },
  ]);
  expect(text()).toContain("Already undone.");
});

test("a refused change gives the reason and is not listed as done", async () => {
  await show({ POST: { ok: false, error: "GitHub says no." } });
  await press("High");
  expect(announce).toHaveBeenCalledExactlyOnceWith("GitHub says no.", "assertive");
  await press("History");
  expect(text()).toContain("Nothing yet");
});

test("an issue opens its record and its familiar's running chat, not an archived one", async () => {
  const jump = vi.fn();
  const running = sessionRow({ id: "live", familiarId: "nova", status: "running" });
  await show({ "/api/sessions/list": { sessions: [{ ...running, id: "old", archived_at: "2026-12-01T00:00:00Z" }, running] } }, jump);
  await press("#12");
  expect(text()).toContain("Retry once.");
  await press("Open nova’s running session");
  expect(jump).toHaveBeenCalledExactlyOnceWith("live", "nova");
});
