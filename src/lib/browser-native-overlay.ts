export const NATIVE_WEBVIEW_COVER_SELECTOR =
  '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [data-native-webview-cover="true"]';
const FLOATING_NOTICES = ".shell-notice-overlay .workspace-notice-surface";
export const BROWSER_RECONCILE_INTERVAL_MS = 100;
export const BROWSER_MOTION_WINDOW_MS = 400;
export const WEBVIEW_OFFSCREEN = -10000;

const BROWSER_RECONCILE_METRICS_KEY = "__CAVE_BROWSER_RECONCILE_METRICS__";

type BrowserReconcileMetrics = {
  count: number;
  totalDurationMs: number;
  lastDurationMs: number;
  startedAt: number;
};

export type NativeBrowserBounds = {
  x: number;
  y: number;
  w: number;
  h: number;
};

/**
 * Translate CSS-pixel DOM geometry into the physical coordinate space used by
 * Tauri child WebViews. A child WebView is a sibling native surface, so it
 * does not inherit the main renderer's CSS pixel conversion on Windows or
 * Linux HiDPI displays.
 */
export function nativeBrowserBounds(
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  offscreen = false,
  devicePixelRatio = window.devicePixelRatio,
): NativeBrowserBounds {
  const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
    ? devicePixelRatio
    : 1;
  const left = Math.round(rect.left * scale);
  const top = Math.round(rect.top * scale);
  const right = Math.round((rect.left + rect.width) * scale);
  const bottom = Math.round((rect.top + rect.height) * scale);
  return {
    x: offscreen ? WEBVIEW_OFFSCREEN : left,
    y: offscreen ? WEBVIEW_OFFSCREEN : top,
    w: right - left,
    h: bottom - top,
  };
}

const NOTICE_GAP = 8;
const SMALLEST_PAGE = 200;

/**
 * Where the page can show without covering a floating notice. The page ends
 * above a notice at its foot and starts below one at its head. When too little
 * would be left, this is the whole rectangle, and `surfaceIsCovered` hides it.
 */
export function pageRectBesideNotices(rect: DOMRect, documentRef: Document = document): Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height"> {
  let { top, bottom } = rect;
  for (const notice of documentRef.querySelectorAll(FLOATING_NOTICES)) {
    const box = notice.getBoundingClientRect();
    if (!box.width || !box.height || box.left >= rect.right || box.right <= rect.left || box.top >= bottom || box.bottom <= top) continue;
    if (box.top + box.bottom > rect.top + rect.bottom) bottom = box.top - NOTICE_GAP;
    else top = box.bottom + NOTICE_GAP;
  }
  const { left, right, width } = rect;
  return bottom - top < SMALLEST_PAGE ? { left, right, width, top: rect.top, bottom: rect.bottom, height: rect.height } : { left, right, width, top, bottom, height: bottom - top };
}

/** Native webviews paint above DOM: yield whenever a dialog or real overlay covers the target. */
export function surfaceIsCovered(surface: HTMLElement, rect: Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height">, documentRef: Document = document): boolean {
  const overlays = documentRef.querySelectorAll(NATIVE_WEBVIEW_COVER_SELECTOR);
  for (const overlay of overlays) {
    if (overlay.getClientRects().length > 0) return true;
  }
  // Floating shell notices can cross the top middle of a native viewport
  // without touching any of the sampled points. Only yield the panes they cover.
  for (const notice of documentRef.querySelectorAll(FLOATING_NOTICES)) {
    const box = notice.getBoundingClientRect();
    if (box.width && box.height && box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top) return true;
  }
  const inset = 12;
  const points: Array<[number, number]> = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + inset, rect.top + inset],
    [rect.right - inset, rect.top + inset],
    [rect.left + inset, rect.bottom - inset],
    [rect.right - inset, rect.bottom - inset],
  ];
  for (const [x, y] of points) {
    const hit = documentRef.elementFromPoint(x, y);
    if (!hit || surface.contains(hit)) continue;
    if (hit.closest('[role="status"], [role="alert"], [aria-live]')) continue;
    return true;
  }
  return false;
}

/** Keep lightweight reconciliation telemetry on the host window for diagnostics. */
export function recordBrowserReconcile(durationMs: number, target: Window = window): void {
  const metricsWindow = target as Window & { [BROWSER_RECONCILE_METRICS_KEY]?: BrowserReconcileMetrics };
  const metrics = metricsWindow[BROWSER_RECONCILE_METRICS_KEY] ?? {
    count: 0,
    totalDurationMs: 0,
    lastDurationMs: 0,
    startedAt: Date.now(),
  };
  metrics.count += 1;
  metrics.totalDurationMs += durationMs;
  metrics.lastDurationMs = durationMs;
  metricsWindow[BROWSER_RECONCILE_METRICS_KEY] = metrics;
}

export function nodeContainsNativeWebviewCover(node: Node): boolean {
  return node instanceof Element && (
    node.matches(NATIVE_WEBVIEW_COVER_SELECTOR) ||
    node.querySelector(NATIVE_WEBVIEW_COVER_SELECTOR) !== null
  );
}
