"use client";

import React, { useEffect, useRef, useState, useCallback, useImperativeHandle } from "react";
import "@/styles/browser-page.css";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@/components/ui/button";
import { Icon } from "@/lib/icon";
import { isMacDesktopShell, useTauriPlatform } from "@/lib/tauri-platform";
import { withNativeBrowserSequence } from "@/lib/native-browser-lifecycle";
import {
  deactivateNativeBrowserTabs,
  loadTauriBrowserBridge,
  type TauriBrowserBridge,
} from "@/lib/browser-native-bridge";
import {
  BROWSER_MOTION_WINDOW_MS,
  BROWSER_RECONCILE_INTERVAL_MS,
  nodeContainsNativeWebviewCover,
  nativeBrowserBounds,
  recordBrowserReconcile,
  pageRectBesideNotices,
  surfaceIsCovered,
} from "@/lib/browser-native-overlay";
import {
  createExpectedBrowserNavigation,
  decideBrowserNavigationEvent,
  type BrowserNavigationRequest,
  type ExpectedBrowserNavigation,
} from "@/lib/browser-navigation-queue";
import {
  browserTabVisit, closeAfterDownload, endBrowserTabVisit, followLiveBrowserTabs, forgetLiveBrowserTab,
  liveBrowserTabTitle, liveBrowserTabUrl, setBrowserTabVisit, setLiveBrowserTabTitle, setLiveBrowserTabUrl,
} from "@/lib/browser-live-tabs";
import { navigationHistory } from "@/lib/surface-history";
import { BrowserBar, type AskAbout, type BrowserBarHandle } from "./browser-bar";
import { askAboutPageDraft, pageAsSource, pagePictureDraft } from "./browser-share";
import { chatOnScreen, sendToChat } from "@/lib/chat-additions";
import {
  BROWSER_REFUSALS,
  DOCS_URL,
  HOME_URL,
  HOME_TAB,
  browserFailureCopy,
  browserHost,
  browserTabTitle,
  isCaveAddress,
  loadPinnedTabs,
  normalizeBrowserUrl,
  resolveRestoredBrowserNavigation,
  savePinnedTabs,
  type BrowserFailureReason,
  type BrowserTab,
} from "./browser-tab-state";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";

export type { BrowserTab } from "./browser-tab-state";

const browserSites = [
  { name: "OpenCoven", title: "OpenCoven home", icon: "ph:house", url: HOME_URL },
  { name: "OpenCoven on GitHub", title: "OpenCoven on GitHub", icon: "ph:github-logo", url: "https://github.com/OpenCoven", external: "GitHub" },
  { name: "OpenCoven docs", title: "OpenCoven docs", icon: "ph:book-open", url: DOCS_URL },
  { name: "OpenCoven on Discord", title: "OpenCoven on Discord", icon: "ph:discord-logo", url: "https://discord.gg/OpenCoven", external: "Discord" },
  { name: "OpenCoven on X", title: "OpenCoven on X", icon: "ph:x-logo-bold", url: "https://x.com/OpenCvn", external: "X" },
] as const;


// Browser pane — uses Tauri's child WebviewBuilder under the hood. A real
// Chromium webview is overlaid on top of the placeholder <div> below; we
// track the div's viewport-relative bounds with a ResizeObserver and call
// `browser_set_bounds` so the overlay stays aligned during resize, scroll,
// or layout changes.
//
// In `next dev` outside Tauri there's no webview — we render a fallback iframe.
//
// Tab design:
// - Pinned tabs persisted in localStorage (user-customizable)
// - Each tab uses a separate native webview label: `<paneLabel>-tab-<id>`

const NATIVE_BROWSER_LABEL_PREFIX = "cave-browser-";

/** One web page in a tab's own list. The number stands for it in the history. */
type TabPage = { id: number; url: string };
type TabPages = { stack: TabPage[]; idx: number };
/** The history level for the web page on screen. */
const BROWSER_PAGE_LEVEL = "browser:page";
// Numbers start from the clock, so one stored before a reload never names a
// page opened after it.
let lastPageId = Date.now();
const tabPage = (url: string): TabPage => ({ id: ++lastPageId, url });
// Kept by pane for the life of the document, so Back can return to a web page
// after the Browser was left.
const pagesByPane = new Map<string, Record<string, TabPages>>();
function tabPagesFor(label: string): Record<string, TabPages> {
  const known = pagesByPane.get(label) ?? {};
  pagesByPane.set(label, known);
  return known;
}
type BrowserDownload = { label: string; url: string; name: string; path: string | null; step: "started" | "saved" | "failed" };
/** How long a site may stay silent before the Browser says it is waiting. */
const SLOW_PAGE_MS = 10_000;
const pageKey = (tabId: string, pages: TabPages) => `${tabId}:${pages.stack[pages.idx].id}`;

// ── Native-overlay occlusion ─────────────────────────────────────────
// The embedded browser webview is an OS-level layer painted ABOVE the entire
// DOM — no z-index puts onboarding, modals, or the command palette over it.
// Detect "something renders above the pane" two ways and yield the native
// layer while it holds:
//   1. any visible dialog anywhere (role=dialog / aria-modal — the shared
//      Modal, onboarding, ⌘K palette, quick chat, lightboxes), and
//   2. point-sampling the pane rect — when the top hit-test element at the
//      center or an inset corner isn't inside the pane, a non-dialog overlay
//      (drag-to-split drop targets, custom covers) sits over it. Transient
//      live regions (toasts) are ignored so a corner toast doesn't blank the
//      page.
export type BrowserPaneHandle = {
  navigateTo: (url: string) => void;
};

