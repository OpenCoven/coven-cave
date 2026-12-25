import type { Card } from "@/lib/cave-board-types";
import { createItem, loadInbox, markDone } from "@/lib/cave-inbox";
import { broadcastCreated, broadcastUpdated } from "@/lib/inbox-scheduler";
import { autoArchiveSessionsLocal, loadConfig, loadState } from "@/lib/cave-config";
import {
  ACTIVE_SESSION_STATUSES,
  normalizeChatAutoArchivePolicy,
  shouldAutoArchiveOnTaskCompletion,
  waitingOnPerson,
} from "@/lib/chat-auto-archive";
import { invalidateSessionsListCache } from "@/lib/server/sessions-list-cache";
import {
  archiveNudgeForCard,
  archiveNudgesToResolve,
  shouldCreateArchiveNudge,
} from "@/lib/task-archive-nudge";

/**
 * Server-side IO wiring for archive nudges. Pure decision logic lives in
 * `task-archive-nudge.ts`; this module reads/writes the inbox + cave state and
 * broadcasts to the inbox SSE stream. Every entry point is best-effort: a
 * failure here must never break the caller's primary operation (a lifecycle
 * transition or a session archive), so callers should not await-and-throw.
 */

/**
 * Emit the "ready to archive" nudge for a card that just reached the end of its
 * task execution lifecycle. No-op unless the card is `completed`, has a linked
 * chat session that isn't already archived, and has no active nudge already.
 * Returns the created item, or null when nothing was emitted.
 */
export async function emitArchiveNudge(card: Card) {
  try {
    const [{ items }, state] = await Promise.all([loadInbox(), loadState()]);
    const archivedSessionIds = Object.keys(state.sessionArchived ?? {});
    if (!shouldCreateArchiveNudge(card, items, archivedSessionIds)) return null;
    const input = archiveNudgeForCard(card);
    if (!input) return null;
    const item = await createItem(input);
    broadcastCreated(item);
    return item;
  } catch {
    return null;
  }
}

/**
 * Resolve (mark done) any active archive nudges for a session that was just
 * archived, so the "ready to archive" prompt disappears once the user acts.
 * Returns the number of nudges resolved.
 */
export async function resolveArchiveNudges(sessionId: string): Promise<number> {
  try {
    const { items } = await loadInbox();
    const pending = archiveNudgesToResolve(items, sessionId);
    let resolved = 0;
    for (const nudge of pending) {
      const updated = await markDone(nudge.id);
      if (updated) {
        broadcastUpdated(updated);
        resolved += 1;
      }
    }
    return resolved;
  } catch {
    return 0;
  }
}

const PENDING_KEY = Symbol.for("coven-cave.pending-task-archives");

/** Chats whose task finished while a reply was still being written. The list
 *  sweep archives them when the reply ends. Kept in memory only: after a
 *  restart the Inbox offer that was made at the same time still stands. */
export function pendingTaskArchives(): Set<string> {
  const store = globalThis as { [PENDING_KEY]?: Set<string> };
  return (store[PENDING_KEY] ??= new Set());
}

/** The chat's own list row, so completion judges "replying" and "waiting on a
 *  person" exactly as every other rule does. Imported on use: the list imports
 *  the sweeps, which import this module. */
async function sessionRow(sessionId: string) {
  const { computeSessionsList } = await import("@/lib/server/sessions-list");
  const { payload } = await computeSessionsList(true, null, false, { sweepArchives: false, enrichGit: false });
  return payload.sessions.find((row) => row.id === sessionId) ?? null;
}

/**
 * A card just reached the end of its execution lifecycle: either auto-archive
 * its linked chat (when the auto-archive policy opts in) or fall back to the
 * default "ready to archive" nudge. A chat that is replying is archived when
 * the reply ends; one that is kept, pinned or waiting on a person is only
 * offered. Best-effort — a failure here must never mask the successful
 * lifecycle transition.
 *
 * `offerWhenOff: false` leaves the Inbox alone unless the policy opts in, for a
 * person closing their own task on the board.
 */
export async function handleTaskCompletion(
  card: Card,
  { offerWhenOff = true }: { offerWhenOff?: boolean } = {},
): Promise<{ action: "archived" | "nudged" | "none" }> {
  try {
    const [config, state] = await Promise.all([loadConfig(), loadState()]);
    const policy = normalizeChatAutoArchivePolicy(config.chatAutoArchive);
    if (!offerWhenOff && !(policy.enabled && policy.archiveOnTaskCompletion)) return { action: "none" };
    const sessionId = typeof card.sessionId === "string" ? card.sessionId : null;
    if (
      card.lifecycle === "completed" &&
      shouldAutoArchiveOnTaskCompletion(sessionId, policy, {
        keep: state.sessionKeep,
        pinned: state.sessionPinned,
        extendedUntil: state.sessionArchiveExtendedUntil,
        archivedSessionIds: Object.keys(state.sessionArchived ?? {}),
      })
    ) {
      const row = await sessionRow(sessionId as string);
      if (row && ACTIVE_SESSION_STATUSES.has(row.status.toLowerCase())) {
        pendingTaskArchives().add(row.id);
      } else if (row && !waitingOnPerson(row.attention)) {
        const archived = await autoArchiveSessionsLocal([sessionId as string]);
        if (archived.size > 0) {
          invalidateSessionsListCache();
          await resolveArchiveNudges(sessionId as string);
          return { action: "archived" };
        }
      }
    }
  } catch {
    /* fall through to the nudge path */
  }
  const item = await emitArchiveNudge(card);
  return { action: item ? "nudged" : "none" };
}
