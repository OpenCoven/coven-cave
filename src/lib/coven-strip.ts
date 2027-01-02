// The coven strip — who in the coven needs you, who is working, who is idle.
//
// The sidebar shows it directly under New chat (Lucian's skeleton mockup,
// 2026-12-25). It answers one question at a glance, "is anyone waiting on
// me?", without opening the Needs-you inbox.
//
// No new state. "Needs you" is read from the SAME list that drives the Chat
// row's chip (the unseen Needs-you items), so the strip's count, the Chat chip
// and the "now" card's "1 of N" can never disagree. "Working" is a familiar
// with a running session. Everyone else is idle.

import type { NeedsYouItem } from "./needs-you-inbox.ts";
import { sessionLifecycle } from "./session-lifecycle.ts";
import type { SessionRow } from "./types.ts";

export type CovenSealState = "needs-you" | "working" | "idle";

export type CovenSeal<F> = { familiar: F; state: CovenSealState };

export type CovenStripModel<F> = {
  /** At most `maxSeals`, needs-you first, then working. Idle familiars never
   *  get a seal: an idle seal is decoration, and the count already says it. */
  seals: CovenSeal<F>[];
  /** Familiars with a seal of their own that did not fit. */
  overflow: number;
  needsYou: number;
  working: number;
  idle: number;
};

export const COVEN_STRIP_MAX_SEALS = 5;

type FamiliarLike = { id: string };

/**
 * Sort the coven into the strip's three buckets.
 *
 * Order inside a bucket follows the familiar order the caller passes (the
 * user's own roster order), so seals do not reshuffle on every poll.
 */
export function covenStripModel<F extends FamiliarLike>(
  familiars: readonly F[],
  sessions: readonly SessionRow[],
  needsYouItems: readonly NeedsYouItem[],
  maxSeals: number = COVEN_STRIP_MAX_SEALS,
): CovenStripModel<F> {
  const waiting = new Set<string>();
  for (const item of needsYouItems) {
    if (item.familiarId) waiting.add(item.familiarId);
  }
  const running = new Set<string>();
  for (const session of sessions) {
    if (!session.familiarId || session.archived_at) continue;
    const lifecycle = sessionLifecycle({
      status: session.status,
      attention: session.attention,
      archived: false,
    });
    if (lifecycle === "running") running.add(session.familiarId);
  }

  const needs: CovenSeal<F>[] = [];
  const work: CovenSeal<F>[] = [];
  let idle = 0;
  for (const familiar of familiars) {
    if (waiting.has(familiar.id)) needs.push({ familiar, state: "needs-you" });
    else if (running.has(familiar.id)) work.push({ familiar, state: "working" });
    else idle += 1;
  }
  const marked = [...needs, ...work];
  return {
    seals: marked.slice(0, maxSeals),
    overflow: Math.max(0, marked.length - maxSeals),
    needsYou: needs.length,
    working: work.length,
    idle,
  };
}

/** Compact age for the "now" card: "now", "12m", "3h", "2d". */
export function covenAge(since: string | null, now: number): string | null {
  if (!since) return null;
  const started = Date.parse(since);
  if (!Number.isFinite(started)) return null;
  const minutes = Math.floor((now - started) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
