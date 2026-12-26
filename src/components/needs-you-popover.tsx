"use client";

/**
 * The Needs-you inbox — design handoff `Coven Cave Prototype.dc.html` frame 2c,
 * spec §4.4 and §7. It replaces the running-activity popover (cave-21rp).
 *
 * The change is an inversion, not a reskin. The old control answered "what is
 * running?" with a number that was never zero, so its badge stopped carrying
 * information and a 156-row list stopped being a popover. This one answers
 * "what is stopped on me?" — a list that is usually short and always
 * actionable, with the running count demoted to muted text in the footer.
 *
 * Three rules from the spec are load-bearing here:
 *   - The panel is 100% opaque `--bg-elevated`, NOT glass. The handoff's third
 *     P0 finding is transcript text reading through this exact popover.
 *   - Row tint is spent on awaiting/blocked only; failed carries a badge. A
 *     row-wide red field across every failure is the alarm wall being retired.
 *   - The badge counts actionable items only, and is absent at zero.
 *
 * All derivation is in `lib/needs-you-inbox.ts`; this file only draws it.
 */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAnnouncer } from "@/components/ui/live-region";
import { Icon } from "@/lib/icon";
import { fetchRunningActivity } from "@/lib/running-activity";
import {
  needsYouElsewhere,
  needsYouItems,
  unseenNeedsYouItems,
  consumeNeedsYouRequest,
  NEEDS_YOU_OPEN_EVENT,
  type NeedsYouItem,
} from "@/lib/needs-you-inbox";
import { markNeedsYouSeen } from "@/lib/needs-you-seen";
import { useNeedsYouSeen } from "@/lib/use-needs-you-seen";
import { useMinuteTick } from "@/lib/use-minute-tick";
import type { Familiar, SessionRow } from "@/lib/types";
import "@/styles/needs-you-trigger.css";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";

/**
 * The panel loads on first open, never on first paint.
 *
 * This trigger is mounted with Chat, so anything it imports
 * statically lands in first-load CSS for every route. The panel's stylesheet
 * measured 6.1 KB against a budget that had 20.2 KB of headroom, so eager
 * import spent nearly a third of what was left on markup nobody sees until
 * they click the bell.
 *
 * `ssr: false` because the panel is only ever reachable by a click: there is
 * no first paint of it to match, and the seen-set it renders against lives in
 * localStorage, which the server cannot read anyway.
 */
const NeedsYouPanel = dynamic(() => import("@/components/needs-you-panel"), {
  ssr: false,
});

function badgeText(count: number): string {
  // Capped at 99 per spec §6; the trigger's aria-label carries the exact count.
  return count > 99 ? "99+" : String(count);
}

type Props = {
  /** Every live session; the inbox derives its own rows (see needs-you-inbox.ts). */
  sessions: SessionRow[];
  /** Familiars, for display-name resolution on rows. */
  familiars: Familiar[];
  /** Open a session's transcript. */
  onOpenSession: (sessionId: string, familiarId: string | null) => void;
  /** Go to the sessions list — the browse surface, per spec §2. */
  onOpenSessions: () => void;
};

