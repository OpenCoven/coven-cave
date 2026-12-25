export type ShellPanelLayout = Record<string, number>;

// Fitted to the sidebar's content (2026-10-15). The rail card needs 145–171px
// at max-content, plus its 8px margin on each side: 175px of panel on macOS
// with the default font, 187px at the widest (Windows "Ctrl+N", Work Sans, the
// longest Room title "Research Desk"). Screen scale does not move it; the
// rail's text is set in px. The default is the narrowest width that clips
// nothing in that worst case, so it is also the minimum. Every label is a
// fixed registry title, so the maximum only leaves a little drag room.
export const SHELL_DETAIL_MIN_PX = 320;
export const SHELL_NAV_MIN_PX = 188;
export const SHELL_NAV_MAX_PX = 220;
export const SHELL_NAV_DEFAULT_PX = 188;

type ResolveShellDestinationLayoutOptions = {
  panelIds: string[];
  savedLayout: ShellPanelLayout | undefined;
  groupSize: number;
  defaultPanelPixels: Partial<Record<string, number>>;
  preferredNavPixels: number;
  collapsedNavPixels: number;
  isMobile: boolean;
};

const roundPercentage = (value: number) => Number.parseFloat(value.toFixed(3));
const LAYOUT_SUM_TOLERANCE = 0.1;
const COLLAPSED_PIXEL_TOLERANCE = 1;
const LEGACY_COLLAPSED_NAV_PX = 56;

export function resolveShellNavWidth(raw: string | null): number {
  if (raw === null || raw.trim() === "") return SHELL_NAV_DEFAULT_PX;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return SHELL_NAV_DEFAULT_PX;

  return Math.min(SHELL_NAV_MAX_PX, Math.max(SHELL_NAV_MIN_PX, parsed));
}

export function resolveShellNavOpenPreference(
  persistedOpen: boolean | null,
  defaultOpen: boolean,
): { open: boolean; shouldPersist: boolean } {
  return persistedOpen === null
    ? { open: defaultOpen, shouldPersist: true }
    : { open: persistedOpen, shouldPersist: false };
}

export type ShellNavSwipeIntent = "open" | "close";

export function resolveShellNavSwipe({
  intent,
  deltaX,
  deltaY,
  minDistance = 64,
  axisRatio = 1.25,
}: {
  intent: ShellNavSwipeIntent;
  deltaX: number;
  deltaY: number;
  minDistance?: number;
  axisRatio?: number;
}): ShellNavSwipeIntent | null {
  const horizontalDistance = Math.abs(deltaX);
  if (
    horizontalDistance < minDistance ||
    horizontalDistance < Math.abs(deltaY) * axisRatio
  ) {
    return null;
  }
  if (intent === "open" && deltaX > 0) return "open";
  if (intent === "close" && deltaX < 0) return "close";
  return null;
}

/** Nav policy names, mirrored from `ShellNavPolicy` in shell.tsx so this pure
 *  module stays importable from the plain node:assert test harness. */
export type ShellNavPolicyName =
  | "remembered"
  | "visit-collapsed"
  | "chat-contextual";

type ResolveShellNavPolicyHandoffOptions = {
  /** Policy the shell is leaving; null before the first render settles. */
  fromPolicy: ShellNavPolicyName | null;
  /** Policy the shell is entering. */
  toPolicy: ShellNavPolicyName;
  /** Nav open state the user can currently SEE, not what is persisted. */
  visibleNavOpen: boolean;
  /** `cave:shell:nav-open`, or null when it has never been written. */
  persistedOpen: boolean | null;
  /** True only when the persisted value came from a user-driven resize.
   *  First-run minimization also writes this key, and that write must not be
   *  mistaken for the user asking for a collapsed sidebar. */
  persistedFromUser: boolean;
};

