import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useAutomationOverview } from "./use-automation-overview";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Overview = { kind: "available"; runs: number } | { kind: "unavailable" };
type Read = (signal: AbortSignal) => Promise<Overview>;
type SessionCache = { current: { lastGood: Extract<Overview, { kind: "available" }> | null; latest: Overview["kind"] | null } };

let renderer: ReactTestRenderer | null = null;
let overview: ReturnType<typeof useAutomationOverview<Overview>>;
const emptyCache = (): SessionCache => ({ current: { lastGood: null, latest: null } });
const good = (runs: number): Overview => ({ kind: "available", runs });

const mount = (read: Read | null, cache: SessionCache) => act(async () => {
  const Probe = () => { overview = useAutomationOverview<Overview>(read, cache); return null; };
  renderer = create(createElement(Probe));
});
const unmount = () => act(async () => { renderer?.unmount(); renderer = null; });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00Z") });
  vi.stubGlobal("document", { hidden: false });
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("an older answer that arrives last does not replace the newer one", async () => {
  let answerFirst!: (overview: Overview) => void;
  const read = vi.fn<Read>()
    .mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }))
    .mockResolvedValueOnce(good(2));
  await mount(read, emptyCache());
  await act(async () => overview.refresh());
  await act(async () => answerFirst(good(1)));
  expect(overview.cache).toEqual({ lastGood: good(2), latest: "available" });
  expect(read.mock.calls[0]![0].aborted).toBe(true);
});

test("coming back to the page shows the last good answer while the next one loads", async () => {
  const cache = emptyCache();
  await mount(async () => good(3), cache);
  await unmount();
  await mount(() => new Promise(() => {}), cache);
  expect(overview.cache.lastGood).toEqual(good(3));
});

test("it reads again every half minute, and a failed read keeps the last good answer", async () => {
  const read = vi.fn<Read>().mockResolvedValueOnce(good(4)).mockResolvedValue({ kind: "unavailable" });
  await mount(read, emptyCache());
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(read).toHaveBeenCalledTimes(2);
  expect(overview.cache).toEqual({ lastGood: good(4), latest: "unavailable" });
  expect(overview.now).toBe(Date.parse("2026-01-01T12:00:30Z"));
});

test("leaving the page stops the read in progress and the next ones", async () => {
  const cache = emptyCache();
  let answer!: (overview: Overview) => void;
  const read = vi.fn<Read>(() => new Promise((resolve) => { answer = resolve; }));
  await mount(read, cache);
  await unmount();
  await act(async () => { answer(good(5)); await vi.advanceTimersByTimeAsync(60_000); });
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]![0].aborted).toBe(true);
  expect(cache.current.lastGood).toBeNull();
});
