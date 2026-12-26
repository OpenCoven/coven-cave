"use client";

import "@/styles/dash-act.css";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { InboxItem, InboxMedia, LinkRef } from "@/lib/cave-inbox";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@opencoven/ui/components/ui/button";
import { SnoozeMenu } from "@/components/snooze-menu";
import { normalizeInboxTitle } from "@/lib/inbox-title";
import { groupToasts, MAX_VISIBLE_TOAST_GROUPS, MAX_VISIBLE_TOAST_GROUPS_PHONE } from "@/lib/toast-groups";
import { useIsMobile } from "@/lib/use-viewport";
import { TOAST_CLEARANCE_HEADER_SELECTOR, toastHeaderClearance } from "@/lib/toast-header-clearance";
import { Icon, type IconName } from "@/lib/icon";

export type Toast = {
  id: string;
  title: string;
  body?: string;
  itemId?: string;
  sessionId?: string | null;
  familiarId?: string | null;
  link?: LinkRef | null;
  iconName?: IconName;
  media?: InboxMedia | null;
  /** Inbox kind — drives announcement urgency (response-needed → assertive). */
  kind?: InboxItem["kind"];
  /** A workspace room Open goes to, such as the Research Desk. */
  surface?: { mode: `surface:${string}`; familiarId?: string };
  /** False for a report with nowhere to open, so it shows no Open. */
  openable?: boolean;
};

type Props = {
  toasts: Toast[];
  onDismiss: (id: string) => void;
  /**
   * Auto-hide timeout. Distinct from onDismiss (the explicit ✕): expiry means
   * the user may never have seen the toast, so the caller must NOT resolve or
   * acknowledge the underlying item — it stays unread in the bell. Falls back
   * to onDismiss when absent.
   */
  onExpire?: (id: string) => void;
  onSnooze: (toast: Toast, untilIso: string) => void;
  onOpen?: (toast: Toast) => void;
};

const AUTO_DISMISS_MS = 8_000;

/* Each kind wears its own tint — the daily report and familiar work carry
   presence, while time-critical kinds keep the warning hue. The icon chip is
   the toast's one flourish; everything else stays quiet surface. */
const KIND_ACCENT: Record<NonNullable<Toast["kind"]>, string> = {
  "daily-summary": "var(--accent-presence)",
  agent: "var(--accent-presence)",
  "response-needed": "var(--color-warning)",
  reminder: "var(--color-warning)",
  milestone: "var(--color-success)",
};