/**
 * Hand the nav's visible open state across a policy change instead of
 * re-reading a preference the outgoing policy never maintained.
 *
 * `chat-contextual` force-opens the nav on entry and deliberately never writes
 * `cave:shell:nav-open` (the persistence branch in shell.tsx is gated on the
 * remembered policy). Meanwhile first-run minimization seeds that same key to
 * `false`. So a user sitting in Chat with an open sidebar has `false` on disk
 * without ever having collapsed anything — and clicking Home, which swaps to
 * the remembered policy, collapsed the sidebar out from under the click.
 *
 * Returns the state to adopt, or null to leave the existing remembered logic
 * alone. An explicit user collapse still wins: this only rescues the seeded
 * case.
 */
export function resolveShellNavPolicyHandoff({
  fromPolicy,
  toPolicy,
  visibleNavOpen,
  persistedOpen,
  persistedFromUser,
}: ResolveShellNavPolicyHandoffOptions): { open: boolean; persist: boolean } | null {
  if (fromPolicy !== "chat-contextual" || toPolicy !== "remembered") return null;
  // Nothing to carry: the user left Chat with the nav already closed.
  if (!visibleNavOpen) return null;
  // The user's own choice is authoritative — never overwrite it.
  if (persistedFromUser) return null;
  // Already open on disk; the remembered path will do the right thing.
  if (persistedOpen === true) return null;
  return { open: true, persist: true };
}

function isCompleteLayout(
  layout: ShellPanelLayout,
  panelIds = Object.keys(layout),
): boolean {
  if (
    panelIds.length < 2 ||
    !panelIds.every(
      (panelId) =>
        typeof layout[panelId] === "number" &&
        Number.isFinite(layout[panelId]) &&
        layout[panelId] >= 0,
    )
  ) {
    return false;
  }
  const sum = panelIds.reduce((total, panelId) => total + layout[panelId], 0);
  return Math.abs(sum - 100) <= LAYOUT_SUM_TOLERANCE;
}

export function isShellNavCollapsedLayout({
  layout,
  panelIds,
  groupSize,
  collapsedNavPixels,
}: {
  layout: ShellPanelLayout | undefined;
  panelIds: string[];
  groupSize: number;
  collapsedNavPixels: number;
}): boolean {
  if (
    !layout ||
    !isCompleteLayout(layout, panelIds) ||
    !Number.isFinite(groupSize) ||
    groupSize <= 0
  ) {
    return false;
  }
  const collapsedThreshold = Math.max(
    collapsedNavPixels,
    LEGACY_COLLAPSED_NAV_PX,
  );
  return ((layout.nav ?? 0) / 100) * groupSize <=
    collapsedThreshold + COLLAPSED_PIXEL_TOLERANCE;
}

export function resolveShellLayoutPersistence({
  isMobile,
  navCollapsed,
  layout,
  savedExpandedLayout,
  previousCollapsedLayout,
}: {
  isMobile: boolean;
  navCollapsed: boolean;
  layout: ShellPanelLayout;
  savedExpandedLayout: ShellPanelLayout | undefined;
  previousCollapsedLayout?: ShellPanelLayout;
}): ShellPanelLayout | undefined {
  const panelIds = Object.keys(layout);
  if (isMobile || !isCompleteLayout(layout, panelIds)) return undefined;
  if (!navCollapsed) {
    return Object.fromEntries(panelIds.map((panelId) => [panelId, layout[panelId]]));
  }
  if (
    !savedExpandedLayout ||
    !isCompleteLayout(savedExpandedLayout, panelIds) ||
    savedExpandedLayout.nav <= layout.nav + LAYOUT_SUM_TOLERANCE
  ) {
    return undefined;
  }

  const saved = Object.fromEntries(
    panelIds.map((panelId) => [panelId, savedExpandedLayout[panelId]]),
  );
  // The first collapsed callback only establishes a baseline. Later callbacks
  // apply list-like panel deltas to the saved expanded layout; detail remains
  // the flexible remainder and the expanded nav width never changes.
  if (!previousCollapsedLayout || !isCompleteLayout(previousCollapsedLayout, panelIds)) {
    return saved;
  }

  const merged = { ...saved };
  let assigned = merged.nav;
  for (const panelId of panelIds) {
    if (panelId === "nav" || panelId === "detail") continue;
    merged[panelId] = roundPercentage(
      saved[panelId] + layout[panelId] - previousCollapsedLayout[panelId],
    );
    assigned += merged[panelId];
  }
  merged.detail = roundPercentage(100 - assigned);
  return isCompleteLayout(merged, panelIds) ? merged : saved;
}

