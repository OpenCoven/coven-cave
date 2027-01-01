import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const OVERRIDES = "cave:glyph-overrides:v1";
const RECENT = "cave:glyph-recent:v1";
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let renderer: ReactTestRenderer | undefined;
let page: EventTarget;
let localStorage: Storage;
let picks: Record<string, string>;
let recent: string[];
let offline: boolean;

async function open() {
  vi.resetModules();
  const glyphs = await import("./cave-glyph-overrides");
  const { useDaemonSyncStatus } = await import("./daemon-sync-status");
  function Probe() {
    picks = glyphs.useGlyphOverrides();
    recent = glyphs.useRecentGlyphs();
    offline = useDaemonSyncStatus().offline;
    return null;
  }
  act(() => { renderer = create(createElement(Probe)); });
  return glyphs;
}

const change = (run: () => void) =>
  act(async () => {
    run();
    await vi.dynamicImportSettled();
  });
const sent = () => fetched.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(String(init.body))]);

beforeEach(() => {
  page = new EventTarget();
  localStorage = memoryStorage();
  vi.stubGlobal("window", { localStorage, addEventListener: page.addEventListener.bind(page) });
  vi.stubGlobal("fetch", fetched.mockReset().mockImplementation(async () => Response.json({ ok: true })));
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

test("a picked icon shows at once, is there after a reload, and is saved to the familiar", async () => {
  const { setGlyphOverride } = await open();
  await change(() => setGlyphOverride("sage/one", "ph:leaf"));
  expect(picks).toEqual({ "sage/one": "ph:leaf" });
  expect(recent).toEqual(["ph:leaf"]);
  expect(sent()).toEqual([["/api/familiars/sage%2Fone/icon", "PUT", { icon: "ph:leaf" }]]);

  act(() => renderer?.unmount());
  await open();
  expect(picks).toEqual({ "sage/one": "ph:leaf" });
});

test("resetting an icon leaves other familiars alone and clears one saved elsewhere", async () => {
  localStorage.setItem(OVERRIDES, JSON.stringify({ sage: "ph:leaf", nova: "ph:star" }));
  const { clearGlyphOverride } = await open();
  await change(() => clearGlyphOverride("sage"));
  expect(picks).toEqual({ nova: "ph:star" });
  await change(() => clearGlyphOverride("echo"));
  expect(sent()).toEqual([
    ["/api/familiars/sage/icon", "PUT", { icon: null }],
    ["/api/familiars/echo/icon", "PUT", { icon: null }],
  ]);
});

test("recent icons list the newest first, once each, and stop at 16", async () => {
  const { pushRecent } = await open();
  await change(() => {
    for (let i = 1; i <= 18; i += 1) pushRecent(`icon-${i}`);
    pushRecent("icon-10");
  });
  expect(recent).toHaveLength(16);
  expect(recent.slice(0, 3)).toEqual(["icon-10", "icon-18", "icon-17"]);
  expect(recent.filter((icon) => icon === "icon-10")).toHaveLength(1);
});

test("a pick made in another tab shows up here", async () => {
  await open();
  const fromOtherTab = (key: string, value: unknown) => {
    localStorage.setItem(key, JSON.stringify(value));
    act(() => { page.dispatchEvent(Object.assign(new Event("storage"), { key })); });
  };
  fromOtherTab(OVERRIDES, { sage: "ph:moon" });
  expect(picks).toEqual({ sage: "ph:moon" });
  fromOtherTab(RECENT, ["ph:moon"]);
  expect(recent).toEqual(["ph:moon"]);
});

test("a pick the daemon could not save stays on screen and is reported until one succeeds", async () => {
  const { setGlyphOverride } = await open();
  for (const failure of [async () => new Response(null, { status: 503 }), async () => { throw new Error("offline"); }]) {
    fetched.mockImplementationOnce(failure);
    await change(() => setGlyphOverride("sage", "ph:leaf"));
    expect(offline).toBe(true);
    expect(picks).toEqual({ sage: "ph:leaf" });
    await change(() => setGlyphOverride("sage", "ph:star"));
    expect(offline).toBe(false);
  }
});

test("a picked icon still shows and is saved to the familiar when browser storage is full", async () => {
  const { setGlyphOverride } = await open();
  localStorage.setItem = () => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
  await change(() => setGlyphOverride("sage", "ph:leaf"));
  expect(picks).toEqual({ sage: "ph:leaf" });
  expect(recent).toEqual(["ph:leaf"]);
  expect(sent()).toEqual([["/api/familiars/sage/icon", "PUT", { icon: "ph:leaf" }]]);
});

test("damaged saved icons read as none", async () => {
  localStorage.setItem(OVERRIDES, "{broken");
  localStorage.setItem(RECENT, JSON.stringify({ not: "a list" }));
  await open();
  expect(picks).toEqual({});
  expect(recent).toEqual([]);
});