export function NeedsYouPopover({
  sessions,
  familiars,
  onOpenSession,
  onOpenSessions,
}: Props) {
  const keys = useKeySymbols();
  const [open, setOpen] = useState(false);
  const seen = useNeedsYouSeen();
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const { announce } = useAnnouncer();
  // Waits are drawn in minutes and days; re-read the clock on the same shared
  // tick the rest of the chrome uses rather than running a timer of our own.
  // The hook returns a counter, not an instant — the instant is derived here.
  const tick = useMinuteTick();
  const now = useMemo(() => Date.now(), [tick]);

  const all = useMemo(() => needsYouItems(sessions), [sessions]);
  const rows = useMemo(() => unseenNeedsYouItems(all, seen), [all, seen]);
  const elsewhere = useMemo(() => needsYouElsewhere(sessions), [sessions]);

  /**
   * The footer's running count, across every source — chats, Board tasks,
   * routine runs, Flow and Workflow runs.
   *
   * This inbox derives its ROWS from sessions, because attention evidence is
   * server-authored per session and nothing else carries it. But the running
   * total is the one number the retired popover knew that sessions alone do
   * not, so it is read from the same endpoint rather than quietly narrowed to
   * "running chats". Fetched only while the panel is open: it is context in a
   * footer, not a badge, so it does not justify a background poll.
   */
  const [crossSourceRunning, setCrossSourceRunning] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCrossSourceRunning(null);
    void fetchRunningActivity().then((payload) => {
      // A partial or failed read leaves this null and the footer falls back to
      // the session-derived count, which is true but narrower — better than a
      // total that silently drops a degraded source.
      if (!cancelled && payload) setCrossSourceRunning(payload.total);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const runningCount = crossSourceRunning ?? elsewhere.running;

  // ⇧⌘A opens the inbox. The binding lives in the workspace's global keydown
  // handler (a shortcut has to work from anywhere, including surfaces this
  // component is not on); it asks by event so the open state stays here.
  useEffect(() => {
    const onOpen = () => {
      consumeNeedsYouRequest();
      setOpen(true);
    };
    // Asked for from another page: Chat mounted after the event went out.
    if (consumeNeedsYouRequest()) setOpen(true);
    window.addEventListener(NEEDS_YOU_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(NEEDS_YOU_OPEN_EVENT, onOpen);
  }, []);

  const markAllSeen = useCallback(() => {
    const keys = rows.map((item) => item.seenKey);
    if (keys.length === 0) return;
    markNeedsYouSeen(seen, keys);
    announce(`Marked ${keys.length} ${keys.length === 1 ? "item" : "items"} seen.`);
  }, [rows, seen, announce]);

  const openItem = useCallback(
    (item: NeedsYouItem) => {
      // Opening a session clears it from the count (spec §7) — reading the ask
      // IS the dismissal, so the badge tracks what is genuinely unattended.
      markNeedsYouSeen(seen, [item.seenKey]);
      setOpen(false);
      onOpenSession(item.sessionId, item.familiarId);
    },
    [seen, onOpenSession],
  );

  const count = rows.length;

  return (
    <>
      {/* ONE trigger in every state, never a branch.
       *
       * The trigger stays mounted at zero — it is how you reach the empty state
       * and the ⇧⌘A binding, and unlike the retired running-activity control
       * there is nothing here to hide: a quiet trigger IS the zero reading.
       * What is absent at zero is the BADGE, which is the part that only means
       * something when it is rare.
       *
       * Its glyph is the raised hand the app already uses for "waiting on
       * you", not a bell: the notification bell sits beside it, and two
       * identical bells could not be told apart (#6243).
       *
       * Rendering two different buttons for the two cases would remount this
       * element on open, and `anchorRef` is what the popover positions
       * against — a fresh node on the same tick is a panel placed against a
       * stale rect. */}
      <button
        ref={anchorRef}
        type="button"
        className="menu-bar__status focus-ring needs-you-trigger"
        data-attention={count > 0 ? "true" : undefined}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          count > 0
            ? `Needs you, ${count} ${count === 1 ? "item" : "items"}`
            : `Needs you, nothing waiting. ${runningCount} running.`
        }
        title={platformizeHint(count > 0 ? `Needs you, ${count} · ⇧⌘A` : "Needs you · ⇧⌘A", keys)}
      >
        <Icon name="ph:hand-palm" width={22} height={22} aria-hidden />
        {count > 0 ? (
          <span className="menu-bar__badge needs-you-trigger__badge" aria-hidden>
            {badgeText(count)}
          </span>
        ) : null}
      </button>

      {open ? (
        <NeedsYouPanel
          open={open}
          setOpen={setOpen}
          anchorRef={anchorRef}
          rows={rows}
          count={count}
          familiars={familiars}
          now={now}
          runningCount={runningCount}
          idleCount={elsewhere.idle}
          markAllSeen={markAllSeen}
          openItem={openItem}
          onOpenSessions={onOpenSessions}
        />
      ) : null}
    </>
  );
}
