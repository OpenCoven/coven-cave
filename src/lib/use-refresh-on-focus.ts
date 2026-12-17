"use client";

import { useEffect, useRef } from "react";
import { isTauri } from "@/lib/tauri-platform";

/** Pure throttle gate — exported for testing. */
export function shouldRefresh(lastMs: number, nowMs: number, minIntervalMs: number): boolean {
  return nowMs - lastMs >= minIntervalMs;
}

/** Run a best-effort background refresh without leaking sync or async failures. */
export function runRefreshSafely(refresh: () => void | Promise<void>): void {
  try {
    const result = refresh();
    if (result && typeof result.catch === "function") {
      void result.catch(() => {
        /* A later poll or focus event will retry the background refresh. */
      });
    }
  } catch {
    /* A later poll or focus event will retry the background refresh. */
  }
}

/**
 * Call a Tauri unlisten fn without letting it throw — exported for testing.
 * Tauri's internal `unregisterListener` reads `listeners[eventId].handlerId`
 * and throws a TypeError when the registry entry is already gone (HMR module
 * reload or webview navigation resets the injected event map before our
 * stored unlisten runs). Deregistering an already-gone listener is a no-op,
 * so swallow it. The v2 unlisten fn is `async` despite its `() => void`
 * typing, so the throw arrives as a rejected promise — a sync try/catch
 * alone misses it and it surfaces as an unhandled rejection.
 */
export function safeUnlisten(un: (() => void) | undefined): void {
  try {
    const result = un?.() as unknown;
    if (
      result &&
      typeof (result as PromiseLike<unknown>).then === "function" &&
      typeof (result as Promise<unknown>).catch === "function"
    ) {
      void (result as Promise<unknown>).catch(() => {
        /* listener registry already torn down — nothing left to unregister */
      });
    }
  } catch {
    /* listener registry already torn down — nothing left to unregister */
  }
}

/**
 * Re-run `refresh` whenever the app regains the foreground, so a surface that
 * only fetches on mount doesn't sit on stale data after the user switches away
 * and back — or after the daemon changes data while the window was unfocused.
 *
 * Wires every available foreground signal so it works in both the browser and
 * the installed desktop app:
 *   - `window` "focus" + `document` "visibilitychange" — browser tabs and most
 *     webviews.
 *   - Tauri `tauri://focus` — the desktop window manager does NOT reliably emit
 *     the web events when you switch between OS windows, so the native focus
 *     event is the dependable signal in the Tauri build. This is the actual fix
 *     for "stale data after an action in the installed app".
 *
 * Calls are throttled (default 1.5s) so a focus/blur flurry, or one regain that
 * fires on several channels at once, only refetches a single time. The initial
 * mount load is the caller's job — this hook only fires on RE-focus.
 */
type FocusListener = () => void;
type FocusHub = {
  listeners: Set<FocusListener>;
  detach: () => void;
};
const focusHubsByWindow = new WeakMap<object, FocusHub>();

/** Exported for testing; callers use {@link useRefreshOnFocus}. */
export function subscribeFocusHub(listener: FocusListener): () => void {
  if (typeof window === "undefined") return () => {};
  const win = window;
  const doc = typeof document !== "undefined" ? document : null;
  let hub = focusHubsByWindow.get(win);
  if (!hub) {
    let disposed = false;
    const listeners = new Set<FocusListener>();
    // Deliver on the next task, after the event's own listeners (issue 7148).
    // This one listener is added when the first caller mounts, so it would
    // otherwise run before the visibilitychange handler of a surface mounted
    // later. The Coding Desk forces a read in that handler and joins it from
    // its poll; going first, the poll's read queued the forced one behind it.
    // A focus and a visibility change in the same moment deliver once.
    let pending: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (pending !== null) return;
      pending = setTimeout(() => {
        pending = null;
        for (const fn of [...listeners]) fn();
      }, 0);
    };
    const onVisible = () => {
      if (doc && doc.visibilityState === "visible") run();
    };
    window.addEventListener("focus", run);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }

    let unlisten: (() => void) | undefined;
    if (isTauri()) {
      void (async () => {
        try {
          const { getCurrentWindow } = await import("@tauri-apps/api/window");
          const un = await getCurrentWindow().listen("tauri://focus", () => run());
          if (disposed) safeUnlisten(un);
          else unlisten = un;
        } catch {
          /* Tauri window API unavailable — the web listeners still cover most cases. */
        }
      })();
    }

    hub = {
      listeners,
      detach: () => {
        disposed = true;
        if (pending !== null) clearTimeout(pending);
        pending = null;
        win.removeEventListener("focus", run);
        doc?.removeEventListener("visibilitychange", onVisible);
        safeUnlisten(unlisten);
      },
    };
    focusHubsByWindow.set(win, hub);
  }
  hub.listeners.add(listener);
  const currentHub = hub;
  return () => {
    currentHub.listeners.delete(listener);
    if (currentHub.listeners.size === 0) {
      if (focusHubsByWindow.get(win) === currentHub) {
        focusHubsByWindow.delete(win);
      }
      currentHub.detach();
    }
  };
}

export function useRefreshOnFocus(
  refresh: () => void | Promise<void>,
  opts?: { minIntervalMs?: number; enabled?: boolean },
): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const lastRef = useRef(0);
  const minIntervalMs = opts?.minIntervalMs ?? 1500;
  const enabled = opts?.enabled ?? true;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const onFocusSignal = () => {
      const now = Date.now();
      if (!shouldRefresh(lastRef.current, now, minIntervalMs)) return;
      lastRef.current = now;
      runRefreshSafely(refreshRef.current);
    };
    return subscribeFocusHub(onFocusSignal);
  }, [enabled, minIntervalMs]);
}
