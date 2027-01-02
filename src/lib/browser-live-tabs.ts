import type { TauriBrowserBridge } from "./browser-native-bridge";

/**
 * What each native tab is showing right now.
 *
 * The web views outlive the Browser surface: leaving it only hides them. This
 * remembers, by tab label, the address each one is on, so coming back to a tab
 * shows the page that is already there and does not load it again. It lasts as
 * long as the document. After a reload of Cave every tab counts as unknown and
 * loads once.
 */
const live = new Map<string, string>();
/** What that page is called, so its tab can be named again without a load. */
const titles = new Map<string, string>();
/**
 * Tabs showing a link that was opened for one visit, and where it led. Such a
 * tab stays saved as it was before the visit.
 */
const visits = new Map<string, string>();
/** Tabs a file is coming from, and what to do with a closed one afterwards. */
const downloading = new Set<string>();
const closing = new Map<string, () => void>();
let following: Promise<unknown> | null = null;

export const liveBrowserTabUrl = (label: string): string | undefined => live.get(label);

/** Cave asked this tab to open an address, or the tab reported being on one. */
export function setLiveBrowserTabUrl(label: string, url: string): void {
  if (live.get(label) !== url) titles.delete(label);
  live.set(label, url);
}

export const liveBrowserTabTitle = (label: string): string | undefined => titles.get(label);

export function setLiveBrowserTabTitle(label: string, title: string): void {
  titles.set(label, title);
}

export const browserTabVisit = (label: string): string | undefined => visits.get(label);

export function setBrowserTabVisit(label: string, url: string): void {
  visits.set(label, url);
}

/** The person moved on, so this is the tab's own page now. */
export function endBrowserTabVisit(label: string): void {
  visits.delete(label);
}

/** The tab was closed, or its page is gone. */
export function forgetLiveBrowserTab(label: string): void {
  live.delete(label);
  titles.delete(label);
}

function downloadEnded(label: string): void {
  downloading.delete(label);
  closing.get(label)?.();
  closing.delete(label);
}

/**
 * Close a tab that was opened only for a file. Its web view is what says that
 * the file is done, so it stays, hidden, until then.
 */
export function closeAfterDownload(label: string, close: () => void): void {
  if (downloading.has(label)) closing.set(label, close);
  else close();
}

/** Follow every tab, including those that move while the Browser isn't on screen. */
export function followLiveBrowserTabs(bridge: TauriBrowserBridge): void {
  following ??= Promise.all([
    bridge.listen<{ label: string; url: string; sequence: number }>("browser:page-load", ({ payload }) => {
      if (payload.sequence > 0 && live.has(payload.label)) setLiveBrowserTabUrl(payload.label, payload.url);
    }),
    // Its page is gone, so the tab loads again when someone returns to it.
    bridge.listen<{ label: string; reason: string }>("browser:failed", ({ payload }) => {
      if (payload.reason !== "crashed") return;
      forgetLiveBrowserTab(payload.label);
      downloadEnded(payload.label);
    }),
    bridge.listen<{ label: string; step: string }>("browser:download", ({ payload }) => {
      if (payload.step === "started") downloading.add(payload.label);
      else downloadEnded(payload.label);
    }),
  ]).catch(() => { following = null; });
}