export function InboxToastStack({ toasts, onDismiss, onExpire, onSnooze, onOpen }: Props) {
  // Hover (with a hovering pointer) or focus anywhere inside a toast pauses
  // its auto-hide (WCAG 2.2.1) — content stopped vanishing mid-read.
  // Unpausing re-arms the full window, the generous simple option (no
  // per-toast remaining-time bookkeeping).
  const [pausedIds, setPausedIds] = useState<ReadonlySet<string>>(new Set());
  const setPaused = (ids: readonly string[], paused: boolean) =>
    setPausedIds((prev) => {
      if (ids.every((id) => prev.has(id) === paused)) return prev;
      const next = new Set(prev);
      for (const id of ids) {
        if (paused) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  // Auto-hide runs one timer per rendered group, not per raw toast — a
  // collapsed ×N card lives exactly one window and its members expire
  // together, instead of member timers re-arming the card one removal at a
  // time. Pausing any member (they always pause as a set) holds the group.
  const groups = useMemo(() => groupToasts(toasts), [toasts]);
  const isMobile = useIsMobile();
  const stackRef = useRef<HTMLDivElement>(null);
  useToastHeaderClearance(stackRef, toasts.length > 0);

  useEffect(() => {
    if (groups.length === 0) return;
    const expire = onExpire ?? onDismiss;
    const timers = groups
      .filter((g) => !g.ids.some((id) => pausedIds.has(id)))
      .map((g) => setTimeout(() => g.ids.forEach((id) => expire(id)), AUTO_DISMISS_MS));
    return () => timers.forEach(clearTimeout);
  }, [groups, pausedIds, onDismiss, onExpire]);

  if (toasts.length === 0) return null;

  const visible = groups.slice(0, isMobile ? MAX_VISIBLE_TOAST_GROUPS_PHONE : MAX_VISIBLE_TOAST_GROUPS);
  const overflow = groups.length - visible.length;

  return (
    // Geometry lives in dash-act.css, not in utilities here: the phone layout
    // has to clear the shell's top-right chrome, which a single desktop-shaped
    // set of utilities cannot express (cave-lcxc6).
    <div ref={stackRef} className="inbox-toast-stack">
      {visible.map((g) => {
        const t = g.lead;
        const title = normalizeInboxTitle(t.title);
        // A reply request is time-critical for the user — announce it
        // assertively; everything else stays polite.
        const urgent = t.kind === "response-needed";
        const dismissGroup = (fn: (id: string) => void) => g.ids.forEach(fn);
        return (
        <div
          key={t.id}
          role={urgent ? "alert" : "status"}
          aria-live={urgent ? "assertive" : "polite"}
          aria-atomic="true"
          // Hover-pause is for a pointer that can hover. A touch tap also
          // raises pointerenter, but the matching pointerleave only arrives
          // when the user taps somewhere else — so a stray tap on the card
          // (missing the ✕) pinned the auto-hide open indefinitely and the
          // "transient" notification became permanent. Gate on pointer type
          // and the touch case simply keeps its 8s window; keyboard users
          // still get an unbounded pause through onFocus below.
          onPointerEnter={(e) => { if (e.pointerType !== "touch") setPaused(g.ids, true); }}
          onPointerLeave={(e) => { if (e.pointerType !== "touch") setPaused(g.ids, false); }}
          onFocus={() => setPaused(g.ids, true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(g.ids, false);
          }}
          className="inbox-toast-card glass-overlay pointer-events-auto rounded-xl border border-[var(--border-strong)] p-3 shadow-2xl"
          style={{
            ["--toast-accent" as string]: KIND_ACCENT[t.kind ?? "reminder"],
          }}
        >
          <div className="mb-1 flex items-start gap-2.5">
            <span
              className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-[color-mix(in_oklch,var(--toast-accent)_14%,transparent)] text-[var(--toast-accent)]"
              aria-hidden
            >
              <Icon name={t.iconName ?? "ph:alarm-fill"} />
            </span>
            <span className="flex-1 break-words pt-0.5 text-[length:var(--text-base)] font-semibold leading-snug text-[var(--text-primary)]">
              {title}
              {g.count > 1 ? (
                <span className="ml-1.5 inline-block rounded-full bg-[color-mix(in_oklch,var(--toast-accent)_14%,transparent)] px-1.5 text-[length:var(--text-2xs)] font-semibold tabular-nums text-[var(--toast-accent)]">
                  {/* aria-label on a generic span is unreliably announced —
                      expose the name as visually-hidden text instead. */}
                  <span aria-hidden>×{g.count}</span>
                  <span className="sr-only">{`${g.count} matching notifications`}</span>
                </span>
              ) : null}
            </span>
            <IconButton
              icon="ph:x-bold"
              aria-label={`Dismiss: ${title}`}
              className="inbox-toast__dismiss"
              onClick={() => dismissGroup(onDismiss)}
            />
          </div>
          {t.media?.imageUrl ? (
            <img
              src={t.media.imageUrl}
              alt={t.media.alt}
              className="mb-2 h-24 w-full rounded-md border border-[var(--border-hairline)] object-cover"
            />
          ) : null}
          {t.body ? (
            <p className="mb-2.5 line-clamp-3 break-words pl-[34px] text-[length:var(--text-xs)] leading-relaxed text-[var(--text-secondary)]">{t.body}</p>
          ) : null}
          <div className="flex items-center justify-end gap-1.5">
            {/* Snooze brings an inbox item back later. A notice with no item
                behind it has nothing to bring back, so it offers none. */}
            {t.itemId && !t.itemId.startsWith("eph:") ? (
              <SnoozeMenu
                onSnooze={(untilIso) => onSnooze(t, untilIso)}
                triggerClassName="inbox-toast__action focus-ring rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              />
            ) : null}
            {onOpen && t.openable !== false ? (
              <Button
                type="button"
                variant="outline"
                density="compact"
                onClick={() => onOpen(t)}
                className="inbox-toast__action rounded-full border border-[color-mix(in_oklch,var(--toast-accent)_35%,transparent)] bg-[color-mix(in_oklch,var(--toast-accent)_12%,transparent)] text-[var(--toast-accent)] hover:bg-[color-mix(in_oklch,var(--toast-accent)_18%,transparent)]"
              >
                Open
              </Button>
            ) : null}
          </div>
        </div>
        );
      })}
      {overflow > 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="glass-overlay pointer-events-auto self-end rounded-full border border-[var(--border-hairline)] px-3 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] shadow-lg"
        >
          +{overflow} more in the bell
        </div>
      ) : null}
    </div>
  );
}

function toastIconForItem(item: InboxItem): IconName {
  if (item.kind === "daily-summary") return "ph:newspaper";
  if (item.kind === "response-needed") return "ph:chat-circle-dots-fill";
  if (item.kind === "agent") return "ph:magic-wand-fill";
  if (item.kind === "milestone") return "ph:trophy-fill";
  return "ph:alarm-fill";
}

export function toastFromItem(item: InboxItem): Toast {
  return {
    id: item.id,
    title: item.title,
    body: item.body,
    itemId: item.id,
    sessionId: item.sessionId,
    familiarId: item.familiarId,
    link: item.link,
    iconName: toastIconForItem(item),
    media: item.media,
    kind: item.kind,
  };
}

/**
 * Keep the stack below any surface header band that shares its column (#5531),
 * by publishing `--inbox-toast-clearance` for dash-act.css. Runs only while
 * toasts are showing; re-measures on resize, header resize, header class or
 * visibility changes, header transitions, and DOM changes (a mode switch swaps
 * the header underneath a visible toast). Inert or aria-hidden headers have
 * no reachable controls and don't count.
 */
function useToastHeaderClearance(stackRef: RefObject<HTMLDivElement | null>, active: boolean) {
  // Place a newly mounted toast before its first visible frame.
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!active || !stack) return;
    let frame = 0;
    // Re-observed only when the set of headers changes: observe() always
    // delivers one initial callback, so re-observing on every measure would
    // re-schedule a measure every frame.
    const headerObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    // A header can also appear or move without resizing or a DOM insertion: the
    // browser pane's toolbar stays mounted and slides in by class (a transform).
    const headerAttributes = new MutationObserver(schedule);
    let observed: HTMLElement[] = [];
    const measure = () => {
      frame = 0;
      const all = Array.from(document.querySelectorAll<HTMLElement>(TOAST_CLEARANCE_HEADER_SELECTOR))
        .filter((header) => !stack.contains(header));
      // Observed whether or not they count right now, so a header that becomes
      // visible or interactive later triggers a re-measure.
      const headers = all.filter((header) =>
        getComputedStyle(header).visibility !== "hidden" && !header.closest("[inert], [aria-hidden='true']"),
      );
      if (all.length !== observed.length || all.some((header, index) => header !== observed[index])) {
        headerObserver?.disconnect();
        headerAttributes.disconnect();
        headerObserver?.observe(stack);
        for (const header of all) {
          headerObserver?.observe(header);
          headerAttributes.observe(header, {
            attributes: true,
            attributeFilter: ["class", "style", "hidden", "inert", "aria-hidden"],
          });
        }
        observed = all;
      }
      const clearance = toastHeaderClearance(
        stack.getBoundingClientRect(),
        headers.map((header) => {
          const { left, right, top, bottom } = header.getBoundingClientRect();
          return {
            left, right, top, bottom,
            primaryToolbar: header.matches(".grimoire-graph-toolbar"),
          };
        }),
        window.innerHeight,
        stack.firstElementChild instanceof HTMLElement ? stack.firstElementChild.offsetHeight : 0,
      );
      if (clearance === null) stack.style.removeProperty("--inbox-toast-clearance");
      else stack.style.setProperty("--inbox-toast-clearance", `${clearance}px`);
    };
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    measure();
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    // A class toggle starts a transform transition; measure where it lands.
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target instanceof Element && event.target.matches(TOAST_CLEARANCE_HEADER_SELECTOR)) schedule();
    };
    document.addEventListener("transitionend", onTransitionEnd, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mutations.disconnect();
      headerObserver?.disconnect();
      headerAttributes.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("transitionend", onTransitionEnd, true);
      stack.style.removeProperty("--inbox-toast-clearance");
    };
  }, [stackRef, active]);
}