// The imperative handle rides a regular `handleRef` prop (not an element ref):
// BrowserPane loads through next/dynamic (lazy-surfaces), whose wrapper does
// not forward element refs — a plain prop crosses the boundary losslessly.
export function BrowserPane({ label = "default", active = true, handleRef, navigationRequest = null, onNavigationConsumed, onOpenDedicated }: { label?: string; active?: boolean; handleRef?: React.Ref<BrowserPaneHandle>; navigationRequest?: BrowserNavigationRequest | null; onOpenDedicated?: (url: string) => void; onNavigationConsumed?: (request: BrowserNavigationRequest) => void }) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const [bridge, setBridge] = useState<TauriBrowserBridge | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const platform = useTauriPlatform();
  const nativeBrowserAvailable = platform === "desktop";
  useEffect(() => {
    // browser_* Rust commands are cfg(desktop)-gated. On Tauri-mobile
    // (iOS / Android) and in the browser, the embedded webview path
    // isn't reachable — drop to the iframe fallback that's already
    // rendered when `unavailable` is true.
    if (platform === "ios" || platform === "android" || platform === "browser") {
      setUnavailable(true);
    }
  }, [platform]);

  // Tab state
  // A tab may have moved while the Browser was off screen.
  const [tabs, setTabs] = useState<BrowserTab[]>(() => loadPinnedTabs().map((tab) => (
    tab.kind === "home" ? tab : { ...tab, url: liveBrowserTabUrl(`${NATIVE_BROWSER_LABEL_PREFIX}${label}-tab-${tab.id}`) ?? tab.url }
  )));
  const [storedActiveTabId, setStoredActiveTabId, preferencesHydrated] = useSurfacePreference(surfacePreferenceSpecs.browser.activeTabId);
  const [storedAddress, setStoredAddress] = useSurfacePreference(surfacePreferenceSpecs.browser.address);
  const [activeTabId, setActiveTabId] = useState<string>(() => loadPinnedTabs()[0]?.id ?? HOME_TAB.id);
  const [loading, setLoading] = useState(false);
  // Asked for, with nothing on screen from it yet.
  const [waiting, setWaiting] = useState(false);
  const [failures, setFailures] = useState<Record<string, { url: string; reason: BrowserFailureReason }>>({});
  const failuresRef = useRef(failures);
  failuresRef.current = failures;
  const clearFailure = useCallback((id: string) => setFailures((all) => {
    if (!all[id]) return all;
    const { [id]: _cleared, ...rest } = all;
    return rest;
  }), []);
  // One line under the bar about the page on screen. It goes when the page does.
  const [notice, setNotice] = useState<string | null>(null);
  // A download outlives the page it came from, so it has its own line.
  const [download, setDownload] = useState<BrowserDownload | null>(null);
  const [saved, setSaved] = useState<{ project: { id: string; name: string }; sourceId: string } | null>(null);
  const [addressBar, setAddressBar] = useState<string>("");
  // A link was opened for one visit before the saved tab came back.
  const visitedFirstRef = useRef(false);
  // Save every move, except a link opened for one visit: that tab is saved
  // as it was before it.
  const savedTabsRef = useRef<BrowserTab[] | null>(null);
  savedTabsRef.current ??= loadPinnedTabs();
  const isVisit = useCallback((tabId: string, url: string) => browserTabVisit(`${NATIVE_BROWSER_LABEL_PREFIX}${label}-tab-${tabId}`) === url, [label]);
  useEffect(() => {
    const before = savedTabsRef.current ?? [];
    savedTabsRef.current = tabs.map((tab) => !isVisit(tab.id, tab.url) ? tab
      : before.find((saved) => saved.id === tab.id) ?? tab);
    savePinnedTabs(savedTabsRef.current);
  }, [tabs, isVisit]);
  const selectActiveTab = useCallback((id: string) => {
    setActiveTabId(id);
    setStoredActiveTabId(id);
  }, [setStoredActiveTabId]);
  const commitAddress = useCallback((url: string) => {
    setAddressBar(url);
    setStoredAddress(url);
  }, [setStoredAddress]);
  // A visit shows its own address, but the tab reopens where it was before.
  const showAddress = useCallback((tabId: string, url: string) => {
    if (!isVisit(tabId, url)) return commitAddress(url);
    setAddressBar(url);
    const before = savedTabsRef.current?.find((saved) => saved.id === tabId);
    if (before) setStoredAddress(before.url);
  }, [commitAddress, isVisit, setStoredAddress]);

  // Which tab is on screen isn't settled until this has run.
  const [restored, setRestored] = useState(false);
  // Pinned tabs remain their own browser-specific persistence. The registry
  // only restores which tab was active and its latest committed URL.
  useEffect(() => {
    if (!preferencesHydrated) return;
    setRestored(true);
    // A queued cross-surface URL may be consumed while the registry is still
    // hydrating. It is an explicit one-visit destination, so never replace it
    // with the saved return tab/address on that first hydrated render.
    if (visitedFirstRef.current || returnedToPageRef.current) return;
    const live = liveBrowserTabUrl(`${nativeTabLabelPrefix()}${storedActiveTabId}`);
    const restored = resolveRestoredBrowserNavigation(tabs, storedActiveTabId, live ?? storedAddress);
    setActiveTabId(restored.activeTabId);
    if (restored.restoredTabExists && restored.address) {
      setTabs((current) => current.map((tab) => tab.id === restored.activeTabId ? { ...tab, url: restored.address } : tab));
    }
    setAddressBar(restored.address);
    if (!restored.restoredTabExists) {
      setStoredActiveTabId(restored.activeTabId);
      setStoredAddress(restored.address);
    }
  // Restore once after hydration; later tab changes are deliberate user actions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferencesHydrated]);
  const [reloadKey, setReloadKey] = useState(0);
  const barRef = useRef<BrowserBarHandle | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);

  // History per-tab
  const historyRef = useRef(tabPagesFor(label));
  const expectedPageLoadRef = useRef<Record<string, ExpectedBrowserNavigation>>({});
  const pageKeyRef = useRef<string | null>(null);
  // A link opened here from another page is already one step.
  const requestedLoadRef = useRef(false);
  const returnedToPageRef = useRef(false);
  const pageOpenedRef = useRef(new Set<string>());
  // Why a tab's last move was refused. WebKit then reports a load that stopped.
  const refusedRef = useRef<Record<string, keyof typeof BROWSER_REFUSALS>>({});
  const acceptedNavigationIdRef = useRef<number | null>(null);
  const pendingNavigationRef = useRef<BrowserNavigationRequest | null>(null);
  const acknowledgePendingNavigation = useCallback((request: BrowserNavigationRequest) => {
    if (pendingNavigationRef.current?.id !== request.id) return;
    pendingNavigationRef.current = null;
    onNavigationConsumed?.(request);
  }, [onNavigationConsumed]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  // Empty in a new tab.
  const activeUrl = activeTab?.url ?? "";
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const pagePlaceRef = useRef("");
  pagePlaceRef.current = `${activeTabId} ${activeUrl}`;
  const failure = failures[activeTabId];
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setNotice(`Still waiting for ${browserHost(activeUrl)}. Reload to ask again.`), SLOW_PAGE_MS);
    return () => clearTimeout(timer);
  }, [waiting, activeUrl]);

  const externalSite = unavailable && browserSites.find((site) =>
    "external" in site && site.url === activeUrl.replace(/[?#].*$/, "").replace(/\/$/, ""),
  );
  function openInSystemBrowser() {
    const openWindow = () => window.open(activeUrl, "_blank", "noopener");
    if (bridge) void bridge.invoke("shell_open", { url: activeUrl }).catch(openWindow);
    else openWindow();
  }

  // The file is shown, never opened: a page chose it.
  function showDownload(path: string) {
    void bridge?.invoke("shell_reveal_path", { path }).then(() => setDownload(null))
      .catch(() => { setDownload(null); setNotice("That file isn't there any more. It may have been moved or deleted."); });
  }

  function tabLabel(tabId: string) {
    return `${label}-tab-${tabId}`;
  }

  function nativeTabLabelPrefix() {
    return `${NATIVE_BROWSER_LABEL_PREFIX}${label}-tab-`;
  }

  // ── Tauri bridge ──────────────────────────────────────────────────
  useEffect(() => {
    if (platform === "unknown") return;
    if (!nativeBrowserAvailable) {
      setBridge(null);
      setUnavailable(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      const b = await loadTauriBrowserBridge();
      if (cancelled) return;
      if (!b) setUnavailable(true);
      else setBridge(b);
    })();
    return () => { cancelled = true; };
  }, [nativeBrowserAvailable, platform]);

  // ── Deactivate native webviews on unmount ─────────────────────────
  // Surface routing can unmount and remount BrowserPane in rapid succession.
  // Hide its OS-level WebViews before the React surface leaves, but retain
  // them so re-entry cannot race an asynchronous close still present in
  // Tauri's WebView registry. bridge arrives asynchronously, hence the ref.
  const bridgeRef = useRef<TauriBrowserBridge | null>(null);
  bridgeRef.current = bridge;
  useEffect(() => {
    return () => {
      deactivateNativeBrowserTabs(bridgeRef.current, label);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native child webviews are OS-level layers above the React DOM. If this pane
  // is kept mounted while inactive, fail closed so stale browser layers cannot
  // cover visible controls elsewhere in the app.
  useEffect(() => {
    if (active) return;
    deactivateNativeBrowserTabs(bridge, label);
  }, [active, bridge, label]);

  // ── Page-load + title events ──────────────────────────────────────
  useEffect(() => {
    if (!bridge || !nativeBrowserAvailable) return;
    followLiveBrowserTabs(bridge);
    // If this effect is torn down (tab switch / unmount) before an async
    // bridge.listen() resolves, unlisten the moment it does — otherwise the
    // handler leaks and later fires with a stale activeTabId (duplicate
    // loading / address-bar updates for the wrong tab).
    let cancelled = false;
    let unlistenLoad: (() => void) | null = null;
    let unlistenTitle: (() => void) | null = null;
    let unlistenRefused: (() => void) | null = null;
    let unlistenFailed: (() => void) | null = null;
    let unlistenNewTab: (() => void) | null = null;
    let unlistenDownload: (() => void) | null = null;

    // Only the page on screen may open a tab: a hidden one has nobody clicking.
    void bridge.listen<{ label: string; url: string }>("browser:new-tab", (e) => {
      if (e.payload.label !== `${nativeTabLabelPrefix()}${activeTabId}`) return;
      pageOpenedRef.current.add(openTabRef.current(e.payload.url));
    }).then((fn) => { if (cancelled) fn(); else unlistenNewTab = fn; });

    void bridge.listen<BrowserDownload>("browser:download", (e) => {
      if (!e.payload.label.startsWith(nativeTabLabelPrefix())) return;
      delete refusedRef.current[e.payload.label.slice(nativeTabLabelPrefix().length)];
      setDownload(e.payload);
    }).then((fn) => { if (cancelled) fn(); else unlistenDownload = fn; });

    void bridge.listen<{ label: string; url: string | null; reason: BrowserFailureReason | "stopped"; sequence: number }>("browser:failed", (e) => {
      const { label: evLabel, reason, sequence } = e.payload;
      const eventPrefix = nativeTabLabelPrefix();
      if (!evLabel.startsWith(eventPrefix)) return;
      const tabId = evLabel.slice(eventPrefix.length);
      const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
      const asked = expectedPageLoadRef.current[tabId]?.sequence;
      // An older request failing says nothing about the newer one.
      if (!tab || (sequence && asked && sequence < asked)) return;
      const shown = liveBrowserTabUrl(evLabel);
      if (tabId === activeTabId) {
        setLoading(false);
        setWaiting(false);
        setNotice(null);
      }
      if (reason === "stopped") {
        const refusal = refusedRef.current[tabId];
        delete refusedRef.current[tabId];
        // A tab a page opened for a file, or for an address the Browser
        // refuses, has nothing to show.
        if (!shown && (!refusal || pageOpenedRef.current.has(tabId))) closeTabRef.current(tabId, true);
        if (refusal && tabId === activeTabId) setNotice(BROWSER_REFUSALS[refusal]);
        if (!shown || shown === tab.url) return;
        setTabs((prev) => prev.map((t) => t.id === tabId ? { ...t, url: shown } : t));
        if (tabId === activeTabId) commitAddress(shown);
        return;
      }
      if (reason === "crashed") {
        // One that isn't on screen just loads again when it is next opened.
        forgetLiveBrowserTab(evLabel);
        if (tabId !== activeTabId) return;
      }
      failPageRef.current(tabId, e.payload.url ?? tab.url, reason);
    }).then((fn) => { if (cancelled) fn(); else unlistenFailed = fn; });

    void bridge.listen<{ label: string; reason: keyof typeof BROWSER_REFUSALS }>("browser:refused", (e) => {
      if (e.payload.label.startsWith(nativeTabLabelPrefix())) refusedRef.current[e.payload.label.slice(nativeTabLabelPrefix().length)] = e.payload.reason;
      if (e.payload.label !== `${nativeTabLabelPrefix()}${activeTabId}`) return;
      setLoading(false);
      setWaiting(false);
      setNotice(BROWSER_REFUSALS[e.payload.reason]);
      // The page that was there stays, so its address does too.
      const stayed = liveBrowserTabUrl(e.payload.label);
      if (!stayed) return;
      setTabs((prev) => prev.map((t) => t.id === activeTabId ? { ...t, url: stayed } : t));
      commitAddress(stayed);
    }).then((fn) => { if (cancelled) fn(); else unlistenRefused = fn; });

    void bridge.listen<{ label: string; url: string; phase: string; sequence: number }>(
      "browser:page-load",
      (e) => {
        const { label: evLabel, url: evUrl, phase, sequence } = e.payload;
        // Match any of our tab labels
        const eventPrefix = nativeTabLabelPrefix();
        if (!evLabel.startsWith(eventPrefix)) return;
        const tabId = evLabel.slice(eventPrefix.length);
        const expected = expectedPageLoadRef.current[tabId];
        const eventDecision = decideBrowserNavigationEvent(
          evUrl,
          expected,
          phase === "started" ? "started" : "finished",
          Date.now(),
          sequence,
        );
        if (!eventDecision.accept) return;
        if (eventDecision.nextExpected) {
          expectedPageLoadRef.current[tabId] = eventDecision.nextExpected;
        } else {
          delete expectedPageLoadRef.current[tabId];
        }
        // A redirect is still the same visit. Any other page is a step further.
        if (browserTabVisit(evLabel)) {
          if (sequence > 0 && sequence === expected?.sequence) setBrowserTabVisit(evLabel, evUrl);
          else endBrowserTabVisit(evLabel);
        }
        // The page is already here. Recording that first keeps the navigation
        // effect from asking for it a second time.
        setLiveBrowserTabUrl(evLabel, evUrl);
        delete refusedRef.current[tabId];
        clearFailure(tabId);
        setTabs((prev) => prev.map((t) => t.id === tabId && t.url !== evUrl ? { ...t, url: evUrl, title: "" } : t));
        if (tabId === activeTabId) {
          setLoading(phase === "started");
          setWaiting(false);
          if (phase === "started") setNotice(null);
          showAddress(tabId, evUrl);
        }
        if (phase !== "started") {
          // Push to per-tab history — but a back/forward re-navigation lands on
          // the URL already at the current index (goBack/goForward move idx
          // first), so skip the truncate-and-append that would otherwise
          // permanently destroy the forward entries.
          const h = historyRef.current[tabId] ?? { stack: [tabPage(evUrl)], idx: 0 };
          if (h.stack[h.idx].url === evUrl) {
            historyRef.current[tabId] = h;
          } else {
            recordPageRef.current(tabId, h, evUrl);
          }
        }
      },
    ).then((fn) => { if (cancelled) fn(); else unlistenLoad = fn; });

    void bridge.listen<{ label: string; title: string; url: string; sequence: number }>(
      "browser:title",
      (e) => {
        const { label: evLabel, title, url: evUrl, sequence } = e.payload;
        const eventPrefix = nativeTabLabelPrefix();
        if (!evLabel.startsWith(eventPrefix)) return;
        const tabId = evLabel.slice(eventPrefix.length);
        // From the page behind the message, which isn't the one asked for.
        if (failuresRef.current[tabId]) return;
        const expected = expectedPageLoadRef.current[tabId];
        const eventDecision = decideBrowserNavigationEvent(
          evUrl,
          expected,
          "title",
          Date.now(),
          sequence,
        );
        if (!eventDecision.accept) return;
        if (eventDecision.nextExpected) {
          expectedPageLoadRef.current[tabId] = eventDecision.nextExpected;
        } else {
          delete expectedPageLoadRef.current[tabId];
        }
        // A page can change its address without loading. That is a page of its
        // own, unless only the part after `?` or `#` changed.
        const shown = liveBrowserTabUrl(evLabel);
        if (shown && shown !== evUrl) movedWithinPageRef.current(tabId, shown, evUrl);
        setLiveBrowserTabUrl(evLabel, evUrl);
        if (title) setLiveBrowserTabTitle(evLabel, title);
        setTabs((prev) => prev.map((t) => t.id === tabId && (t.url !== evUrl || t.title !== title) ? { ...t, url: evUrl, title } : t));
        if (tabId === activeTabId) {
          showAddress(tabId, evUrl);
        }
      },
    ).then((fn) => { if (cancelled) fn(); else unlistenTitle = fn; });

    return () => { cancelled = true; unlistenLoad?.(); unlistenTitle?.(); unlistenRefused?.(); unlistenFailed?.(); unlistenNewTab?.(); unlistenDownload?.(); };
  }, [bridge, nativeBrowserAvailable, label, activeTabId, commitAddress, showAddress, clearFailure]);

  // ── Sync active tab webview bounds ────────────────────────────────
  // The native Tauri child webview is an OS-level overlay rendered ABOVE
  // the DOM, so it must track `surface`'s viewport rect exactly or it
  // rides up and covers the toolbar row above it. A ResizeObserver only
  // reacts to SIZE changes — a sibling reflow that MOVES the surface
  // without resizing it (e.g. a shell banner appearing/dismissing above
  // the pane, or the cave-mode-fade mount animation) leaves the overlay
  // stale and overlapping the toolbar. Reconcile from layout/overlay events,
  // with a short 10 Hz sampling window while CSS motion is actually running.
  // This avoids a permanent display-rate callback while still following the
  // 120-150ms shell and rail transitions that can move the surface.
  useEffect(() => {
    if (!active || !bridge || !nativeBrowserAvailable) {
      if (!active) deactivateNativeBrowserTabs(bridge, label);
      return;
    }
    const surface = surfaceRef.current;
    if (!surface) return;

    const tabIds = tabs.map((t) => t.id);
    let raf = 0;
    let motionTimer = 0;
    let motionUntil = 0;
    let hidden = false;
    let last = { x: 0, y: 0, w: 0, h: 0 };

    const hideAll = () => {
      tabIds.forEach((id) => {
        void bridge.invoke("browser_hide", withNativeBrowserSequence({ label: tabLabel(id) }));
      });
    };

    const reconcile = () => {
      if (document.visibilityState !== "visible") return;
      const startedAt = performance.now();
      const rect = pageRectBesideNotices(surface.getBoundingClientRect());
      // Hide every webview when the panel is collapsed, the tab is new, the
      // page failed and Cave says why in its place,
      // OR a DOM overlay (onboarding, a modal, the palette…) renders above
      // the pane. All of those are DOM and the webview is an OS-level overlay
      // that would cover them, so the page yields while any of them shows.
      if (
        !activeUrl ||
        failuresRef.current[activeTabId] ||
        rect.width <= 1 ||
        rect.height <= 1 ||
        surfaceIsCovered(surface, rect)
      ) {
        if (!hidden) {
          hidden = true;
          hideAll();
        }
      } else {
        const next = nativeBrowserBounds(rect);
        if (
          hidden ||
          next.x !== last.x || next.y !== last.y ||
          next.w !== last.w || next.h !== last.h
        ) {
          last = next;
          hidden = false;
          // Show active tab at the live rect, hide others.
          tabIds.forEach((id) => {
            if (id === activeTabId) {
              void bridge.invoke("browser_set_bounds", withNativeBrowserSequence({ label: tabLabel(id), ...next }));
            } else {
              void bridge.invoke("browser_hide", withNativeBrowserSequence({ label: tabLabel(id) }));
            }
          });
        }
      }
      recordBrowserReconcile(performance.now() - startedAt);
    };

    const scheduleImmediateReconcile = () => {
      if (raf || document.visibilityState !== "visible") return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        reconcile();
      });
    };
    const sampleMotion = () => {
      motionTimer = 0;
      scheduleImmediateReconcile();
      const remaining = motionUntil - performance.now();
      if (remaining > 0) {
        motionTimer = window.setTimeout(sampleMotion, Math.min(BROWSER_RECONCILE_INTERVAL_MS, remaining));
      }
    };
    const startMotionWindow = () => {
      motionUntil = Math.max(motionUntil, performance.now() + BROWSER_MOTION_WINDOW_MS);
      if (!motionTimer) sampleMotion();
    };
    const resizeObserver = new ResizeObserver(scheduleImmediateReconcile);
    resizeObserver.observe(surface);
    // Portaled dialogs are direct body children. Observe only that boundary,
    // not the entire React tree: chat streaming and unrelated class/style
    // updates must not wake BrowserPane reconciliation.
    const portalObserver = new MutationObserver((records) => {
      if (records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some(nodeContainsNativeWebviewCover)
      )) scheduleImmediateReconcile();
    });
    portalObserver.observe(document.body, {
      childList: true,
    });
    const motionAffectsSurface = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return false;
      const detailRoot = surface.closest("#shell-main-content");
      return target.contains(surface) || surface.contains(target) || (!!detailRoot && detailRoot.contains(target));
    };
    const onMotionStart = (event: Event) => {
      if (motionAffectsSurface(event)) startMotionWindow();
    };
    const onMotionEnd = (event: Event) => {
      if (motionAffectsSurface(event)) scheduleImmediateReconcile();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        hidden = true;
        hideAll();
      } else {
        scheduleImmediateReconcile();
      }
    };
    // Click/key/focus cover inline overlays whose lifecycle is driven by React
    // state rather than a body portal. The rAF runs after the DOM commit.
    const onInteraction = () => scheduleImmediateReconcile();
    const onShellLayout = () => startMotionWindow();
    // A per-monitor DPI transition can preserve the CSS layout viewport, so
    // neither ResizeObserver nor window.resize is guaranteed to run. Re-arm a
    // resolution query after every change; the next reconcile recalculates the
    // physical child-WebView bounds with the new device-pixel ratio.
    let dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onDprChange = () => {
      dprQuery.removeEventListener("change", onDprChange);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener("change", onDprChange);
      scheduleImmediateReconcile();
    };
    dprQuery.addEventListener("change", onDprChange);
    window.addEventListener("resize", scheduleImmediateReconcile);
    window.addEventListener("scroll", scheduleImmediateReconcile, true);
    window.addEventListener("cave:native-webview-layout", onShellLayout);
    window.addEventListener("cave:onboarding-open", onShellLayout);
    document.addEventListener("animationstart", onMotionStart, true);
    document.addEventListener("animationend", onMotionEnd, true);
    document.addEventListener("transitionrun", onMotionStart, true);
    document.addEventListener("transitionend", onMotionEnd, true);
    document.addEventListener("click", onInteraction, true);
    document.addEventListener("keydown", onInteraction, true);
    document.addEventListener("focusin", onInteraction, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    // The pane's cave-mode-fade animation can begin before this effect's
    // animationstart listener is attached. Sample the initial mount window
    // explicitly so the native surface follows that 120ms transform too.
    startMotionWindow();

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(motionTimer);
      resizeObserver.disconnect();
      portalObserver.disconnect();
      dprQuery.removeEventListener("change", onDprChange);
      window.removeEventListener("resize", scheduleImmediateReconcile);
      window.removeEventListener("scroll", scheduleImmediateReconcile, true);
      window.removeEventListener("cave:native-webview-layout", onShellLayout);
      window.removeEventListener("cave:onboarding-open", onShellLayout);
      document.removeEventListener("animationstart", onMotionStart, true);
      document.removeEventListener("animationend", onMotionEnd, true);
      document.removeEventListener("transitionrun", onMotionStart, true);
      document.removeEventListener("transitionend", onMotionEnd, true);
      document.removeEventListener("click", onInteraction, true);
      document.removeEventListener("keydown", onInteraction, true);
      document.removeEventListener("focusin", onInteraction, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      hideAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bridge, nativeBrowserAvailable, label, activeTabId, Boolean(activeUrl), Boolean(failure), tabs.map((t) => t.id).join(",")]);

  // ── Navigate active tab when URL changes ─────────────────────────
  useEffect(() => {
    if (!active || !bridge || !nativeBrowserAvailable || !activeTab?.url) return;
    const acknowledge = () => {
      const pending = pendingNavigationRef.current;
      if (pending && normalizeBrowserUrl(pending.url) === activeTab.url) acknowledgePendingNavigation(pending);
    };
    // The tab is already on this page: it moved there itself, or the person
    // came back to it. The bounds effect shows it.
    if (failure || liveBrowserTabUrl(`${nativeTabLabelPrefix()}${activeTab.id}`) === activeTab.url) {
      acknowledge();
      const title = failure ? undefined : liveBrowserTabTitle(`${nativeTabLabelPrefix()}${activeTab.id}`);
      if (title && !activeTab.title) setTabs((all) => all.map((tab) => tab.id === activeTab.id ? { ...tab, title } : tab));
      return;
    }
    let cancelled = false;
    // Small delay to let panel layout fully settle before reading bounds
    const timer = setTimeout(() => {
      const surface = surfaceRef.current;
      if (!surface) return;
      const rect = pageRectBesideNotices(surface.getBoundingClientRect());
      if (rect.width <= 1 || rect.height <= 1) return;
      setLoading(true);
      setWaiting(true);
      // While an overlay covers the pane, create/load the webview OFFSCREEN:
      // browser_navigate repositions an existing webview (and creates a new
      // one at the given bounds), which would paint it back over the overlay
      // — and the bounds loop above only issues IPC on transitions, so it
      // would never re-hide it. The page still loads; the loop re-seats it
      // at the live rect once the cover lifts.
      const covered = surfaceIsCovered(surface, rect);
      const navigationArgs = withNativeBrowserSequence({
        label: tabLabel(activeTab.id),
        url: activeTab.url,
        ...nativeBrowserBounds(rect, covered),
      });
      expectedPageLoadRef.current[activeTab.id] = createExpectedBrowserNavigation(
        activeTab.url,
        Date.now(),
        navigationArgs.sequence as number,
      );
      void bridge.invoke("browser_navigate", navigationArgs).then(() => {
        if (!cancelled) acknowledge();
      }).catch(() => {
        if (cancelled) return;
        acknowledge();
        setLoading(false);
        setWaiting(false);
        failPageRef.current(activeTab.id, activeTab.url, "other");
      });
      showAddress(activeTab.id, activeTab.url);
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bridge, nativeBrowserAvailable, activeTab?.url, activeTab?.id, Boolean(failure), attempt, acknowledgePendingNavigation, showAddress]);

  // ── Tab actions ───────────────────────────────────────────────────
  const switchTab = useCallback((id: string, availableTabs = tabs) => {
    const tab = availableTabs.find((candidate) => candidate.id === id);
    if (!tab) return;
    setNotice(null);
    // An empty tab left behind is only clutter.
    setTabs((all) => all.filter((candidate) => candidate.url || candidate.id === id));
    selectActiveTab(id);
    showAddress(id, tab.url);
    historyRef.current[id] ??= { stack: [tabPage(tab.url)], idx: 0 };
    movePageRef.current(pageKey(id, historyRef.current[id]));
    setLoading(false);
    setWaiting(false);
  }, [tabs, selectActiveTab, showAddress]);

  const closeNativeTab = (id: string, afterDownload = false) => {
    pageOpenedRef.current.delete(id);
    delete refusedRef.current[id];
    forgetLiveBrowserTab(`${nativeTabLabelPrefix()}${id}`);
    endBrowserTabVisit(`${nativeTabLabelPrefix()}${id}`);
    const close = () => void bridge?.invoke("browser_close", withNativeBrowserSequence({ label: tabLabel(id) }));
    if (afterDownload) return closeAfterDownload(`${nativeTabLabelPrefix()}${id}`, close);
    close();
    // Nothing is left to say when this tab's file is done.
    setDownload((shown) => shown?.step === "started" && shown.label === `${nativeTabLabelPrefix()}${id}` ? null : shown);
  };

  /** Beside the tab it came from. */
  const openTab = (url: string) => {
    const id = crypto.randomUUID();
    const next = [...tabs];
    next.splice(tabs.findIndex((tab) => tab.id === activeTabId) + 1, 0, { id, url, title: "", pinned: true, kind: "pinned" });
    setTabs(next);
    switchTab(id, next);
    return id;
  };
  const openTabRef = useRef(openTab);
  openTabRef.current = openTab;

  const addTab = () => {
    if (activeUrl) {
      const next: BrowserTab[] = [...tabs, { ...HOME_TAB, id: crypto.randomUUID() }];
      setTabs(next);
      switchTab(next[next.length - 1].id, next);
    }
    barRef.current?.focusAddress(false);
  };

  const closeTab = (id: string, returnToOpener = false) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const remaining = tabs.filter((tab) => tab.id !== id);
    const next = remaining.length ? remaining : [{ ...HOME_TAB, id: crypto.randomUUID() }];
    closeNativeTab(id, returnToOpener);
    setTabs(next);
    clearFailure(id);
    delete historyRef.current[id];
    delete expectedPageLoadRef.current[id];
    if (activeTabId === id) switchTab(next[returnToOpener ? Math.max(index - 1, 0) : Math.min(index, next.length - 1)].id, next);
  };
  const closeTabRef = useRef(closeTab);
  closeTabRef.current = closeTab;

  const reloadPage = () => {
    setNotice(null);
    clearFailure(activeTabId);
    if (!bridge || unavailable) setReloadKey(key => key + 1);
    else if (liveBrowserTabUrl(`${nativeTabLabelPrefix()}${activeTabId}`) === activeUrl) {
      setLoading(true);
      setWaiting(true);
      void bridge.invoke("browser_reload", withNativeBrowserSequence({ label: tabLabel(activeTabId) }));
    } else setAttempt((count) => count + 1); // It never opened, so ask for it again.
  };

  /**
   * Wait for this page, and ignore others until it arrives. Not if the tab is
   * already on it: nothing would arrive, and the next link would be ignored.
   */
  const expectPage = (tabId: string, url: string) => {
    if (liveBrowserTabUrl(`${nativeTabLabelPrefix()}${tabId}`) === url) return;
    expectedPageLoadRef.current[tabId] = createExpectedBrowserNavigation(url);
  };

  // ── Per-tab navigation ────────────────────────────────────────────
  const navigateTo = (raw: string, persist = true) => {
    const next = normalizeBrowserUrl(raw);
    if (!next) return false;
    if (isCaveAddress(next)) {
      setAddressBar(activeUrl);
      setNotice(BROWSER_REFUSALS.cave);
      return false;
    }
    setNotice(null);
    if (bridge && next === activeTab?.url && next === liveBrowserTabUrl(`${nativeTabLabelPrefix()}${activeTabId}`)) {
      setAddressBar(next);
      reloadPage();
      return true;
    }
    clearFailure(activeTabId);
    const nativeLabel = `${nativeTabLabelPrefix()}${activeTabId}`;
    if (persist) endBrowserTabVisit(nativeLabel);
    else {
      setBrowserTabVisit(nativeLabel, next);
      visitedFirstRef.current = true;
    }
    expectPage(activeTabId, next);
    const nextTabs = tabs.map((t) =>
      t.id === activeTabId ? { ...t, url: next, title: "",
        ...(persist ? { pinned: true, kind: "pinned" as const } :
          !persist && t.kind === "home" ? { kind: "transient" as const } : {}) } : t,
    );
    setTabs(nextTabs);
    showAddress(activeTabId, next);

    if (!bridge || unavailable) {
      const h = historyRef.current[activeTabId] ?? { stack: [tabPage(activeUrl)], idx: 0 };
      if (h.stack[h.idx].url !== next) recordPageRef.current(activeTabId, h, next);
    }
    return true;
  };

  useImperativeHandle(handleRef, () => ({ navigateTo }), [navigateTo]);

  // The Browser surface is lazy-loaded, so a timer/ref handoff can fire before
  // this component mounts and permanently lose a Settings URL. Consume the
  // declarative request only after navigateTo has committed it to tab state.
  // Desktop requests are acknowledged after Rust accepts and schedules
  // browser_navigate; this keeps the cold-start sessionStorage handoff durable
  // without waiting on a slow or wedged WebView2 navigation.
  useEffect(() => {
    if (!active || !navigationRequest) return;
    // The saved tab is about to come back: wait, or the link would open in one
    // tab with another on screen.
    if (preferencesHydrated && !restored) return;
    if (acceptedNavigationIdRef.current !== navigationRequest.id) {
      acceptedNavigationIdRef.current = navigationRequest.id;
      pendingNavigationRef.current = navigationRequest;
      requestedLoadRef.current = true;
      if (!navigateTo(navigationRequest.url, false)) {
        requestedLoadRef.current = false;
        acknowledgePendingNavigation(navigationRequest);
      }
    }
    if (platform !== "unknown" && (!nativeBrowserAvailable || unavailable)) {
      acknowledgePendingNavigation(navigationRequest);
    }
    // navigateTo intentionally uses the current render's active tab state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, preferencesHydrated, restored, navigationRequest?.id, navigationRequest?.url, platform, nativeBrowserAvailable, unavailable, acknowledgePendingNavigation]);

  const h = historyRef.current[activeTabId];
  const canBack = Boolean(h && h.idx > 0);
  const canForward = Boolean(h && h.idx < h.stack.length - 1);

  const findPage = (key: string) => {
    const at = key.lastIndexOf(":");
    const tabId = key.slice(0, at);
    const pages = historyRef.current[tabId];
    const idx = pages?.stack.findIndex((page) => String(page.id) === key.slice(at + 1)) ?? -1;
    return idx === -1 || !tabs.some((tab) => tab.id === tabId) ? null : { tabId, pages, idx };
  };
  const showPage = (key: string) => {
    const found = findPage(key);
    if (!found) return;
    const { tabId, pages, idx } = found;
    const { url } = pages.stack[idx];
    pages.idx = idx;
    pageKeyRef.current = key;
    clearFailure(tabId);
    if (!isVisit(tabId, url)) endBrowserTabVisit(`${nativeTabLabelPrefix()}${tabId}`);
    expectPage(tabId, url);
    setTabs((t) => t.map((tab) => tab.id === tabId ? { ...tab, url } : tab));
    if (tabId !== activeTabId) selectActiveTab(tabId);
    showAddress(tabId, url);
  };
  // The arrows beside the address move through this tab. They follow the
  // history when its next step is that page, so both pairs agree.
  const moveInTab = (direction: -1 | 1) => {
    const pages = historyRef.current[activeTabId];
    const page = pages?.stack[pages.idx + direction];
    if (!page) return;
    const key = `${activeTabId}:${page.id}`;
    if (navigationHistory().stepTo(BROWSER_PAGE_LEVEL, key)) return;
    showPage(key);
    navigationHistory().sync(BROWSER_PAGE_LEVEL, key);
  };
  const goBack = () => moveInTab(-1);
  const goForward = () => moveInTab(1);

  const movePage = (key: string) => {
    const from = pageKeyRef.current;
    if (from === key) return;
    pageKeyRef.current = key;
    if (requestedLoadRef.current || from === null) navigationHistory().sync(BROWSER_PAGE_LEVEL, key);
    else navigationHistory().record(BROWSER_PAGE_LEVEL, from, key);
    requestedLoadRef.current = false;
  };
  const movePageRef = useRef(movePage);
  movePageRef.current = movePage;
  // The person followed a link, or typed an address.
  const recordPage = (tabId: string, pages: TabPages, url: string) => {
    const stack = [...pages.stack.slice(0, pages.idx + 1), tabPage(url)];
    const next = { stack, idx: stack.length - 1 };
    historyRef.current[tabId] = next;
    if (tabId === activeTabId) movePage(pageKey(tabId, next));
  };
  // The address stays the one asked for, as its own step, so Back returns to
  // the page before it.
  const failPage = (tabId: string, url: string, reason: BrowserFailureReason) => {
    setFailures((all) => ({ ...all, [tabId]: { url, reason } }));
    setTabs((all) => all.map((tab) => tab.id === tabId && tab.url !== url ? { ...tab, url, title: "" } : tab));
    const pages = historyRef.current[tabId] ?? { stack: [tabPage(url)], idx: 0 };
    historyRef.current[tabId] = pages;
    if (pages.stack[pages.idx].url !== url) recordPage(tabId, pages, url);
    if (tabId === activeTabId) commitAddress(url);
  };
  const failPageRef = useRef(failPage);
  failPageRef.current = failPage;
  const movedWithinPage = (tabId: string, from: string, to: string) => {
    const pages = historyRef.current[tabId] ?? { stack: [tabPage(from)], idx: 0 };
    historyRef.current[tabId] = pages;
    const [before, after] = [new URL(from), new URL(to)];
    const visit = `${nativeTabLabelPrefix()}${tabId}`;
    if (before.origin + before.pathname === after.origin + after.pathname) {
      if (isVisit(tabId, from)) setBrowserTabVisit(visit, to);
      pages.stack[pages.idx].url = to;
      return;
    }
    endBrowserTabVisit(visit);
    if (pages.stack[pages.idx - 1]?.url === to) {
      // The page's own Back button.
      pages.idx -= 1;
      if (tabId !== activeTabId) return;
      pageKeyRef.current = pageKey(tabId, pages);
      navigationHistory().sync(BROWSER_PAGE_LEVEL, pageKeyRef.current);
    } else recordPage(tabId, pages, to);
  };
  const movedWithinPageRef = useRef(movedWithinPage);
  movedWithinPageRef.current = movedWithinPage;
  const recordPageRef = useRef(recordPage);
  recordPageRef.current = recordPage;
  const showPageRef = useRef(showPage);
  showPageRef.current = showPage;
  const findPageRef = useRef(findPage);
  findPageRef.current = findPage;

  useEffect(() => {
    // The restored tab and address settle after mount; the place follows them.
    const pages = (historyRef.current[activeTabId] ??= { stack: [tabPage(activeUrl)], idx: 0 });
    const key = pageKey(activeTabId, pages);
    if (pageKeyRef.current === key) return;
    pageKeyRef.current = key;
    navigationHistory().sync(BROWSER_PAGE_LEVEL, key);
  }, [activeTabId, activeUrl]);
  useEffect(() => {
    const level = navigationHistory().registerLevel({
      id: BROWSER_PAGE_LEVEL,
      value: pageKeyRef.current,
      apply: (key) => showPageRef.current(key as string),
      exists: (key) => findPageRef.current(key as string) !== null,
    });
    if (level.restored) returnedToPageRef.current = true;
    return level.unregister;
  }, []);

  const sourcesRequest = async (projectId: string, init?: RequestInit, query = "") => {
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/sources${query}`, { cache: "no-store", ...init });
      const payload = await response.json();
      if (response.ok && payload.ok) return payload;
      return { ok: false, error: response.status === 404 ? "The project isn't there any more." : /\.$/.test(payload.error) ? payload.error : "Try again." };
    } catch { return { ok: false, error: "Try again." }; }
  };
  const savePage = async (project: { id: string; name: string }) => {
    setNotice(null);
    setSaved(null);
    const source = pageAsSource({ url: activeUrl, title: activeTab.title }, browserHost(activeUrl));
    const existing = await sourcesRequest(project.id);
    if (existing.ok && existing.sources.some((entry: { url?: string }) => entry.url === source.url)) {
      setNotice(`This page is already in ${project.name}.`);
      return;
    }
    const added = existing.ok ? await sourcesRequest(project.id, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(source) }) : existing;
    if (added.ok) setSaved({ project, sourceId: added.source.id });
    else setNotice(`Couldn't save this page to ${project.name}. ${added.error}`);
  };
  const undoSave = async () => {
    if (!saved) return;
    const removed = await sourcesRequest(saved.project.id, { method: "DELETE" }, `?sourceId=${encodeURIComponent(saved.sourceId)}`);
    setSaved(null);
    setNotice(removed.ok ? `Removed from ${saved.project.name}.` : `Couldn't remove it. It is on the Sources tab of ${saved.project.name}.`);
  };

  // Only ever a draft: nothing leaves until the person sends it. Cave reads the
  // page once, when they choose to, and shows them all of what it read.
  const askAboutPage = async (about: AskAbout) => {
    setNotice(null);
    const page = { url: activeUrl, title: activeTab.title };
    const label = tabLabel(activeTabId);
    const place = pagePlaceRef.current;
    const chat = chatOnScreen();
    // The page before stays on screen until a new address opens.
    const isShowing = () => pagePlaceRef.current === place && !failuresRef.current[activeTabId]
      && liveBrowserTabUrl(`${nativeTabLabelPrefix()}${activeTabId}`) === page.url && Boolean(paneRef.current?.getClientRects().length);
    const readsPage = about === "picture" || about === "selected";
    if (readsPage && !isShowing()) { setNotice("This page hasn't opened yet. Try again when it has."); return; }
    let draft = askAboutPageDraft(page);
    const files: File[] = [];
    if (about === "picture") {
      try {
        const picture = await bridge!.invoke<ArrayBuffer | number[]>("browser_take_picture", { label });
        files.push(new File([new Uint8Array(picture)], "page.jpg", { type: "image/jpeg" }));
        draft = pagePictureDraft(page);
      } catch { setNotice("Couldn't take a picture of this page. Try again."); return; }
    } else if (about !== "page") {
      const selected = about === "selected";
      let words: string;
      try {
        words = await (selected ? bridge!.invoke<string>("browser_read_selection", { label }) : navigator.clipboard.readText());
      } catch {
        setNotice(`Cave couldn't read the ${about} text. Ask about the page, then paste it into the message.`);
        return;
      }
      if (!words.trim()) { setNotice(`${selected ? "Select" : "Copy"} some text on the page first.`); return; }
      draft = askAboutPageDraft(page, words, about);
    }
    if (readsPage && !isShowing()) { setNotice("The page changed first, so nothing was added. Try again."); return; }
    const started = sendToChat({ text: draft, files }, chat);
    if (!started.ok) setNotice(started.error);
  };

  // ⌘L and ⌘K both go to the one field. Capture, and only from inside the pane,
  // so Cave's own ⌘K palette stays available everywhere else.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || !["k", "l"].includes(event.key.toLowerCase())) return;
      if (!paneRef.current?.contains(event.target as Node)) return;
      event.stopPropagation();
      event.preventDefault();
      barRef.current?.focusAddress(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div ref={paneRef} className="browser-pane" data-active-tab={activeTabId}>
      <BrowserBar
        handleRef={barRef}
        address={addressBar}
        secure={activeUrl.startsWith("https://") && !waiting && !failure}
        loading={loading}
        tabs={tabs.length === 1 && !activeUrl ? [] : tabs}
        activeId={activeTabId}
        canBack={canBack}
        canForward={canForward}
        onBack={goBack}
        onForward={goForward}
        onReload={reloadPage}
        onOpen={navigateTo}
        onSelectTab={switchTab}
        onCloseTab={closeTab}
        onNewTab={addTab}
        onChosen={() => pageRef.current?.focus({ preventScroll: true })}
        onAsk={(about) => void askAboutPage(about)}
        canReadPage={Boolean(bridge) && !unavailable && isMacDesktopShell()}
        onSave={(project) => void savePage(project)}
        onOpenExternal={openInSystemBrowser}
        onOpenDedicated={onOpenDedicated && (() => onOpenDedicated(activeUrl))}
      />
      <div role="status">
        {notice && (
          <div className="browser-notice">
            <span>{notice}</span>
            <IconButton size="xs" icon="ph:x" aria-label="Dismiss message" onClick={() => setNotice(null)} />
          </div>
        )}
        {saved && (
          <div className="browser-notice">
            <span>Saved to {saved.project.name}. Familiars with Full access to it can read the link.</span>
            <Button size="xs" variant="ghost" onClick={() => void undoSave()}>Undo</Button>
            <IconButton size="xs" icon="ph:x" aria-label="Dismiss saved message" onClick={() => setSaved(null)} />
          </div>
        )}
        {download && (
          <div className="browser-notice">
            <span>{{ started: `Downloading ${download.name}`, saved: `Saved ${download.name}`, failed: `Couldn't download ${download.name || "the file"}` }[download.step]}</span>
            {download.step === "saved" && download.path && <Button size="xs" variant="ghost" onClick={() => showDownload(download.path!)}>Show in folder</Button>}
            {download.step === "failed" && /^https?:/.test(download.url) && <Button size="xs" variant="ghost" onClick={() => { setDownload(null); navigateTo(download.url); }}>Try again</Button>}
            <IconButton size="xs" icon="ph:x" aria-label="Dismiss download message" onClick={() => setDownload(null)} />
          </div>
        )}
      </div>
      <div ref={pageRef} tabIndex={-1} className="browser-page-viewport" role="region" aria-label={activeUrl ? browserTabTitle(activeUrl, activeTab.title) : "New tab"} aria-busy={loading || undefined}>
          {externalSite && "external" in externalSite ? (
            <section className="browser-site-handoff" aria-label={externalSite.name}>
              <Icon name={externalSite.icon} width={24} aria-hidden />
              <h2>{externalSite.name}</h2>
              <p>{externalSite.external} requires a separate browser window.</p>
              <Button size="sm" trailingIcon="ph:arrow-square-out" onClick={openInSystemBrowser}>Open {externalSite.external}</Button>
            </section>
          ) : unavailable && activeUrl ? (
            <iframe
              key={`${activeTabId}-${reloadKey}`}
              src={activeUrl}
              title="Browser"
              className="absolute inset-0 h-full w-full border-0 bg-[var(--bg-base)]"
              sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
            />
          ) : (
            <div ref={surfaceRef} data-native-browser-viewport className="absolute inset-0" />
          )}
          {failure && !unavailable && <FailedPage failure={failure} onRetry={reloadPage} onOpenExternal={openInSystemBrowser} />}
          {!activeUrl && <NewTabPage onOpen={navigateTo} />}
      </div>
    </div>
  );
}

function NewTabPage({ onOpen }: { onOpen: (url: string) => void }) {
  return (
    <div className="browser-message">
      <EmptyState live={false} icon="ph:globe" headline="Where to?" subtitle="Search or type an address above, or start here." actions={
        <div className="browser-starters" role="group" aria-label="OpenCoven sites">
          {browserSites.map((site) => (
            <Button key={site.url} size="sm" variant="ghost" leadingIcon={site.icon} title={site.title} onClick={() => onOpen(site.url)}>{site.name.replace("OpenCoven on ", "").replace("OpenCoven docs", "Docs")}</Button>
          ))}
        </div>} />
    </div>
  );
}

function FailedPage({ failure, onRetry, onOpenExternal }: { failure: { url: string; reason: BrowserFailureReason }; onRetry: () => void; onOpenExternal: () => void }) {
  const { headline, detail, action } = browserFailureCopy(failure.reason, failure.url);
  return (
    <div className="browser-message" data-failed>
      <ErrorState headline={headline} subtitle={detail} actions={action === "external"
        ? <Button size="sm" trailingIcon="ph:arrow-square-out" onClick={onOpenExternal}>Open in your browser</Button>
        : <Button size="sm" onClick={onRetry}>{action === "reload" ? "Reload" : "Try again"}</Button>} />
    </div>
  );
}
