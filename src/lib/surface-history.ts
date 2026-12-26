/**
 * This window's navigation history, connected to the browser.
 *
 * `navigation-history.ts` holds the rules and `docs/navigation-history.md` the
 * reasons. Components use the hooks in `use-surface-history.ts`; the calls here
 * are for the workspace, the route tracker and the arrows.
 */
import { stampHistoryEntry } from "@/lib/history-url";
import { createNavigationHistory, type NavigationDirection, type NavigationLevel } from "@/lib/navigation-history";

const STORAGE_KEY = "cave:navigation-history:v1";
const ENTRY_KEY = "caveEntry";

function createWindowHistory() {
  return createNavigationHistory({
    now: () => Date.now(),
    // Component tests run without a document, or with part of one.
    browser: {
      read: () => {
        const at = (globalThis.window?.history?.state as Record<string, unknown> | null | undefined)?.[ENTRY_KEY];
        return Number.isInteger(at) ? (at as number) : null;
      },
      stamp: (entry) => stampHistoryEntry({ [ENTRY_KEY]: entry }),
      go: (delta) => window.history.go(delta),
      push: (path) => window.location.assign(path),
      path: () => globalThis.window?.location?.pathname ?? "/",
      length: () => window.history.length,
      reloaded: () => {
        const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
        return load?.type === "reload";
      },
    },
    // Session storage is per window and ends with it. Private modes can refuse
    // it; the history then lasts as long as the document.
    store: {
      read: () => {
        try {
          return window.sessionStorage.getItem(STORAGE_KEY);
        } catch {
          return null;
        }
      },
      write: (value) => {
        try {
          window.sessionStorage.setItem(STORAGE_KEY, value);
        } catch {
          // In memory only.
        }
      },
    },
  });
}

let history = createWindowHistory();

/** The window's history. Call it from effects and handlers, never in render. */
export const navigationHistory = () => history;

export const canMoveSurfaceHistory = (direction: NavigationDirection) => history.canMove(direction);
export const moveSurfaceHistory = (direction: NavigationDirection) => history.move(direction);
export const subscribeSurfaceHistory = (listener: () => void) => history.subscribe(listener);
export const recordSurfaceHistory = (id: string, prev: unknown, next: unknown, coalesceMs = 0) =>
  history.record(id, prev, next, coalesceMs);
export const registerSurfaceHistoryLevel = (level: NavigationLevel) => history.registerLevel(level).unregister;

/** Test seam: a window that has been nowhere. Subscribers do not carry over. */
export function resetSurfaceHistoryForTest() {
  history = createWindowHistory();
}