export function resolveShellDestinationLayout({
  panelIds,
  savedLayout,
  groupSize,
  defaultPanelPixels,
  preferredNavPixels,
  collapsedNavPixels,
  isMobile,
}: ResolveShellDestinationLayoutOptions): ShellPanelLayout | undefined {
  if (
    isMobile ||
    !Number.isFinite(groupSize) ||
    groupSize <= 0 ||
    panelIds.length === 0 ||
    !Number.isFinite(preferredNavPixels)
  ) {
    return undefined;
  }

  const savedLayoutIsComplete =
    savedLayout !== undefined && isCompleteLayout(savedLayout, panelIds);
  const savedNavIsCollapsed = isShellNavCollapsedLayout({
    layout: savedLayout,
    panelIds,
    groupSize,
    collapsedNavPixels,
  });
  const navPercentage = roundPercentage((preferredNavPixels / groupSize) * 100);

  const resolveLayout = (
    preserveSavedNonNavPanels: boolean,
  ): ShellPanelLayout | undefined => {
    const layout: ShellPanelLayout = {};
    const flexiblePanelIds: string[] = [];
    let assigned = navPercentage;

    for (const panelId of panelIds) {
      if (panelId === "nav" || panelId === "detail") continue;

      if (preserveSavedNonNavPanels) {
        layout[panelId] = savedLayout![panelId];
        assigned += layout[panelId];
        continue;
      }

      const defaultPixels = defaultPanelPixels[panelId];
      if (typeof defaultPixels === "number" && Number.isFinite(defaultPixels)) {
        const percentage = roundPercentage((defaultPixels / groupSize) * 100);
        layout[panelId] = percentage;
        assigned += percentage;
      } else {
        flexiblePanelIds.push(panelId);
      }
    }

    if (flexiblePanelIds.length > 0) {
      const flexibleSize = roundPercentage(
        (100 - assigned) / (flexiblePanelIds.length + 1),
      );
      for (const panelId of flexiblePanelIds) {
        layout[panelId] = flexibleSize;
        assigned += flexibleSize;
      }
    }

    const detailPercentage = roundPercentage(100 - assigned);
    if (detailPercentage <= 0) return undefined;
    layout.nav = navPercentage;
    layout.detail = detailPercentage;

    // react-resizable-panels' PanelGroup.setLayout() validates a keyed layout
    // object by zipping Object.values(layout) positionally against its
    // internal per-panel constraints array, which is ordered by panel
    // registration (DOM) order — it does not match by key. The loop above
    // inserts non-nav/detail panel keys before "nav" and
    // "detail", so an object built in that order silently validates each
    // panel's requested size against a DIFFERENT panel's min/max/collapsed
    // constraints. Rebuilding the object in panelIds' order (which mirrors
    // DOM order) keeps every value aligned with its own panel's constraints.
    const orderedLayout: ShellPanelLayout = {};
    for (const panelId of panelIds) {
      orderedLayout[panelId] = layout[panelId];
    }

    return isCompleteLayout(orderedLayout, panelIds) ? orderedLayout : undefined;
  };

  const preserveSavedNonNavPanels = savedLayoutIsComplete && !savedNavIsCollapsed;
  return (
    (preserveSavedNonNavPanels && resolveLayout(true)) ||
    resolveLayout(false)
  );
}
