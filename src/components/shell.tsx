"use client";

import { DisclosureButton, DisclosureSection } from "@/components/ui/disclosure";
import { Button } from "@/components/ui/button";
import { Popover, usePopoverEscapeLayer, usePopoverInitialFocus } from "@/components/ui/popover";
import "@/styles/desktop-titlebar.css";

import { ReleaseNotesText } from "@/components/update-release-notes";
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { ForwardedRef } from "react";
import { forwardRef } from "react";
import {
  Group,
  Panel,
  Separator,
  useDefaultLayout,
  type GroupImperativeHandle,
  type PanelImperativeHandle,
} from "react-resizable-panels";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Icon, CAVE_ICON_SIZE } from "@/lib/icon";
import { DAEMON_SHELL_BANNER_IDS, useShellBanners, type ShellBanner } from "@/lib/shell-banners";
import { SidecarRecoveryTrigger } from "@/components/sidecar-recovery";
import { UpdateBannerTrigger } from "@/components/update-available";
import { OpenCovenToolsBannerTrigger } from "@/components/open-coven-tools-update";
import { CaveHomeMigrationBannerTrigger } from "@/components/cave-home-migration-banner";
import { SetupProgressBannerTrigger } from "@/components/onboarding-setup-banner";
import { DesktopHistoryNav, type WorkspaceHistoryNavigation } from "@/components/desktop-history-nav";
import { useIsMobile } from "@/lib/use-viewport";
import { useMacTrafficLightsForNavState } from "@/lib/use-mac-traffic-lights";
import { MobileDrawer, type MobileDrawerSlot } from "@/components/mobile-drawer";
import { DetailSplitHost, type DetailSplitTile } from "@/components/detail-split-host";
import {
  eventKey,
  getPanelShortcutBindings,
  labelPanelShortcut,
  matchesPanelShortcut,
  type PanelShortcutBindings,
} from "@/lib/panel-shortcuts";
import {
  isShellNavCollapsedLayout,
  resolveShellDestinationLayout,
  resolveShellLayoutPersistence,
  resolveShellNavOpenPreference,
  resolveShellNavPolicyHandoff,
  resolveShellNavSwipe,
  SHELL_NAV_DEFAULT_PX,
  SHELL_NAV_MAX_PX,
  SHELL_NAV_MIN_PX,
  resolveShellNavWidth,
  type ShellPanelLayout,
} from "./shell-layout";
import {
  normalizeRightChatOpen,
  normalizeRightChatWidth,
  RIGHT_CHAT_DEFAULT_PX,
  RIGHT_CHAT_MAX_PX,
  RIGHT_CHAT_MIN_PX,
  RIGHT_CHAT_OPEN_PREF_KEY,
  RIGHT_CHAT_WIDTH_PREF_KEY,
  SHELL_DETAIL_MIN_PX,
  shouldAutoCollapseNavForRightChat,
} from "@/lib/shell-right-chat";
import {
  CHAT_RAIL_VISIBILITY_EVENT,
  parseChatRailVisibility,
  readChatRailVisibility,
  type ChatRailVisibility,
} from "@/lib/chat-rail-toggle";
import {
  CHAT_RAIL_NAV_IDLE,
  noteChatRailNavOpened,
  resolveChatRailNavYield,
  shouldNavYieldToChatRail,
  type ChatRailNavState,
} from "@/lib/shell-chat-rail-nav";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";

// Shell — multi-pane app chrome. Horizontal Group of nav/list/detail,
// optionally wrapped in a vertical Group when a bottom slot (terminal) is set.
//
// Keyboard:
//   ⌘B   toggle nav
//   ⌘\   toggle list
//   ⌃`   toggle bottom terminal

// v3 introduced the minimized-by-default nav and retired v2 saved widths.
// The same key remains valid now that "minimized" means fully closed: expanded
// widths and the user's open preference still migrate without a reset.
// v2: panels went percent → pixel (see shell-left-panels-fit.test.ts); v1
// layouts hold percent widths chosen under the old monitor-scaled defaults.
const SHELL_GROUP_ID = "cave.shell.widths.v3";
const BOTTOM_GROUP_ID = "cave.shell.bottom.v1";

const shellStorage = {
  getItem(key: string): string | null {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        // Guard against corrupt/stale saved layouts that would leave dead space
        // in the detail area. react-resizable-panels v4 persists each group as a
        // flat `{ "<panelId>": <percent>, … }` map (e.g. {"nav":26.5,"detail":73.5}).
        // Drop the layout — falling back to the default — when a panel is
        // collapsed to ~0 or the panels don't sum to ~100% (a leftover layout
        // from an old panel set under-fills the group and never re-expands).
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const values = Object.values(parsed as Record<string, unknown>).filter(
              (v): v is number => typeof v === "number" && Number.isFinite(v),
            );
            if (values.length >= 2) {
              const sum = values.reduce((a, b) => a + b, 0);
              const anyCollapsed = values.some((v) => v > 0 && v <= 2);
              if (anyCollapsed || sum < 98 || sum > 102) {
                window.localStorage.removeItem(key);
                return null;
              }
            }
          }
        } catch { /* not a layout object, pass through */ }
      }
      return raw;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* ignore — strict privacy mode or storage quota */
    }
  },
};

// SSR and the first client render must see the same panel snapshot. Reading
// localStorage during hydration makes react-resizable-panels emit different
// inline flex values from the server markup. The real store is swapped in
// after mount; the existing layout effect then restores the saved group before
// enabling transitions.
const hydrationShellStorage = {
  getItem(_key: string): null {
    return null;
  },
  setItem(_key: string, _value: string): void {},
};

// react-resizable-panels can hand back a non-null imperative handle for a
// panel that hasn't finished registering with its PanelGroup yet — this
// happens when a conditionally-rendered panel (right-chat, gated on
// isMobile) remounts during a viewport resize that crosses the mobile
// breakpoint in the same render pass an effect here runs in. Calling
// `.isCollapsed()` on it then THROWS "Panel constraints not found for Panel
// <id>" instead of returning a boolean — uncaught, that crashes the whole
// shell into the root error boundary and takes every other panel (and every
// other test sharing the dev server) down with it. There is nothing to
// open/collapse in that instant, and the next relevant effect re-run retries
// once the panel has registered, so treating "not ready" like "no panel"
// (skip silently) is safe. See cave-ltl38.4.
function readPanelCollapsed(panel: PanelImperativeHandle): boolean | undefined {
  try {
    return panel.isCollapsed();
  } catch {
    return undefined;
  }
}

// `.resize()` throws "Layout not found for Panel <id>" in the same
// not-yet-registered window. Skip it the same way: when the Panel arrives with
// a group change, the destination-layout restore sizes it once registered.
function resizePanel(panel: PanelImperativeHandle | null, size: string) {
  if (!panel) return;
  try {
    panel.resize(size);
  } catch {
    // not registered with its Group yet
  }
}

function togglePanel(panel: PanelImperativeHandle | null) {
  if (!panel) return;
  const collapsed = readPanelCollapsed(panel);
  if (collapsed === undefined) return;
  if (collapsed) panel.expand();
  else panel.collapse();
}

function applyPanelOpenState(panel: PanelImperativeHandle | null, open: boolean) {
  if (!panel) return;
  const collapsed = readPanelCollapsed(panel);
  if (collapsed === undefined) return;
  if (collapsed === !open) return;
  if (open) panel.expand();
  else panel.collapse();
}

