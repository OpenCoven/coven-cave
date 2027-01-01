import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEV_SHELL_FAILURE_EVENT } from "@/lib/dev-shell-recovery";
import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { DevShellRecoveryOverlay } from "./dev-shell-recovery-overlay";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const reload = vi.fn();
const page = { hidden: false };
let serverUp: boolean;
let shell: EventTarget;
let sessionStorage: Storage;
let renderer: ReactTestRenderer | null = null;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-08T12:00:00Z") });
  reload.mockReset();
  serverUp = true;
  page.hidden = false;
  sessionStorage = memoryStorage();
  shell = Object.assign(new EventTarget(), { location: { origin: "http://127.0.0.1:3000", reload }, sessionStorage, setInterval, clearInterval });
  vi.stubGlobal("window", shell);
  vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (!serverUp) throw new TypeError("Failed to fetch");
    return new Response(null, { status: 500 });
  }));
  await act(async () => { renderer = create(<DevShellRecoveryOverlay />); });
});
const close = () => act(async () => { renderer?.unmount(); renderer = null; });
afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const words = () => textContent(renderer?.toJSON());
const happen = (type: string, parts: Record<string, unknown>) => act(async () => {
  shell.dispatchEvent(Object.assign(new Event(type), parts));
  await vi.advanceTimersByTimeAsync(0);
});
const staleChunk = Object.assign(new Error("Loading chunk 12 failed"), { name: "ChunkLoadError" });

test("an idle window notices a dead server by itself and reloads when it is back", async () => {
  await wait(5_000);
  expect(words()).toBe("");
  serverUp = false;
  await wait(5_000);
  expect(words()).toContain("Waiting for the dev server…");
  expect(words()).toContain("http://127.0.0.1:3000");
  expect(reload).not.toHaveBeenCalled();
  serverUp = true;
  await wait(5_000);
  expect(reload).toHaveBeenCalledOnce();
  expect(words()).toContain("Reloading…");
  expect(renderer!.root.findAllByType("button")).toHaveLength(0);
});

test("a window nobody is looking at does not ask the server", async () => {
  page.hidden = true;
  serverUp = false;
  await wait(20_000);
  expect(fetch).not.toHaveBeenCalled();
  expect(words()).toBe("");
});

test.each([
  ["a page error", "error", { error: staleChunk }],
  ["a page error with only a message", "error", { error: null, message: "ChunkLoadError: Loading chunk 12 failed" }],
  ["a refused promise", "unhandledrejection", { reason: staleChunk }],
  ["an error a surface caught", DEV_SHELL_FAILURE_EVENT, { detail: staleChunk }],
])("old code after a rebuild reloads the window: %s", async (_name, type, parts) => {
  await happen(type, parts);
  expect(reload).toHaveBeenCalledOnce();
});

test("an ordinary mistake in the app does not take the window over", async () => {
  await happen("error", { error: new TypeError("x is not a function") });
  expect(reload).not.toHaveBeenCalled();
  expect(words()).toBe("");
});

test("a reload that did not help is not repeated until someone presses Reconnect", async () => {
  await happen("error", { error: staleChunk });
  await close();
  await act(async () => { renderer = create(<DevShellRecoveryOverlay />); });
  await happen("error", { error: staleChunk });
  expect(reload).toHaveBeenCalledOnce();
  expect(words()).toContain("Reloading did not clear the failure");
  expect(words()).toContain("Paused after a failed reload.");
  await act(async () => {
    renderer!.root.findByType("button").props.onClick();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(reload).toHaveBeenCalledTimes(2);
});

test("a closed overlay stops asking and never reloads the window", async () => {
  serverUp = false;
  await wait(5_000);
  await close();
  const asked = vi.mocked(fetch).mock.calls.length;
  serverUp = true;
  await wait(20_000);
  await happen("error", { error: staleChunk });
  expect(fetch).toHaveBeenCalledTimes(asked);
  expect(reload).not.toHaveBeenCalled();
});

test("after Reconnect, a server that is still down is waited for, and the overlay says so", async () => {
  await happen("error", { error: staleChunk });
  await close();
  await act(async () => { renderer = create(<DevShellRecoveryOverlay />); });
  await happen("error", { error: staleChunk });
  expect(words()).toContain("Paused after a failed reload.");
  serverUp = false;
  await act(async () => {
    renderer!.root.findByType("button").props.onClick();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(words()).not.toContain("Paused after a failed reload.");
  expect(words()).toContain("Waiting for the dev server…");
});
