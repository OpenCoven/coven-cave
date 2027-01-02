export const HOME_URL = "https://opencoven.ai";
export const DOCS_URL = "https://docs.opencoven.ai";

const PINNED_STORAGE_KEY = "cave.browser.pinnedTabs.v1";
const RAIL_PINNED_STORAGE_KEY = "cave.browser.railPinned.v1";

export type BrowserTab = { id: string; url: string; title: string; pinned: boolean; kind: "pinned" | "home" | "transient" };

export const HOME_TAB: BrowserTab = { id: "browser-start", url: HOME_URL, title: "OpenCoven", pinned: false, kind: "home" };

/**
 * Restored registry state is only valid when its tab still exists in the
 * pinned-tab model. A removed tab must not apply its old address to whichever
 * tab happens to be first.
 */

export function resolveRestoredBrowserNavigation(
  tabs: BrowserTab[],
  storedActiveTabId: string,
  storedAddress: string,
): { activeTabId: string; address: string; restoredTabExists: boolean } {
  const restoredTab = tabs.find((tab) => tab.id === storedActiveTabId);
  if (restoredTab && restoredTab.kind !== "home") {
    return {
      activeTabId: restoredTab.id,
      address: storedAddress || restoredTab.url,
      restoredTabExists: true,
    };
  }
  const fallback = tabs[0];
  return {
    activeTabId: fallback?.id ?? HOME_TAB.id,
    address: fallback?.url ?? HOME_URL,
    restoredTabExists: false,
  };
}

export function normalizeBrowserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return HOME_URL;
  let candidate = trimmed;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(trimmed)) candidate = `http://${trimmed}`;
  else if (/^[a-z0-9-]+\.[a-z]{2,}/i.test(trimmed) && !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) candidate = `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
  } catch { /* fall through to search */ }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function isThisComputer(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, "");
  return name === "localhost" || name.endsWith(".localhost") || name === "0.0.0.0"
    || /^127(?:\.\d+){3}$/.test(name) || name === "[::1]" || name === "[::]" || /^\[::ffff:(?:7f|0:0\])/.test(name);
}

/**
 * Whether an address is Cave itself. A page must never sit inside Cave's own
 * interface, so the Browser refuses these. The desktop app checks again in Rust
 * for moves a page starts itself.
 */
export function isCaveAddress(raw: string, here: Pick<Location, "origin" | "hostname" | "port"> = window.location): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.origin === here.origin) return true;
  return url.port === here.port && isThisComputer(url.hostname) && isThisComputer(here.hostname);
}

/** What the Browser says when it refuses to leave the page it is on. */
export const BROWSER_REFUSALS = {
  cave: "The Browser can't open Cave itself, so it stayed on this page.",
  "not-web": "That link opens an app or a file, not a web page, so the Browser stayed here.",
} as const;

/** Why a page isn't on screen. The names come from `browser_failures.rs`. */
export type BrowserFailureReason =
  | "offline" | "not-found" | "no-answer" | "too-slow" | "not-private" | "not-secure" | "crashed" | "other";

export const browserHost = (url: string): string => {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return "this page"; }
};

/** What happened, and the one thing to do about it. */
export function browserFailureCopy(reason: BrowserFailureReason, url: string): { headline: string; detail: string; action: "retry" | "reload" | "external" } {
  const host = browserHost(url);
  switch (reason) {
    case "offline": return { headline: "You're offline", detail: "Connect to the internet, then try again.", action: "retry" };
    case "not-found": return { headline: `Couldn't find ${host}`, detail: "Check the address for a typo, then try again.", action: "retry" };
    case "no-answer": return { headline: `${host} isn't answering`, detail: "The site may be down, or not running yet.", action: "retry" };
    case "too-slow": return { headline: `${host} took too long to answer`, detail: "The site may be busy.", action: "retry" };
    case "not-private": return { headline: `The connection to ${host} isn't private`, detail: "Its security certificate couldn't be checked, so the page wasn't opened.", action: "retry" };
    case "not-secure": return { headline: `${host} doesn't use a secure connection`, detail: "Cave only opens secure pages from the web.", action: "external" };
    case "crashed": return { headline: "This page stopped working", detail: "Reload it to carry on. Anything you typed into it is gone.", action: "reload" };
    default: return { headline: `Couldn't open ${host}`, detail: "Something went wrong while the page was loading.", action: "retry" };
  }
}

export function browserTabTitle(url: string, title: string): string {
  if (title && title !== url) return title.slice(0, 22);
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "localhost") return `localhost:${parsed.port || "80"}`;
    return parsed.hostname.replace(/^www\./, "").slice(0, 18);
  } catch { return url.slice(0, 18); }
}

export function defaultPinnedTabs(): BrowserTab[] {
  return [HOME_TAB];
}

export function loadPinnedTabs(): BrowserTab[] {
  if (typeof window === "undefined") return defaultPinnedTabs();
  try {
    const raw = window.localStorage.getItem(PINNED_STORAGE_KEY);
    if (raw) {
      const stored: unknown = JSON.parse(raw);
      const legacySites: Record<string, string> = {
        home: HOME_URL, "opencoven-docs": DOCS_URL,
        "opencoven-feedback": "https://feedback.opencoven.ai", github: "https://github.com/OpenCoven",
      };
      const restored = Array.isArray(stored) ? stored.filter((tab): tab is BrowserTab =>
        tab?.kind === "pinned" && typeof tab.id === "string" && typeof tab.url === "string" &&
        legacySites[tab.id] !== tab.url.replace(/\/$/, "")) : [];
      if (restored.length) return restored;
    }
  } catch { /* ignore malformed persisted state */ }
  return defaultPinnedTabs();
}

export function savePinnedTabs(tabs: BrowserTab[]) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(tabs.filter(tab => tab.kind === "pinned"))); } catch { /* best effort */ }
}

export function loadRailPinned(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(RAIL_PINNED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveRailPinned(pinned: boolean) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(RAIL_PINNED_STORAGE_KEY, pinned ? "1" : "0"); } catch { /* best effort */ }
}