// The minimized-by-default nav is applied exactly ONCE per group per browser,
// tracked by this flag (the panel library persists layouts under its own
// `react-resizable-panels:*` keys, so we can't reuse those; a self-owned flag is
// simpler and lets tests opt out by pre-seeding it). After the first minimize the
// library's expanded-layout persistence and the separate open preference take
// over, because we no longer re-minimize. Returns true on the server / when
// storage is unreadable, i.e. "already applied" → don't minimize.
const SHELL_MIN_APPLIED_PREFIX = "cave:shell:min-applied:";
function shellMinimizeApplied(id: string): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(`${SHELL_MIN_APPLIED_PREFIX}${id}`) === "1";
  } catch {
    return true;
  }
}
function markShellMinimizeApplied(id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${SHELL_MIN_APPLIED_PREFIX}${id}`, "1");
  } catch {
    /* ignore — strict privacy mode or quota */
  }
}

// Cross-surface, cross-launch sidebar memory: the nav's open/collapsed state
// is ONE user preference, persisted globally. The panel library already
// persists per-GROUP layouts, but route-specific groups never see each other —
// so a sidebar collapsed on one surface came back open when the next launch (or
// a surface switch) landed on another. Boot and group switches re-apply the
// preference; only user-driven resizes write it (the code-rail auto
// collapse/restore coupling and programmatic group-swap layout churn don't).
const NAV_OPEN_PREF_KEY = "cave:shell:nav-open";
const NAV_WIDTH_PREF_KEY = "cave:shell:nav-width";
// Who wrote NAV_OPEN_PREF_KEY. The key alone can't distinguish "the user
// collapsed the sidebar" from "first-run minimization guessed collapsed", and
// those must be treated differently on a policy handoff — only the former is a
// choice worth preserving. A missing value reads as "seed", which is the safe
// direction for installs that predate this key (worst case a sidebar stays
// open).
const NAV_OPEN_SOURCE_KEY = "cave:shell:nav-open:source";
function readNavOpenPref(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(NAV_OPEN_PREF_KEY);
    return raw === "1" ? true : raw === "0" ? false : null;
  } catch {
    return null;
  }
}
function readNavOpenFromUser(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(NAV_OPEN_SOURCE_KEY) === "user";
  } catch {
    return false;
  }
}
function writeNavOpenPref(open: boolean, source: "user" | "seed" = "seed"): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NAV_OPEN_PREF_KEY, open ? "1" : "0");
    window.localStorage.setItem(NAV_OPEN_SOURCE_KEY, source);
  } catch {
    /* ignore — strict privacy mode or quota */
  }
}
function seedNavOpenPref(defaultOpen: boolean): boolean {
  const resolved = resolveShellNavOpenPreference(readNavOpenPref(), defaultOpen);
  if (resolved.shouldPersist) writeNavOpenPref(resolved.open, "seed");
  return resolved.open;
}
function readNavWidthPref(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(NAV_WIDTH_PREF_KEY);
  } catch {
    return null;
  }
}
function writeNavWidthPref(width: number): void {
  if (typeof window === "undefined" || !Number.isFinite(width)) return;
  try {
    window.localStorage.setItem(NAV_WIDTH_PREF_KEY, String(width));
  } catch {
    /* ignore — strict privacy mode or quota */
  }
}

// Closing the left nav removes it completely. The persistent title-bar toggle
// and keyboard shortcut remain available to reopen it.
const NAV_COLLAPSED_PX = 0;
// The nav Panel's open width (its defaultSize) — the ⌘B expand target and the
// basis for the minimized-by-default layout injection.
const NAV_OPEN_PX = SHELL_NAV_DEFAULT_PX;
const NAV_OPEN_THRESHOLD_PX = NAV_COLLAPSED_PX + 1;
/** How long a user toggle marks the shell for the rail's swing: the longest
 *  CSS transition in desktop-titlebar.css (620ms) plus a frame of slack. */
const NAV_MOTION_MS = 680;
const NAV_EDGE_SWIPE_START_PX = 24;
const NAV_SWIPE_VERTICAL_CANCEL_PX = 12;

export type ShellHandle = {
  openNav: () => void;
  closeNav: () => void;
  toggleNav: () => void;
  openList: () => void;
  closeList: () => void;
  toggleList: () => void;
  openRightChat: () => void;
  closeRightChat: () => void;
  toggleRightChat: () => void;
  /** Dismiss the nav/list ONLY on mobile (where it's an overlay drawer over the
   *  content). On desktop these are persistent side panels, so selecting an
   *  option inside them must NOT collapse them — these are no-ops there. */
  dismissNavMobile: () => void;
  dismissListMobile: () => void;
};

export type ShellNavPolicy = "remembered" | "visit-collapsed" | "chat-contextual";
export type ShellListPolicy = "collapsible" | "persistent";

type ShellMobileChromeState = {
  navDrawerOpen: boolean;
  listDrawerOpen: boolean;
  rightChatDrawerOpen: boolean;
};

type ShellTopBar = ReactNode | ((state: ShellMobileChromeState) => ReactNode);

function ShellInner({
  nav,
  list,
  detail,
  setupNotice,
  bottom,
  topBar,
  mobileTabs,
  splitTiles = [],
  splitSide = "right",
  onCloseSplit,
  onCloseSplitTile,
  onPromoteSplitTile,
  onDropSplitPage,
  rightChat,
  onRightChatOpenChange,
  onNavOpenChange,
  navPolicy = "remembered",
  defaultOpenNavWidth = NAV_OPEN_PX,
  listPolicy = "collapsible",
  panelShortcutOverrides,
  historyNavigation,
  familiarColumn,
}: {
  nav: ReactNode;
  list?: ReactNode;
  detail: ReactNode;
  setupNotice?: ReactNode;
  bottom?: ReactNode;
  topBar?: ShellTopBar;
  /** Secondary pages rendered beside the detail surface, capped by Workspace. */
  splitTiles?: DetailSplitTile[];
  splitSide?: "left" | "right";
  onCloseSplit?: () => void;
  onCloseSplitTile?: (id: string) => void;
  onPromoteSplitTile?: (id: string) => void;
  onDropSplitPage?: (mode: string, side: "left" | "right") => void;
  rightChat?: ReactNode;
  onRightChatOpenChange?: (open: boolean) => void;
  /** Mobile/tablet-only bottom tab bar. Kept in hydration-stable markup after
   *  `.shell-body`; CSS displays it only at the mobile breakpoint (≤1023px). */
  mobileTabs?: ReactNode;
  onNavOpenChange?: (open: boolean) => void;
  navPolicy?: ShellNavPolicy;
  defaultOpenNavWidth?: number;
  listPolicy?: ShellListPolicy;
  panelShortcutOverrides?: Partial<PanelShortcutBindings>;
  historyNavigation?: WorkspaceHistoryNavigation;
  /**
   * The global familiar selection, as a column of avatars at the window's
   * left edge (desktop). The title bar keeps the sidebar toggle, history and
   * search.
   */
  familiarColumn?: ReactNode;
}, ref: ForwardedRef<ShellHandle>) {
  const keys = useKeySymbols();
  const navRef = useRef<PanelImperativeHandle | null>(null);
  const listRef = useRef<PanelImperativeHandle | null>(null);
  const bottomRef = useRef<PanelImperativeHandle | null>(null);
  const rightChatRef = useRef<PanelImperativeHandle | null>(null);
  const rightChatToggleRef = useRef<HTMLButtonElement | null>(null);
  const navSwipeRef = useRef<{
    pointerId: number;
    intent: "open" | "close";
    startX: number;
    startY: number;
  } | null>(null);
  // Code-rail ↔ nav coupling bookkeeping (desktop only). When the code rail
  // opens we collapse the nav and remember that WE did it
  // (railAutoCollapsedNavRef); on rail close we restore it — unless the user
  // re-expanded the nav in the meantime (userOverrodeNavRef), in which case
  // their intent wins and we leave the nav alone.
  const railAutoCollapsedNavRef = useRef(false);
  const userOverrodeNavRef = useRef(false);
  const hasRightChat = rightChat != null;
  const [rightChatOpen, setRightChatOpen] = useState(false);
  const [preferredRightChatWidth, setPreferredRightChatWidth] = useState(RIGHT_CHAT_DEFAULT_PX);
  const rightChatAutoCollapsedNavRef = useRef(false);
  const rightChatNavOverrideRef = useRef(false);
  // Chat-list ↔ nav fit (#5956): on a window too narrow for both, the open nav
  // yields to Chat's thread list for the visit (shell-chat-rail-nav.ts).
  const chatRailNavRef = useRef<ChatRailNavState>(CHAT_RAIL_NAV_IDLE);
  const [chatRail, setChatRail] = useState<ChatRailVisibility>(() => readChatRailVisibility());
  const navAsideRef = useRef<HTMLElement | null>(null);
  // A user toggle swings the left rail like a well-weighted door: the panels
  // ease across (CSS, keyed on data-nav-motion), the icon rail folds away or
  // back in step, and the page list settles in last. Programmatic collapses
  // (fit rules, restore) and separator drags stay immediate.
  const [navMotion, setNavMotion] = useState<"open" | "close" | null>(null);
  const navMotionTimerRef = useRef<number | null>(null);
  const markNavMotion = (direction: "open" | "close") => {
    if (navMotionTimerRef.current !== null) window.clearTimeout(navMotionTimerRef.current);
    setNavMotion(direction);
    navMotionTimerRef.current = window.setTimeout(() => {
      navMotionTimerRef.current = null;
      setNavMotion(null);
    }, NAV_MOTION_MS);
  };
  useEffect(() => () => {
    if (navMotionTimerRef.current !== null) window.clearTimeout(navMotionTimerRef.current);
  }, []);
  const [savedNavWidth, setSavedNavWidth] = useState(readNavWidthPref);
  const preferredNavWidth = savedNavWidth === null ? defaultOpenNavWidth : resolveShellNavWidth(savedNavWidth);
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const layoutStorage = mounted ? shellStorage : hydrationShellStorage;
  const isMobile = useIsMobile();
  const [navPinned, setNavPinned] = useState(false);
  const changeNavPin = useCallback((pinned: boolean) => {
    setNavPinned(pinned);
    try { localStorage.setItem("cave:shell:nav-pinned", String(pinned)); } catch { /* session-only preference */ }
  }, []);
  useLayoutEffect(() => {
    try { setNavPinned(localStorage.getItem("cave:shell:nav-pinned") === "true"); } catch { /* storage unavailable */ }
  }, []);
  const navOpenWidth = preferredNavWidth;
  const [mobileDrawer, setMobileDrawer] = useState<MobileDrawerSlot>(null);
  const twoPane = !list;
  const hasBottom = !!bottom;
  const desktopRightChat = hasRightChat && !isMobile;

  useLayoutEffect(() => {
    if (!mounted || !hasRightChat) return;
    let open = false;
    let width = RIGHT_CHAT_DEFAULT_PX;
    try {
      open = normalizeRightChatOpen(window.localStorage.getItem(RIGHT_CHAT_OPEN_PREF_KEY));
      width = normalizeRightChatWidth(window.localStorage.getItem(RIGHT_CHAT_WIDTH_PREF_KEY));
    } catch {
      // closed/default is the safe storage-unavailable fallback
    }
    setPreferredRightChatWidth(width);
    setRightChatOpen(open);
    if (isMobile) {
      setMobileDrawer(open ? "right-chat" : null);
    } else {
      if (open) resizePanel(rightChatRef.current, `${width}px`);
      applyPanelOpenState(rightChatRef.current, open);
    }
  }, [hasRightChat, isMobile, mounted]);

  // Mobile drawer: which of the nav/list/agent panels is currently slid in
  // as a full-height overlay. On desktop this stays null and react-resizable-
  // panels owns the layout. On phones the panels stay mounted but we override
  // their position to fixed via CSS (see globals.css, @media max-width 767px);
  // this state drives the `[data-mobile-drawer]` attribute that triggers the
  // slide. We deliberately do NOT call panel.collapse/expand on mobile —
  // that would write to the persisted desktop layout for no benefit.
  // When the viewport crosses back to desktop, drop any open drawer state so
  // we don't end up with a stale [data-mobile-drawer] attribute applying to
  // a layout that's no longer in mobile mode. On mobile, if a list slot
  // disappears under an open list drawer, clear only that stale drawer so the
  // backdrop/body lock releases without unnecessarily closing an open nav drawer.
  useEffect(() => {
    if (!isMobile) {
      setMobileDrawer(null);
      return;
    }
    if (!list) setMobileDrawer((curr) => (curr === "list" ? null : curr));
  }, [isMobile, list]);

  // Seamless macOS title bar: only the macOS desktop Tauri shell overlays the
  // native title bar (lib.rs sets TitleBarStyle::Overlay). The root
  // `data-tauri-titlebar` marker that reserves room for the traffic lights is
  // owned globally by <TauriTitlebarMarker> in the root layout — the lights
  // float over EVERY route of the window (Settings, Dashboard, reports…),
  // not just this shell. Browser, Windows, Linux, and Tauri-mobile never set
  // it.
  //
  // The drag itself is handled by Tauri's injected drag.js via the
  // `data-tauri-drag-region="deep"` attributes on the titlebar below: a press
  // on empty chrome anywhere in the subtree invokes
  // `plugin:window|start_dragging`, while clickable elements (buttons, inputs,
  // links, focusable widgets) block the drag so controls keep working.
  // Double-click gets platform-correct zoom/maximize the same way
  // (`internal_toggle_maximize`; on macOS it fires on mouseup and cancels if
  // the cursor moved). Both commands are IPC calls gated by the capability
  // ACL — the webview loads from an external `http://127.0.0.1` URL (a REMOTE
  // execution context to the ACL), so they only work because
  // capabilities/loopback-window-drag.json grants them to the loopback
  // origin. Without that grant every drag path dies silently, and the CSS
  // `-webkit-app-region: drag` hint is equally INERT on external URLs (WebKit
  // only bridges it into a real NSWindow drag on the native `tauri://`
  // scheme) — which is why the titlebar historically never dragged. The CSS
  // stays as a progressive-enhancement fallback for any bundled-scheme build.
  const mobileChromeState: ShellMobileChromeState = {
    navDrawerOpen: isMobile && mobileDrawer === "nav",
    listDrawerOpen: isMobile && mobileDrawer === "list",
    rightChatDrawerOpen: isMobile && mobileDrawer === "right-chat",
  };
  const renderedTopBar = typeof topBar === "function" ? topBar(mobileChromeState) : topBar;
  // Desktop only: phones keep the mobile bar and its familiar control.
  const showFamiliarColumn = Boolean(familiarColumn) && mounted && !isMobile;
  const panelShortcuts = useMemo(
    () => getPanelShortcutBindings(panelShortcutOverrides),
    [panelShortcutOverrides],
  );
  const leftPanelShortcutLabel = platformizeHint(labelPanelShortcut(panelShortcuts.toggleLeftPanel), keys);
  const rightPanelShortcutLabel = platformizeHint(labelPanelShortcut(panelShortcuts.toggleRightPanel), keys);

  const writeRightChatOpenPref = (open: boolean) => {
    try {
      window.localStorage.setItem(RIGHT_CHAT_OPEN_PREF_KEY, open ? "1" : "0");
    } catch {}
  };
  const writeRightChatWidthPref = (width: number) => {
    try {
      window.localStorage.setItem(
        RIGHT_CHAT_WIDTH_PREF_KEY,
        String(normalizeRightChatWidth(String(width))),
      );
    } catch {}
  };

  const applyPreferredRightChatWidth = useCallback(() => {
    const group = groupRef.current;
    const groupElement = groupElementRef.current;
    if (!group || !groupElement) return;
    const layout = group.getLayout();
    const detail = layout.detail;
    const current = layout["right-chat"];
    if (typeof detail !== "number" || typeof current !== "number") return;
    const groupSize = Array.from(groupElement.children).reduce(
      (size, child) =>
        size +
        (child instanceof HTMLElement && child.hasAttribute("data-panel")
          ? child.offsetWidth
          : 0),
      0,
    );
    if (!Number.isFinite(groupSize) || groupSize <= 0) return;
    const desired = Number.parseFloat(((preferredRightChatWidth / groupSize) * 100).toFixed(3));
    if (Math.abs(desired - current) < 0.05) return;
    const nextDetail = Number.parseFloat((detail - (desired - current)).toFixed(3));
    if (nextDetail <= 0) return;
    group.setLayout({ ...layout, detail: nextDetail, "right-chat": desired });
  }, [preferredRightChatWidth]);

  const openRightChat = () => {
    if (!hasRightChat) return;
    if (isMobile) {
      setMobileDrawer("right-chat");
    } else {
      const navWidth = navRef.current?.getSize().inPixels ?? NAV_COLLAPSED_PX;
      const listWidth = twoPane ? 0 : listRef.current?.getSize().inPixels ?? 0;
      if (
        shouldAutoCollapseNavForRightChat({
          viewportWidth: window.innerWidth,
          navWidth,
          listWidth,
          rightChatWidth: preferredRightChatWidth,
        }) &&
        navOpen && !navPinned
      ) {
        rightChatAutoCollapsedNavRef.current = true;
        rightChatNavOverrideRef.current = false;
        navRef.current?.collapse();
      }
      applyPreferredRightChatWidth();
      rightChatRef.current?.expand();
      rightChatRef.current?.resize(`${preferredRightChatWidth}px`);
      requestAnimationFrame(() => {
        applyPreferredRightChatWidth();
        rightChatRef.current?.resize(`${preferredRightChatWidth}px`);
      });
    }
    setRightChatOpen(true);
    writeRightChatOpenPref(true);
  };

  const closeRightChat = () => {
    if (isMobile) {
      setMobileDrawer((current) => (current === "right-chat" ? null : current));
      requestAnimationFrame(() => rightChatToggleRef.current?.focus());
    } else {
      rightChatRef.current?.collapse();
      const restoreNav =
        rightChatAutoCollapsedNavRef.current && !rightChatNavOverrideRef.current;
      rightChatAutoCollapsedNavRef.current = false;
      rightChatNavOverrideRef.current = false;
      if (restoreNav) {
        navRef.current?.expand();
      }
    }
    setRightChatOpen(false);
    writeRightChatOpenPref(false);
  };

  const toggleRightChat = () => {
    if (rightChatOpen) closeRightChat();
    else openRightChat();
  };

  useImperativeHandle(ref, () => {
    const toggleDrawer = (slot: NonNullable<MobileDrawerSlot>) => {
      setMobileDrawer((curr) => (curr === slot ? null : slot));
    };
    return {
      openNav: () => {
        if (isMobile) { setMobileDrawer("nav"); return; }
        navRef.current?.expand();
      },
      closeNav: () => {
        if (isMobile) { setMobileDrawer((c) => (c === "nav" ? null : c)); return; }
        changeNavPin(false);
        navRef.current?.collapse();
      },
      dismissNavMobile: () => {
        if (isMobile) setMobileDrawer((c) => (c === "nav" ? null : c));
      },
      toggleNav: () => {
        if (isMobile) { toggleDrawer("nav"); return; }
        const panel = navRef.current;
        if (!panel) return;
        markNavMotion(panel.isCollapsed() ? "open" : "close");
        if (panel.isCollapsed()) panel.expand();
        else { changeNavPin(false); panel.collapse(); }
      },
      openList: () => {
        if (isMobile) { setMobileDrawer("list"); return; }
        listRef.current?.expand();
      },
      closeList: () => {
        if (isMobile) { setMobileDrawer((c) => (c === "list" ? null : c)); return; }
        if (listPolicy === "persistent") return;
        listRef.current?.collapse();
      },
      dismissListMobile: () => {
        if (isMobile) setMobileDrawer((c) => (c === "list" ? null : c));
      },
      toggleList: () => {
        if (isMobile) { toggleDrawer("list"); return; }
        if (listPolicy === "persistent") return;
        togglePanel(listRef.current);
      },
      openRightChat,
      closeRightChat,
      toggleRightChat,
    };
  }, [changeNavPin, closeRightChat, isMobile, listPolicy, openRightChat, toggleRightChat]);

  const panelIds: string[] = ["nav"];
  if (!twoPane) panelIds.push("list");
  panelIds.push("detail");
  if (desktopRightChat) panelIds.push("right-chat");
  const chatContextual = navPolicy === "chat-contextual";
  const baseGroupId = chatContextual
    ? `${SHELL_GROUP_ID}.chat-contextual`
    : twoPane
      ? `${SHELL_GROUP_ID}.two-pane`
      : listPolicy === "persistent"
        ? `${SHELL_GROUP_ID}.persistent-list`
        : SHELL_GROUP_ID;
  const layoutGroupId = desktopRightChat ? `${baseGroupId}.right-chat` : baseGroupId;
  const groupId = layoutGroupId;

  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: groupId,
    panelIds,
    storage: layoutStorage,
  });

  const groupRef = useRef<GroupImperativeHandle | null>(null);
  const groupElementRef = useRef<HTMLDivElement | null>(null);

  // Non-contextual navigation defaults fully closed, so SSR and hydration
  // match the Cave's minimized default. The mounted layout effects restore a
  // remembered open panel before the first post-hydration paint.
  const [navOpen, setNavOpen] = useState(chatContextual);
  const [navChromeWidth, setNavChromeWidth] = useState(
    chatContextual ? NAV_OPEN_PX : NAV_COLLAPSED_PX,
  );
  // Mirror of navOpen for effects that need the CURRENT visible state without
  // taking navOpen as a dependency (the policy handoff must fire on the policy
  // change, not on every sidebar toggle).
  const navOpenRef = useRef(navOpen);
  navOpenRef.current = navOpen;
  // The native macOS traffic lights float inside the connected rail's title
  // strip, so they follow the rail rather than the window: visible while the
  // navigation is expanded, and on mobile where the rail IS the navigation;
  // hidden once it closes completely. desktop-chrome.css reads the resulting
  // [data-traffic-lights] state to drop that inset and hide the centered title.
  // The hook is inert off the macOS desktop shell. The destination shells
  // (analytics-page-shell) already do this; the workspace shell is the surface
  // the connected rail was built for.
  const trafficLightsVisible = isMobile || navOpen;
  useMacTrafficLightsForNavState(trafficLightsVisible);
  const defaultNavSize =
    chatContextual || mounted ? `${NAV_OPEN_PX}px` : `${NAV_COLLAPSED_PX}px`;

  // Track the detail panel's REAL left/right viewport gaps (side panels +
  // separators + edge rails — everything between the detail box and the
  // viewport edges) so child surfaces (e.g. the Home composer) can visually
  // center on the viewport rather than on the asymmetric .shell-detail panel.
  //
  // Measured from the detail element's own rect instead of the panel
  // onResize callbacks, for two reasons (both were shipped bugs):
  //   1. onResize lands AFTER first paint, so the home content painted
  //      ~nav/2 off-center at startup and then slid into place. The
  //      useLayoutEffect below runs in the same commit that mounts the
  //      panels, so the first painted frame already has correct gaps.
  //   2. Panel widths miss the separators and the familiar-trigger rail,
  //      leaving a permanent ~11px centering bias.
  const detailElRef = useRef<HTMLElement | null>(null);
  const [detailGaps, setDetailGaps] = useState({ left: 0, right: 0 });

  useLayoutEffect(() => {
    if (!mounted) return;
    const el = detailElRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const left = Math.max(0, Math.round(rect.left));
      const right = Math.max(0, Math.round(window.innerWidth - rect.right));
      setDetailGaps((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };
    measure();
    // Separator drags and panel collapse/expand resize the detail element;
    // window resizes that somehow don't (e.g. only chrome around the group
    // changes) are caught by the window listener.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [mounted, hasBottom, twoPane, isMobile]);

  // The first painted frames can still shift: react-resizable-panels applies
  // its persisted layout (and Workspace collapses an empty companion rail)
  // one frame AFTER first paint, so the gap correction above lands a frame
  // late. Keep centering transitions OFF during that startup window so the
  // correction snaps invisibly instead of gliding 120ms across the screen;
  // flip them on once startup has settled (user-initiated toggles still
  // animate). 250ms is several frames past the observed 1–2 frame settle.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!mounted) return;
    const t = window.setTimeout(() => setSettled(true), 250);
    return () => window.clearTimeout(t);
  }, [mounted]);

  // Minimize remembered and visit-collapsed navigation by default. Once the group
  // has settled (the library has applied its initial open layout), replace the
  // WHOLE layout with one where the nav is fully closed and the freed width
  // goes to the detail pane, via the group-level setLayout. Once per fresh
  // groupId; a group the user has resized (a saved layout) is respected. Chat's
  // contextual sidebar opens at its dedicated list-like width instead.
  const minimizedGroupsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!settled || isMobile || chatContextual) return;
    if (minimizedGroupsRef.current.has(groupId) || shellMinimizeApplied(groupId)) return;
    const group = groupRef.current;
    if (!group) return;
    const cur = group.getLayout();
    const nav = cur.nav;
    if (typeof nav !== "number" || typeof cur.detail !== "number") return;
    const collapsedPct = nav * (NAV_COLLAPSED_PX / preferredNavWidth);
    if (collapsedPct >= nav) return;
    minimizedGroupsRef.current.add(groupId);
    seedNavOpenPref(false);
    markShellMinimizeApplied(groupId);
    group.setLayout({
      ...cur,
      nav: collapsedPct,
      detail: cur.detail + (nav - collapsedPct),
    });
  }, [settled, isMobile, groupId, chatContextual, preferredNavWidth]);

  // Policy handoff — MUST stay declared above the destination-layout effect
  // below, because useLayoutEffects run in declaration order and that one reads
  // the preference this one repairs.
  //
  // Leaving Chat swaps `chat-contextual` for `remembered` AND changes groupId,
  // so the restore effect re-reads `cave:shell:nav-open`. Chat never maintains
  // that key (its persistence branch is gated on the remembered policy) while
  // first-run minimization seeds it to `false` — so the sidebar the user was
  // looking at, and had just clicked "Home" inside, closed completely. Carry
  // the visible state across instead. An explicit user collapse still wins; see
  // resolveShellNavPolicyHandoff.
  const navHandoffPolicyRef = useRef<ShellNavPolicy | null>(null);
  useLayoutEffect(() => {
    if (!mounted) return;
    const fromPolicy = navHandoffPolicyRef.current;
    navHandoffPolicyRef.current = navPolicy;
    if (isMobile) return;
    const handoff = resolveShellNavPolicyHandoff({
      fromPolicy,
      toPolicy: navPolicy,
      visibleNavOpen: navOpenRef.current,
      persistedOpen: readNavOpenPref(),
      persistedFromUser: readNavOpenFromUser(),
    });
    if (!handoff) return;
    // Seed, not "user": carrying state forward is not the user expressing a
    // preference, so a later genuine toggle still outranks it.
    if (handoff.persist) writeNavOpenPref(handoff.open, "seed");
  }, [mounted, isMobile, navPolicy]);

  // The library retains an in-memory layout by panel-id set when Group's id
  // changes. Restore the destination group's complete saved/default layout
  // before applying its open/collapsed policy so widths cannot cross groups.
  const navPrefArmedGroupRef = useRef<string | null>(null);
  const layoutPersistenceGroupRef = useRef<string | null>(null);
  const expandedLayoutRef = useRef<{ groupId: string; layout: ShellPanelLayout } | null>(null);
  const collapsedLayoutRef = useRef<{ groupId: string; layout: ShellPanelLayout } | null>(null);
  const restoredGroupRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!mounted || isMobile) {
      if (isMobile) {
        layoutPersistenceGroupRef.current = null;
        expandedLayoutRef.current = null;
        collapsedLayoutRef.current = null;
        restoredGroupRef.current = null;
      }
      return;
    }
    if (restoredGroupRef.current === groupId) return;
    navPrefArmedGroupRef.current = null;

    const group = groupRef.current;
    const groupElement = groupElementRef.current;
    if (!group || !groupElement) return;

    // react-resizable-panels measures the sum of panel widths, excluding its
    // separators, when converting pixel defaults to percentages.
    const groupSize = Array.from(groupElement.children).reduce(
      (size, child) =>
        size +
        (child instanceof HTMLElement && child.hasAttribute("data-panel")
          ? child.offsetWidth
          : 0),
      0,
    );
    // Still gated on !chatContextual: Chat must never write the REMEMBERED
    // preference (cave:shell:nav-open). Closing Chat navigation changes what
    // the panel looks like, not who owns that preference — the handoff added in
    // #4404 depends on Chat leaving it alone.
    if (
      !chatContextual &&
      isShellNavCollapsedLayout({
        layout: defaultLayout,
        panelIds,
        groupSize,
        collapsedNavPixels: NAV_COLLAPSED_PX,
      })
    ) {
      seedNavOpenPref(false);
    }
    const rememberedNavOpen =
      navPolicy === "remembered" ? seedNavOpenPref(false) : null;
    const destinationLayout = resolveShellDestinationLayout({
      panelIds,
      savedLayout: defaultLayout,
      groupSize,
      defaultPanelPixels: {
        ...(!twoPane && { list: 260 }),
        // Reserve real space only while the panel should be visibly open —
        // otherwise it must resolve to an explicit 0% share so it starts (and
        // stays) collapsed. Falling through to the "flexible" bucket instead
        // of naming a pixel value here would still hand it a nonzero share.
        ...(desktopRightChat && { "right-chat": rightChatOpen ? preferredRightChatWidth : 0 }),
      },
      preferredNavPixels: navOpenWidth,
      collapsedNavPixels: NAV_COLLAPSED_PX,
      isMobile,
    });
    if (!destinationLayout) return;

    // Group keeps an in-memory layout keyed only by panel ids, even after its
    // id changes. Arm persistence immediately before replacing that stale
    // source layout so transition churn cannot overwrite the destination.
    const commitDestinationLayout = () => {
      group.setLayout(destinationLayout);
      expandedLayoutRef.current = { groupId, layout: destinationLayout };
      collapsedLayoutRef.current = null;
      layoutPersistenceGroupRef.current = groupId;
      restoredGroupRef.current = groupId;
      if (rememberedNavOpen !== null) {
        railAutoCollapsedNavRef.current = false;
        userOverrodeNavRef.current = false;
        // A group swap mid-visit (the right Chat panel adds a panel) must not
        // reopen a nav that is yielding to the chat list.
        applyPanelOpenState(
          navRef.current,
          navPinned || (rememberedNavOpen && !chatRailNavRef.current.autoCollapsed),
        );
        minimizedGroupsRef.current.add(groupId);
        markShellMinimizeApplied(groupId);
      }
    };
    try {
      commitDestinationLayout();
    } catch {
      // destinationLayout's key count reflects panelIds/desktopRightChat for
      // THIS render, but group.setLayout() validates against however many
      // panels are actually registered with the group right now — and a
      // groupId change (toggling desktopRightChat remounts the whole
      // PanelGroup under a new key, see groupId above) can commit before the
      // freshly-mounted right-chat Panel has finished registering its own
      // constraints, so the two counts briefly disagree and the library
      // throws "Invalid N panel layout" instead of applying it. Retry once
      // after paint, by which point every panel's own mount effects have
      // run; leaving restoredGroupRef unset until then means a re-render in
      // between (or the retry itself) is what actually applies it. See
      // cave-ltl38.4.
      const groupAtThrow = group;
      requestAnimationFrame(() => {
        if (groupRef.current !== groupAtThrow) return;
        try {
          commitDestinationLayout();
        } catch {
          // Still not ready — leave restoredGroupRef unset so the next
          // relevant effect re-run (any dependency change) tries again.
        }
      });
    }
  }, [
    mounted,
    isMobile,
    groupId,
    chatContextual,
    defaultLayout,
    twoPane,
    navPolicy,
    desktopRightChat,
    preferredNavWidth,
    navOpenWidth,
    navPinned,
    preferredRightChatWidth,
    rightChatOpen,
  ]);

  const previousNavPolicyRef = useRef<ShellNavPolicy>("remembered");
  const visitCollapsedGroupRef = useRef<string | null>(null);
  const chatContextualGroupRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!mounted) return;
    if (navPolicy === "chat-contextual") {
      visitCollapsedGroupRef.current = null;
      navPrefArmedGroupRef.current = null;
      if (
        previousNavPolicyRef.current !== navPolicy ||
        chatContextualGroupRef.current !== groupId
      ) {
        chatContextualGroupRef.current = groupId;
      }
      previousNavPolicyRef.current = navPolicy;
      return;
    }
    chatContextualGroupRef.current = null;
    if (navPolicy !== "visit-collapsed") {
      visitCollapsedGroupRef.current = null;
      previousNavPolicyRef.current = navPolicy;
      return;
    }
    if (isMobile) {
      previousNavPolicyRef.current = navPolicy;
      return;
    }
    if (
      previousNavPolicyRef.current !== navPolicy ||
      visitCollapsedGroupRef.current !== groupId
    ) {
      navPrefArmedGroupRef.current = null;
      visitCollapsedGroupRef.current = groupId;
      if (!navPinned) navRef.current?.collapse();
    }
    previousNavPolicyRef.current = navPolicy;
  }, [mounted, groupId, isMobile, navPolicy, navPinned]);

  useEffect(() => {
    if (settled && navPinned && !isMobile) applyPanelOpenState(navRef.current, true);
  }, [settled, groupId, navPinned, isMobile]);

  // Apply the remembered sidebar state on boot and after the destination layout
  // is restored. Non-remembered policies neither consult nor overwrite the
  // global preference. Writes stay disarmed throughout group-swap layout churn.
  useEffect(() => {
    if (navPolicy !== "remembered") {
      navPrefArmedGroupRef.current = null;
      return;
    }
    if (!settled || isMobile) return;
    const pref = navPinned || seedNavOpenPref(false);
    const panel = navRef.current;
    if (panel && !railAutoCollapsedNavRef.current && !chatRailNavRef.current.autoCollapsed) {
      if (pref && panel.isCollapsed()) {
        panel.expand();
      } else if (!pref && !panel.isCollapsed()) {
        panel.collapse();
      }
    }
    navPrefArmedGroupRef.current = groupId;
  }, [settled, isMobile, groupId, navPolicy, navPinned]);

  useLayoutEffect(() => {
    if (!settled || !desktopRightChat) return;
    if (rightChatOpen) {
      // Only enforce the preferred pixel width while the panel is meant to be
      // open. Calling this while closed fights applyPanelOpenState's collapse
      // below: group.setLayout() writes group percentages directly and does
      // not update the Panel's own imperative collapsed flag, so a stale read
      // of a just-collapsed layout (current width 0) makes this function
      // "restore" right-chat to its preferred width immediately after
      // collapse() ran — leaving the panel visually open (and the group's nav/
      // detail split throw off) while the Panel itself still reports
      // collapsed. See cave-ltl38.4 shipping-gate investigation.
      applyPreferredRightChatWidth();
      resizePanel(rightChatRef.current, `${preferredRightChatWidth}px`);
    }
    applyPanelOpenState(rightChatRef.current, rightChatOpen);
  }, [applyPreferredRightChatWidth, desktopRightChat, groupId, preferredRightChatWidth, rightChatOpen, settled]);

  useEffect(() => {
    onNavOpenChange?.(navOpen);
  }, [navOpen, onNavOpenChange]);

  useEffect(() => {
    onRightChatOpenChange?.(hasRightChat ? rightChatOpen : false);
  }, [hasRightChat, onRightChatOpenChange, rightChatOpen]);

  useEffect(() => {
    const toggleDrawerSlot = (slot: NonNullable<MobileDrawerSlot>) => {
      setMobileDrawer((curr) => (curr === slot ? null : slot));
    };
    const toggleDesktopNav = () => {
      const panel = navRef.current;
      if (!panel) return;

      markShellMinimizeApplied(groupId);
      if (navPolicy === "remembered") writeNavOpenPref(panel.isCollapsed(), "user");
      markNavMotion(panel.isCollapsed() ? "open" : "close");
      if (panel.isCollapsed()) {
        panel.expand();
      } else {
        changeNavPin(false);
        panel.collapse();
      }
    };
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      // `matches` is an Element method, and the event target is not always an
      // Element. A synthetic `new Event("keydown")` dispatched at `window` —
      // the exact shape behind cave-lryhx — arrives with `target === window`,
      // which answers the `?.` guard (it is not null) and then throws
      // "target?.matches is not a function" on the call.
      //
      // This sits ABOVE both sites on the reported stack, so guarding only
      // those left the handler still dying on the reported event. It surfaced
      // only once an e2e dispatched the real thing at the real window: a unit
      // test that calls matchesPanelShortcut directly never runs this line.
      //
      // A target we cannot ask is treated as not editable, which is the same
      // answer `?? false` already gave for a null target: the shortcut is
      // allowed through rather than suppressed.
      const editable =
        typeof target?.matches === "function"
          ? target.matches("input, textarea, select, [contenteditable='true'], [role='textbox']")
          : false;
      if (!editable && hasRightChat && matchesPanelShortcut(e, panelShortcuts.toggleRightPanel)) {
        e.preventDefault();
        toggleRightChat();
        return;
      }
      if (matchesPanelShortcut(e, panelShortcuts.toggleLeftPanel)) {
        e.preventDefault();
        if (isMobile) toggleDrawerSlot("nav");
        else toggleDesktopNav();
        return;
      }
      // Same guard as matchesPanelShortcut above: an event with no readable key
      // is ignored rather than thrown on. Guarding only the call above would
      // just move the crash down to this line (cave-lryhx).
      const key = eventKey(e);
      if (key === null) return;
      const meta = e.metaKey || e.ctrlKey;
      if (meta && key === "\\" && !twoPane) {
        e.preventDefault();
        if (isMobile) toggleDrawerSlot("list");
        else if (listPolicy === "collapsible") togglePanel(listRef.current);
      }
    };
    const bottomToggle = (e: KeyboardEvent) => {
      if (!hasBottom) return;
      // Bottom terminal is desktop-only (Tauri-gated); no mobile drawer.
      if (isMobile) return;
      if (e.ctrlKey && e.key === "`") {
        e.preventDefault();
        togglePanel(bottomRef.current);
      }
    };
    // Symmetric hook for sidebar content that needs to reopen the left panel
    // without owning its panel ref.
    const onToggleLeft = () => {
      if (isMobile) toggleDrawerSlot("nav");
      else toggleDesktopNav();
    };
    window.addEventListener("keydown", handler);
    window.addEventListener("keydown", bottomToggle);
    window.addEventListener("cave:toggle-left-panel", onToggleLeft);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("keydown", bottomToggle);
      window.removeEventListener("cave:toggle-left-panel", onToggleLeft);
    };
  }, [changeNavPin, twoPane, hasBottom, hasRightChat, isMobile, listPolicy, panelShortcuts, preferredRightChatWidth, rightChatOpen, toggleRightChat, groupId, navPolicy]);

  // Couple the left nav to the code rail (desktop only — mobile nav is a
  // drawer, so this must never touch it). When the rail opens we collapse the
  // nav to preserve detail space; when it closes we restore the nav UNLESS the
  // user re-expanded it while the rail was open.
  useEffect(() => {
    const onRailVisibility = (e: Event) => {
      const open = (e as CustomEvent<{ open?: boolean }>).detail?.open ?? false;
      if (isMobile || navPinned) return;
      if (open) {
        // Rail became visible: collapse the nav only if it's currently open,
        // and remember we did it so we can restore later. The flag is raised
        // BEFORE collapse() so the resulting onResize is recognized as
        // programmatic and doesn't overwrite the persisted nav preference.
        if (navOpen) {
          railAutoCollapsedNavRef.current = true;
          userOverrodeNavRef.current = false;
          navRef.current?.collapse();
        }
        return;
      }
      // Rail hidden: restore the nav if we auto-collapsed it and the user
      // didn't override in the meantime. Clear the auto-collapsed flag BEFORE
      // expanding so the resulting navOpen→true transition isn't misread as a
      // user override (which would wrongly suppress future restores).
      const shouldRestore =
        railAutoCollapsedNavRef.current && !userOverrodeNavRef.current && !isMobile;
      railAutoCollapsedNavRef.current = false;
      userOverrodeNavRef.current = false;
      if (shouldRestore) navRef.current?.expand();
    };
    window.addEventListener("cave:code-rail-visibility", onRailVisibility);
    return () => window.removeEventListener("cave:code-rail-visibility", onRailVisibility);
  }, [isMobile, navOpen, navPinned]);

  // User-override detection: if the nav becomes open WHILE the rail had
  // auto-collapsed it, that's the user deliberately re-expanding (via the
  // reopen button, ⌘-shortcut, or a drag). Record it so the later rail-close
  // restore is suppressed and we don't fight the user. Programmatic collapse
  // sets navOpen→false (not true) so it never trips this; the programmatic
  // restore-expand clears railAutoCollapsedNavRef first (above) so it doesn't
  // either.
  useEffect(() => {
    if (navOpen && railAutoCollapsedNavRef.current) {
      userOverrodeNavRef.current = true;
    }
    if (navOpen && rightChatAutoCollapsedNavRef.current) {
      rightChatNavOverrideRef.current = true;
    }
    // navOpen follows a ResizeObserver, so a width measured just before the
    // chat-list yield closed the nav can still arrive as "open". Only a panel
    // that is really open now counts as the user taking the nav back.
    if (navOpen && navRef.current && !navRef.current.isCollapsed()) {
      chatRailNavRef.current = noteChatRailNavOpened(chatRailNavRef.current);
    }
  }, [navOpen]);

  // Chat's thread list announces itself over a window event (chat-rail-toggle);
  // the value is latched module-side because ChatSurface's mount effect runs
  // before this listener registers.
  useEffect(() => {
    setChatRail(readChatRailVisibility());
    const onChatRailVisibility = (event: Event) => {
      const next = parseChatRailVisibility((event as CustomEvent<unknown>).detail);
      if (next) setChatRail(next);
    };
    window.addEventListener(CHAT_RAIL_VISIBILITY_EVENT, onChatRailVisibility);
    return () => window.removeEventListener(CHAT_RAIL_VISIBILITY_EVENT, onChatRailVisibility);
  }, []);

  // The open nav yields to the chat list only where the two squeeze the
  // reading column; leaving Chat or collapsing the list gives it back. Never
  // persisted: the onResize writer skips while the yield holds the nav.
  useEffect(() => {
    if (!mounted) return;
    const panel = navRef.current;
    if (!panel) return;
    if (navPinned) return;
    const navIsOpen = !panel.isCollapsed();
    const railWidth =
      detailElRef.current?.querySelector<HTMLElement>(".chat-inner-rail")?.offsetWidth ?? 0;
    const step = resolveChatRailNavYield({
      rail: chatRail,
      isMobile,
      navOpen: navIsOpen,
      yieldNeeded: shouldNavYieldToChatRail({
        viewportWidth: window.innerWidth,
        navWidth: navOpenWidth,
        railWidth,
      }),
      state: chatRailNavRef.current,
    });
    chatRailNavRef.current = step.state;
    if (step.action === "collapse") {
      // Entering Chat from a sidebar row leaves focus in the nav, which is
      // about to go inert; land it on the main content like the skip link.
      const focusInNav = navAsideRef.current?.contains(document.activeElement) ?? false;
      panel.collapse();
      if (focusInNav) detailElRef.current?.focus({ preventScroll: true });
    } else if (step.action === "restore") {
      panel.expand();
    }
  }, [mounted, chatRail, isMobile, navOpenWidth, navPinned]);

  // Clear coupling bookkeeping when the viewport crosses into mobile: the nav
  // becomes a drawer and the rail-close handler early-returns on mobile, so a
  // mid-interaction desktop→mobile flip would otherwise strand
  // railAutoCollapsedNavRef=true and cause a spurious nav expand on a later
  // desktop session.
  useEffect(() => {
    if (isMobile) {
      railAutoCollapsedNavRef.current = false;
      userOverrodeNavRef.current = false;
      rightChatAutoCollapsedNavRef.current = false;
      rightChatNavOverrideRef.current = false;
    }
  }, [isMobile]);

  const handleShellPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isMobile || event.pointerType !== "touch" || !event.isPrimary) return;

      if (mobileDrawer === null) {
        if (event.clientX > NAV_EDGE_SWIPE_START_PX) return;
        navSwipeRef.current = {
          pointerId: event.pointerId,
          intent: "open",
          startX: event.clientX,
          startY: event.clientY,
        };
        return;
      }

      if (mobileDrawer !== "nav") return;
      const navPanel = document.querySelector<HTMLElement>(".shell-nav-panel");
      if (!(event.target instanceof Node) || !navPanel?.contains(event.target)) {
        return;
      }
      navSwipeRef.current = {
        pointerId: event.pointerId,
        intent: "close",
        startX: event.clientX,
        startY: event.clientY,
      };
    },
    [isMobile, mobileDrawer],
  );

  const handleShellPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const swipe = navSwipeRef.current;
      if (!swipe || event.pointerId !== swipe.pointerId) return;
      const deltaX = event.clientX - swipe.startX;
      const deltaY = event.clientY - swipe.startY;
      if (
        Math.abs(deltaY) >= NAV_SWIPE_VERTICAL_CANCEL_PX &&
        Math.abs(deltaY) > Math.abs(deltaX)
      ) {
        navSwipeRef.current = null;
        return;
      }
      const resolution = resolveShellNavSwipe({
        intent: swipe.intent,
        deltaX,
        deltaY,
      });
      if (!resolution) return;
      navSwipeRef.current = null;
      setMobileDrawer(resolution === "open" ? "nav" : null);
    },
    [],
  );

  const clearShellPointer = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (navSwipeRef.current?.pointerId === event.pointerId) {
        navSwipeRef.current = null;
      }
    },
    [],
  );

  const horizontalGroup = (
    <Group
      className="shell-root flex-1 min-h-0"
      orientation="horizontal"
      groupRef={groupRef}
      elementRef={groupElementRef}
      defaultLayout={isMobile ? undefined : defaultLayout}
      onLayoutChanged={(layout, meta) => {
        if (layoutPersistenceGroupRef.current !== groupId) return;
        const navCollapsed = navRef.current?.isCollapsed() ?? true;
        const persistedLayout = resolveShellLayoutPersistence({
          isMobile,
          navCollapsed,
          layout,
          savedExpandedLayout:
            expandedLayoutRef.current?.groupId === groupId
              ? expandedLayoutRef.current.layout
              : undefined,
          previousCollapsedLayout:
            collapsedLayoutRef.current?.groupId === groupId
              ? collapsedLayoutRef.current.layout
              : undefined,
        });
        if (!persistedLayout) return;
        collapsedLayoutRef.current = navCollapsed ? { groupId, layout } : null;
        expandedLayoutRef.current = { groupId, layout: persistedLayout };
        onLayoutChanged(persistedLayout, meta);

        // Unlike Panel.onResize, Group.onLayoutChanged identifies a completed
        // direct separator interaction. This excludes observer, window-resize,
        // mount, and imperative-layout notifications.
        if (meta.isUserInteraction && navCollapsed && navPinned) changeNavPin(false);
        const pixelWidth = navRef.current?.getSize().inPixels;
        if (
          !isMobile &&
          meta.isUserInteraction &&
          !navCollapsed &&
          Number.isFinite(pixelWidth) &&
          !railAutoCollapsedNavRef.current
        ) {
          const normalizedWidth = resolveShellNavWidth(String(pixelWidth));
          writeNavWidthPref(normalizedWidth);
          setSavedNavWidth(String(normalizedWidth));
        }
        // The imperative panel size can still describe the previous frame
        // while onLayoutChanged receives the new layout. Persist the width
        // represented by this callback instead of a stale panel measurement.
        const groupWidth = groupElementRef.current?.clientWidth ?? 0;
        const rightChatShare = layout["right-chat"];
        const rightChatWidth = typeof rightChatShare === "number"
          ? (rightChatShare / 100) * groupWidth
          : undefined;
        if (
          hasRightChat &&
          meta.isUserInteraction &&
          Number.isFinite(rightChatWidth) &&
          groupWidth > 0
        ) {
          const open = rightChatWidth! >= RIGHT_CHAT_MIN_PX;
          setRightChatOpen(open);
          writeRightChatOpenPref(open);
          if (open) {
            const normalized = normalizeRightChatWidth(String(rightChatWidth));
            setPreferredRightChatWidth(normalized);
            writeRightChatWidthPref(normalized);
          }
        }
      }}
      data-mobile-drawer={isMobile && mobileDrawer ? mobileDrawer : undefined}
    >
      <Panel
        id="nav"
        className={`shell-nav-panel${navOpen ? " shell-nav-panel--open" : ""}`}
        // Chat uses list-like sizing for contextual workspace/session content.
        // Normal navigation keeps NAV_OPEN_PX as the ⌘B expansion target.
        defaultSize={defaultNavSize}
        minSize={`${SHELL_NAV_MIN_PX}px`}
        maxSize={`${SHELL_NAV_MAX_PX}px`}
        groupResizeBehavior="preserve-pixel-size"
        collapsible
        // Every shell policy closes to zero. Desktop reopens from the persistent
        // title-bar toggle or shortcut; touch layouts also support edge swipe.
        collapsedSize={NAV_COLLAPSED_PX}
        panelRef={navRef}
        onResize={(size) => {
          const width = size.inPixels ?? 0;
          if (Number.isFinite(width)) setNavChromeWidth(width);
          const open = width > NAV_OPEN_THRESHOLD_PX;
          // THE single writer of navOpen (cave-az3ha): imperative handlers
          // drive the Panel itself (expand/collapse) and this measured-width
          // callback converges aria-expanded from the panel's real state.
          // Optimistic setNavOpen calls next to panel calls raced with these
          // resize frames once the open threshold narrowed to 1px — an
          // intermediate frame could land after the optimistic write and
          // leave the toggle disagreeing with the settled panel.
          setNavOpen(open);
          // Persist user-driven changes only: the group must be armed (boot /
          // group-swap layout churn is programmatic) and the code rail must
          // not be mid-auto-collapse (its restore path clears the flag before
          // expanding, so the restore correctly re-records "open").
          if (
            !isMobile &&
            navPolicy === "remembered" &&
            navPrefArmedGroupRef.current === groupId &&
            !railAutoCollapsedNavRef.current &&
            !chatRailNavRef.current.autoCollapsed
          ) {
            // Resize persistence joins explicit toggle writes as user intent;
            // layout restoration only seeds, so policy handoff can distinguish it.
            writeNavOpenPref(open, "user");
          }
        }}
      >
        {/* CHAT-D13-05: every complementary landmark carries a distinct
            accessible name (axe landmark-unique). */}
        <aside
          ref={navAsideRef}
          className="shell-nav"
          aria-label="Sidebar"
          aria-hidden={isMobile ? mobileDrawer !== "nav" : !navOpen}
          inert={isMobile ? mobileDrawer !== "nav" : !navOpen}
        >
          {(isMobile || navOpen) && nav}
          {!isMobile && navOpen && <Button className="shell-nav-pin" variant="ghost" size="xs"
            leadingIcon={navPinned ? "ph:push-pin-fill" : "ph:push-pin"} aria-label="Pin navigation open"
            aria-pressed={navPinned} onClick={() => changeNavPin(!navPinned)}>{navPinned ? "Unpin sidebar" : "Pin sidebar"}</Button>}
        </aside>
      </Panel>
      <Separator
        className={`shell-separator${!isMobile && !navOpen ? " shell-separator--collapsed-nav" : ""}`}
      />
      {!twoPane && (
        <>
          <Panel
            id="list"
            className="shell-list-panel"
            defaultSize="260px"
            minSize="220px"
            maxSize="420px"
            collapsible={isMobile || listPolicy === "collapsible"}
            collapsedSize={0}
            panelRef={listRef}
          >
            <aside className="shell-list" aria-label="List pane">{list}</aside>
          </Panel>
          <Separator className="shell-separator" />
        </>
      )}
      <Panel id="detail" className="shell-detail-panel" minSize={`${SHELL_DETAIL_MIN_PX}px`}>
        <main className="shell-detail" id="shell-main-content" tabIndex={-1} ref={detailElRef}>
          <DetailSplitHost
            primary={detail}
            secondaryTiles={splitTiles}
            secondarySide={splitSide}
            onClose={() => onCloseSplit?.()}
            onCloseTile={(id) => onCloseSplitTile?.(id)}
            onPromoteTile={(id) => onPromoteSplitTile?.(id)}
            onDropPage={(mode, side) => onDropSplitPage?.(mode, side)}
            enableDrop={!isMobile}
          />
          <SidecarRecoveryTrigger />
          <UpdateBannerTrigger />
          <OpenCovenToolsBannerTrigger />
          <CaveHomeMigrationBannerTrigger />
          <SetupProgressBannerTrigger />
          <div className="shell-notice-overlay">
            <ShellBannerStrip />
            {setupNotice}
          </div>
        </main>
      </Panel>
      {desktopRightChat ? (
        <>
          <Separator className="shell-separator" />
          <Panel
            id="right-chat"
            className="shell-right-chat-panel"
            defaultSize={`${preferredRightChatWidth}px`}
            minSize={`${RIGHT_CHAT_MIN_PX}px`}
            maxSize={`${RIGHT_CHAT_MAX_PX}px`}
            collapsible
            collapsedSize={0}
            panelRef={rightChatRef}
          >
            <div id="shell-right-chat-panel" className="shell-right-chat">
              {rightChat}
            </div>
          </Panel>
        </>
      ) : null}
    </Group>
  );

  // The right companion panel was removed, so the detail fills to the viewport
  // edge — there is no longer an asymmetric right panel to re-center Home around.
  const homeCenterShift = 0;

  const shellFrameStyle: CSSProperties & {
    "--shell-nav-chrome-width": string;
    "--shell-left-gap-px": string;
    "--shell-right-gap-px": string;
    "--shell-home-center-shift-px": string;
  } = {
    "--shell-nav-chrome-width": `${navChromeWidth}px`,
    // The detail panel's real left/right viewport gaps (side panels +
    // separators + edge rails). Surfaces can read these to reason about the
    // chrome around the detail panel; Home now simply fills the detail panel
    // rather than translating toward the viewport center.
    "--shell-left-gap-px": `${detailGaps.left}px`,
    "--shell-right-gap-px": `${detailGaps.right}px`,
    "--shell-home-center-shift-px": `${homeCenterShift}px`,
  };
  // Nav toggle, hoisted into the top menu bar. It anchors the bar's left edge so
  // a single persistent control owns the nav panel regardless of its open state.
  // Desktop-only — below 1024px the mobile `.top-bar` carries its own toggle.
  const toggleNavPanel = () => {
    const panel = navRef.current;
    if (!panel) return;
    // An early user toggle outranks the delayed startup minimize/restore.
    // Resize-based persistence is still disarmed during that startup window.
    markShellMinimizeApplied(groupId);
    if (navPolicy === "remembered") writeNavOpenPref(panel.isCollapsed(), "user");
    // No optimistic setNavOpen here: navOpen is derived from the panel's
    // measured width by the Panel onResize callback, so the toggle drives
    // the Panel and the callback converges the aria state (cave-az3ha).
    markNavMotion(panel.isCollapsed() ? "open" : "close");
    if (panel.isCollapsed()) panel.expand();
    else { changeNavPin(false); panel.collapse(); }
  };
  const navToggle = (
    <CovenButton
      type="button"
      variant="ghost"
      size="icon"
      density="compact"
      disabled={!mounted}
      className={`shell-top-toggle shell-top-toggle--nav focus-ring${navOpen ? " shell-top-toggle--active" : ""}`}
      aria-label={chatContextual
        ? navOpen
          ? "Collapse Chat sidebar"
          : "Expand Chat sidebar"
        : navOpen
          ? "Close navigation"
          : "Expand navigation"}
      aria-expanded={navOpen}
      title={chatContextual
        ? navOpen
          ? `Collapse Chat sidebar (${leftPanelShortcutLabel})`
          : `Expand Chat sidebar (${leftPanelShortcutLabel})`
        : navOpen
          ? `Collapse navigation (${leftPanelShortcutLabel})`
          : `Expand navigation (${leftPanelShortcutLabel})`}
      onClick={toggleNavPanel}
    >
      <Icon name={navOpen ? "ph:sidebar-simple-fill" : "ph:sidebar-simple"} width={CAVE_ICON_SIZE.shellToggle} height={CAVE_ICON_SIZE.shellToggle} />
    </CovenButton>
  );
  const rightChatToggle = (
    hasRightChat ? (
      <CovenButton
        ref={rightChatToggleRef}
        type="button"
        variant="ghost"
        size="icon"
        density="compact"
        disabled={!mounted}
        className={`shell-top-toggle shell-top-toggle--right focus-ring${rightChatOpen ? " shell-top-toggle--active" : ""}`}
        aria-label={rightChatOpen ? "Close Chat panel" : "Open Chat panel"}
        aria-expanded={rightChatOpen}
        aria-controls={isMobile ? "shell-right-chat-drawer" : "shell-right-chat-panel"}
        title={`${rightChatOpen ? "Close" : "Open"} Chat panel (${rightPanelShortcutLabel})`}
        onClick={toggleRightChat}
      >
        {/* The two panel toggles are the same control on opposite edges, so
            they read as a pair: the same sidebar glyph, mirrored, rather than a
            second chat bubble that says nothing about what the button does.
            .shell-top-toggle__icon--mirrored is the flip. */}
        <Icon
          name={rightChatOpen ? "ph:sidebar-simple-fill" : "ph:sidebar-simple"}
          className="shell-top-toggle__icon--mirrored"
          width={CAVE_ICON_SIZE.shellToggle}
          height={CAVE_ICON_SIZE.shellToggle}
        />
      </CovenButton>
    ) : null
  );
  return (
    <div
      className="shell-frame flex h-full w-full flex-col"
      style={shellFrameStyle}
      data-settled={settled ? "" : undefined}
      onPointerDown={handleShellPointerDown}
      onPointerMove={handleShellPointerMove}
      onPointerUp={clearShellPointer}
      onPointerCancel={clearShellPointer}
    >
      {/* Keyboard/SR users can jump straight past the chrome to the active
          surface. Visually hidden until focused (see .skip-link in globals). */}
      <a className="skip-link" href="#shell-main-content">Skip to main content</a>
      <div className="shell-window-titlebar" data-tauri-drag-region="deep" aria-label="Coven window">
        <div className="shell-window-titlebar__rail">
          <span className="shell-window-titlebar__title">OpenCoven</span>
        </div>
      </div>
      {/* `deep` (not the bare attribute) matters: drag.js's bare value only
          drags on DIRECT presses on the attributed element, so empty chrome
          inside .menu-bar / .top-bar wrappers would short-circuit the walk and
          never drag. `deep` makes the whole subtree a drag region while
          clickable descendants still opt out. */}
      <div className={showFamiliarColumn ? "shell-frame__row shell-frame__row--column" : "shell-frame__row"}>
      {showFamiliarColumn ? (
        <aside className="shell-familiar-column" aria-label="Familiar selection">
          {familiarColumn}
        </aside>
      ) : null}
      <div className="shell-frame__main">
      <div className="shell-top" data-tauri-drag-region="deep">
        <div className="shell-titlebar-drag-lane" data-tauri-drag-region="deep" aria-hidden="true" />
        {navToggle}
        <DesktopHistoryNav navigation={historyNavigation} />
        <div className="shell-top__bar" data-tauri-drag-region="deep">{renderedTopBar}</div>
        <ConnectionStatusMenu />
        {rightChatToggle}
      </div>
      {/* During a swing the icon strip stays mounted (one element, so its
          animation survives navOpen flipping mid-swing): it folds away as
          the panel opens and unfolds while the panel closes, so the content
          edge glides instead of jumping by the strip's width. */}
      <div className="shell-body flex flex-1 min-h-0" data-nav-motion={navMotion ?? undefined}>
        {mounted && !isMobile && (!navOpen || navMotion !== null) ? (
          <aside
            className={`shell-compact-nav${navOpen && navMotion === "open" ? " shell-compact-nav--leaving" : ""}`}
            aria-label="Compact sidebar"
            aria-hidden={navOpen || undefined}
            inert={navOpen || undefined}
          >
            {nav}
          </aside>
        ) : null}
        {hasBottom ? (
          <Group
            className="flex-1 min-h-0"
            orientation="vertical"
            id={BOTTOM_GROUP_ID}
          >
            <Panel id="main" minSize="40%">
              {horizontalGroup}
            </Panel>
            <Separator className="shell-separator-h" />
            <Panel
              id="bottom"
              className="shell-bottom-panel"
              defaultSize="0"
              minSize="8%"
              maxSize="60%"
              collapsible
              collapsedSize={0}
              panelRef={bottomRef}
            >
              <section className="shell-bottom">{bottom}</section>
            </Panel>
          </Group>
        ) : (
          horizontalGroup
        )}
      </div>
      </div>
      </div>
      {mobileTabs ?? null}
      <MobileDrawer
        open={isMobile ? mobileDrawer : null}
        onClose={() => {
          if (mobileDrawer === "right-chat") closeRightChat();
          else setMobileDrawer(null);
        }}
        rightChat={isMobile ? rightChat : undefined}
      />
    </div>
  );
}

