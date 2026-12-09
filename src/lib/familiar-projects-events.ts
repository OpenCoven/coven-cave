/** Window event that asks the Familiar page to select its Projects section.
 *  `detail.familiarId`, when present, is whose access the request is about. */
export const FAMILIAR_OPEN_PROJECTS_EVENT = "cave:familiar-open-projects";

/** Window event that asks the Projects console to expand and scroll a specific
 *  project into view. `detail.root` is the project's (un-normalized) root;
 *  `detail.familiarId`, when present, is whose access to show for it. */
export const PROJECTS_FOCUS_PROJECT_EVENT = "cave:projects-focus-project";

/** Where a Projects handoff should land. Both fields are optional: with
 *  neither, the console opens for the familiar the page is already on. */
export type FamiliarProjectsTarget = {
  /** Project to expand and scroll to. */
  root?: string | null;
  /** Whose access the request is about: a refused chat can belong to a
   *  different familiar from the one the sidebar has active (#6451). */
  familiarId?: string | null;
};

// A retained latch backing FAMILIAR_OPEN_PROJECTS_EVENT. Every entry point
// (⌘9, /projects, global search, the Board inspector, a refused send) fires
// from a surface where the Familiar page is not mounted, and the page is lazy,
// so a fire-and-forget event can land before its listener subscribes; a lost
// race opened the page without its Projects section (cave-c2zf). The latch is
// set synchronously before the mode flips and consumed once by the page.
let pendingProjectsSection: { familiarId: string | null } | null = null;
export function markFamiliarProjectsPending(familiarId?: string | null): void {
  pendingProjectsSection = { familiarId: familiarId?.trim() || null };
}
/** Whether a Projects handoff is waiting for the Familiar page to mount. */
export function hasFamiliarProjectsPending(): boolean {
  return pendingProjectsSection !== null;
}
export function consumeFamiliarProjectsPending(): { familiarId: string | null } | null {
  const pending = pendingProjectsSection;
  pendingProjectsSection = null;
  return pending;
}

// Which project to expand and scroll to once that section opens. The latch
// above preserves the SECTION; this preserves the destination inside it.
//
// Two races drop a fire-and-forget PROJECTS_FOCUS_PROJECT_EVENT, and the
// second is not fixed by waiting longer:
//
//  1. Mount. The Familiar page is lazy, and ProjectsView is lazy inside it, so
//     on a cold or slow load neither listener is subscribed yet.
//  2. Data. ProjectsView's listener resolves `detail.root` against its loaded
//     `projects`, so an event arriving before that fetch settles finds no match
//     and is discarded even though the listener was subscribed.
//
// A retained latch covers both: set synchronously before the mode flips, and
// consumed once ProjectsView actually has rows to scroll to.
let pendingProjectFocusRoot: string | null = null;
let pendingProjectFocusFamiliarId: string | null = null;
export function markProjectFocusPending(root: string, familiarId?: string | null): void {
  pendingProjectFocusRoot = root.trim() || null;
  pendingProjectFocusFamiliarId = pendingProjectFocusRoot ? familiarId?.trim() || null : null;
}
export function consumeProjectFocusPending(): string | null {
  return consumeProjectFocusRequest()?.root ?? null;
}
/** The pending root together with the familiar it was asked for, if any. */
export function consumeProjectFocusRequest(): { root: string; familiarId: string | null } | null {
  const root = pendingProjectFocusRoot;
  const familiarId = pendingProjectFocusFamiliarId;
  pendingProjectFocusRoot = null;
  pendingProjectFocusFamiliarId = null;
  return root ? { root, familiarId } : null;
}

/**
 * Open Familiar → Projects from any surface.
 *
 * Sets both latches before the mode flips, then repeats the request as events
 * for a page that is already mounted. Callers do not navigate themselves.
 */
export function openFamiliarProjects(target: FamiliarProjectsTarget = {}): void {
  if (typeof window === "undefined") return;
  const root = target.root?.trim() || null;
  const familiarId = target.familiarId?.trim() || null;
  markFamiliarProjectsPending(familiarId);
  if (root) markProjectFocusPending(root, familiarId);
  window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "familiar" } }));
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent(FAMILIAR_OPEN_PROJECTS_EVENT, { detail: { familiarId } }));
    if (root) {
      window.dispatchEvent(new CustomEvent(PROJECTS_FOCUS_PROJECT_EVENT, { detail: { root, familiarId } }));
    }
  }, 0);
}
