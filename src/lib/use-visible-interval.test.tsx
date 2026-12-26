import { createElement } from "react";
// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useVisibleInterval } from "./use-visible-interval";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
let hidden = false;
let listeners: Set<() => void>;

function dispatchVisibility(nextHidden: boolean) {
  hidden = nextHidden;
  for (const fn of listeners) fn();
}

function Harness({ cb, ms, enabled = true }: { cb: () => void; ms: number; enabled?: boolean }) {
  useVisibleInterval(cb, ms, enabled);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  listeners = new Set();
  vi.stubGlobal("document", {
    get hidden() {
      return hidden;
    },
    addEventListener(event: string, fn: () => void) {
      if (event === "visibilitychange") listeners.add(fn);
    },
    removeEventListener(event: string, fn: () => void) {
      if (event === "visibilitychange") listeners.delete(fn);
    },
  });
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("ticks while visible, pauses completely when hidden, and catches up on return", async () => {
  const tick = vi.fn();
  await act(async () => {
    renderer = create(createElement(Harness, { cb: tick, ms: 1000, enabled: true }));
  });

  await act(async () => { vi.advanceTimersByTime(2500); });
  expect(tick).toHaveBeenCalledTimes(2);

  // Hide document — timer is cleared completely (0 active timers, 0 ticks).
  await act(async () => { dispatchVisibility(true); });
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => { vi.advanceTimersByTime(10_000); });
  expect(tick).toHaveBeenCalledTimes(2);

  // Return to visible — immediate catch-up tick + interval resumed.
  await act(async () => { dispatchVisibility(false); });
  expect(tick).toHaveBeenCalledTimes(3);
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(tick).toHaveBeenCalledTimes(4);
});

test("starts paused when mounted into a hidden document and stops when disabled", async () => {
  hidden = true;
  const tick = vi.fn();
  await act(async () => {
    renderer = create(createElement(Harness, { cb: tick, ms: 500, enabled: true }));
  });

  expect(vi.getTimerCount()).toBe(0);
  await act(async () => { vi.advanceTimersByTime(5000); });
  expect(tick).toHaveBeenCalledTimes(0);

  await act(async () => { dispatchVisibility(false); });
  expect(tick).toHaveBeenCalledTimes(1);

  await act(async () => {
    renderer!.update(createElement(Harness, { cb: tick, ms: 500, enabled: false }));
  });
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => { vi.advanceTimersByTime(5000); });
  expect(tick).toHaveBeenCalledTimes(1);
});