export const Shell = forwardRef<ShellHandle, Parameters<typeof ShellInner>[0]>(ShellInner);

function ConnectionStatusMenu() {
  const { banners, dismissBanner } = useShellBanners();
  const connection = banners.find(banner => DAEMON_SHELL_BANNER_IDS.includes(banner.id));
  return connection ? <ConnectionStatusControl key={connection.id} banner={connection} onDismiss={() => {
    connection.onDismiss?.();
    dismissBanner(connection.id);
  }} /> : null;
}

function ConnectionStatusControl({ banner, onDismiss }: { banner: ShellBanner; onDismiss: () => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  usePopoverInitialFocus(open, ".shell-connection-popover");
  const action = banner.cta;
  const displayed = action && banner.id === "daemon-offline" ? {
    ...banner, cta: { ...action, onClick: () => { setOpen(false); action.onClick(); } },
  } : banner;
  return (
    <>
      <span role="status" className="sr-only">{banner.title}</span>
      <CovenButton ref={trigger} type="button" variant="ghost" className="shell-connection-trigger"
        aria-label={`Connection status — ${banner.title}`} title={banner.title}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="ph:plugs" width={16} aria-hidden /><span className="shell-connection-trigger__label">Connection</span>
      </CovenButton>
      <Popover open={open} onOpenChange={setOpen} anchorRef={trigger} placement="bottom-end"
        className="shell-connection-popover" ariaLabel="Connection status">
        <ShellBannerRow banner={displayed} onDismiss={() => {
          trigger.current?.closest(".shell-top")?.querySelector<HTMLElement>(".shell-top__bar input, .shell-top__bar button")?.focus();
          onDismiss();
        }} />
      </Popover>
    </>
  );
}

function ShellBannerStrip() {
  const { banners, dismissBanner } = useShellBanners();
  useEffect(() => {
    window.dispatchEvent(new Event("cave:native-webview-layout"));
  }, [banners]);
  const notices = banners.filter(banner => !DAEMON_SHELL_BANNER_IDS.includes(banner.id));
  if (notices.length === 0) return null;
  return (
    <section className="shell-banner-strip" aria-label="Notifications">
      <div className="shell-banner-stack workspace-notice-surface">
        {notices.map((banner) => (
          <ShellBannerRow key={banner.releaseNotes ? `${banner.id}:${banner.title}` : banner.id} banner={banner} onDismiss={() => { banner.onDismiss?.(); dismissBanner(banner.id); }} />
        ))}
      </div>
    </section>
  );
}

function ShellBannerRow({ banner, onDismiss }: { banner: ShellBanner; onDismiss: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const detailId = useId();
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const closeDetails = () => {
    setExpanded(false);
    detailTrigger.current?.focus();
  };
  usePopoverEscapeLayer(expanded, closeDetails);
  const { severity, title, detail, cta } = banner;
  const notes = banner.releaseNotes?.trim() ? banner.releaseNotes : undefined;
  const hasDetails = Boolean(detail || notes);
  const glyph = { warning: "ph:warning", error: "ph:warning-circle", info: "ph:info" } as const;

  useEffect(() => { window.dispatchEvent(new Event("cave:native-webview-layout")); }, [expanded]);

  return (
    <div className={`shell-banner shell-banner--${severity}`} onKeyDown={(event) => {
      if (expanded && event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeDetails();
      }
    }}>
      <div className="shell-banner__inner">
        <div className="shell-banner__message" role={severity === "error" ? "alert" : "status"}>
          <span className="shell-banner__mark" aria-hidden><Icon name={glyph[severity]} width={16} height={16} /></span>
          <span className="sr-only">{severity === "info" ? "Notice" : severity}. </span>
          <span className="shell-banner__title">{title}</span>
        </div>
        {(hasDetails || cta) && (
          <div className="shell-banner__actions">
            {hasDetails && (
              <DisclosureButton ref={detailTrigger} className="shell-banner__toggle" expanded={expanded} aria-controls={detailId} onClick={() => setExpanded(!expanded)}>
                {detail ? "Details" : "Release notes"}
              </DisclosureButton>
            )}
            {cta && <Button className="shell-banner__cta" variant="secondary" size="sm" onClick={cta.onClick}>{cta.label}</Button>}
          </div>
        )}
        <Button className="shell-banner__dismiss" variant="ghost" size="sm" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>
          <Icon name="ph:x" width={CAVE_ICON_SIZE.shellDismiss} height={CAVE_ICON_SIZE.shellDismiss} />
        </Button>
        {hasDetails && (
          <div className="shell-banner__detail" id={detailId} hidden={!expanded}>
            <DisclosureSection>
              {detail && <code>{detail}</code>}
              {notes && <ReleaseNotesText notes={notes} />}
            </DisclosureSection>
          </div>
        )}
      </div>
    </div>
  );
}
