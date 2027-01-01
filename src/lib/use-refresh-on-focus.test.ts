import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { runRefreshSafely, shouldRefresh, safeUnlisten, useRefreshOnFocus } from "./use-refresh-on-focus.ts";

// ── shouldRefresh: throttle gate ──
assert.equal(shouldRefresh(0, 1500, 1500), true, "fires once the interval has elapsed");
assert.equal(shouldRefresh(0, 1499, 1500), false, "suppressed inside the interval");
assert.equal(shouldRefresh(1000, 3000, 1500), true, "fires when enough time has passed since last");
assert.equal(shouldRefresh(1000, 1200, 1500), false, "suppressed for a rapid re-focus flurry");

// Background refreshes are best-effort. A transient server outage must not
// turn their rejected promise into a Next runtime-error overlay.
const src = readFileSync(new URL("./use-refresh-on-focus.ts", import.meta.url), "utf8");
assert.match(
  src,
  /export function runRefreshSafely\(refresh: \(\) => void \| Promise<void>\): void/,
  "exports one shared guard for sync and async background refresh failures",
);
assert.match(
  src,
  /runRefreshSafely\(refreshRef\.current\)/,
  "focus-triggered refreshes use the rejection guard",
);
assert.doesNotMatch(src, /void refreshRef\.current\(\)/, "no focus refresh promise is discarded unhandled");

{
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    runRefreshSafely(async () => { throw new TypeError("Failed to fetch"); });
    assert.doesNotThrow(() => runRefreshSafely(() => { throw new TypeError("sync poll failure"); }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, [], "does not emit rejected async background refreshes");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
}

// ── safeUnlisten: never throws into React cleanup ──
let called = 0;
safeUnlisten(() => { called++; });
assert.equal(called, 1, "invokes the unlisten fn");
safeUnlisten(undefined); // no-op, no crash
assert.doesNotThrow(
  () => safeUnlisten(() => { throw new TypeError("undefined is not an object (evaluating 'listeners[eventId].handlerId')"); }),
  "swallows Tauri unregisterListener throwing on a stale listener registry (HMR/webview reload)",
);

// Tauri v2's unlisten is an async fn typed `() => void` — a stale-registry
// TypeError arrives as a rejected promise, which must be swallowed too or it
// becomes an unhandled rejection (Next dev overlay error).
{
  let unhandled: unknown;
  const onUnhandled = (reason: unknown) => { unhandled = reason; };
  process.on("unhandledRejection", onUnhandled);
  safeUnlisten((async () => {
    throw new TypeError("undefined is not an object (evaluating 'listeners[eventId].handlerId')");
  }) as unknown as () => void);
  await new Promise((resolve) => setImmediate(resolve));
  process.off("unhandledRejection", onUnhandled);
  assert.equal(unhandled, undefined, "swallows the async rejection from Tauri v2's async unlisten fn");
}

// ── Each caller's web listeners keep their place (issue 7148) ──
// A surface that reads in its own visibilitychange handler, then joins that
// read from its focus refresh, needs its handler to run first. One shared
// listener, added by an earlier caller, ran every refresh ahead of it.
{
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Object.assign(globalThis, { window: win, document: doc });
  const order: string[] = [];
  function Caller({ name }: { name: string }) {
    useRefreshOnFocus(() => { order.push(name); });
    return null;
  }
  let earlier!: ReactTestRenderer;
  let later!: ReactTestRenderer;
  try {
    await act(async () => { earlier = create(createElement(Caller, { name: "earlier refresh" })); });
    // The later surface adds its own handler, then mounts its focus refresh.
    doc.addEventListener("visibilitychange", () => order.push("own handler"));
    await act(async () => { later = create(createElement(Caller, { name: "later refresh" })); });
    doc.dispatchEvent(new Event("visibilitychange"));
    assert.deepEqual(
      order,
      ["earlier refresh", "own handler", "later refresh"],
      "each caller's refresh runs in the place its listener was added",
    );

    order.length = 0;
    await act(async () => { later.unmount(); earlier.unmount(); });
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("focus"));
    assert.deepEqual(order, ["own handler"], "unmounted callers leave no listener behind");
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
}

// ── source wiring: all three foreground signals + Tauri focus ──
assert.match(src, /window\.addEventListener\("focus", run\)/, "wires window focus");
assert.match(src, /document\.addEventListener\("visibilitychange", onVisible\)/, "wires visibilitychange");
assert.match(
  src,
  /getCurrentWindow\(\)\.listen\("tauri:\/\/focus"/,
  "wires the Tauri native focus event (the desktop fix)",
);
assert.doesNotMatch(
  src,
  /\.onFocusChanged\(/,
  "must not call onFocusChanged: its composite sync unlisten discards the inner async _unlisten rejections, which surface as an uncatchable 'listeners[eventId].handlerId' TypeError after an HMR/webview registry reset",
);
assert.match(src, /if \(isTauri\(\)\)/, "the Tauri path is guarded behind isTauri()");
assert.match(src, /removeEventListener\("focus", run\)[\s\S]*?removeEventListener\("visibilitychange"/, "cleans up the web listeners");
assert.match(src, /if \(disposed\) safeUnlisten\(un\);/, "late-resolving listen is torn down via the guard");
assert.match(src, /safeUnlisten\(unlisten\);/, "effect cleanup unlistens via the guard, not a bare call");
assert.doesNotMatch(src, /\bunlisten\?\.\(\)|\bun\(\)/, "no unguarded unlisten calls remain");

console.log("use-refresh-on-focus.test.ts: ok");
