import { isFamiliarConversation, recentSessionCount } from "@/lib/familiar-counts";
import { ritualStreak } from "@/lib/familiar-renown";
import type { Familiar, SessionRow } from "@/lib/types";

/** Whether the memory-file scan answered. Named for the question it asks, not
 *  for the store it used to also cover — the canonical vault is gone. */
export type MemoryAvailability = "ready" | "unavailable";

export type FamiliarFileMemoryStat = {
  familiarId?: string;
  relPath: string;
  /** Unread here. Absent from GET /api/memory?view=stats (#6774). */
  fullPath?: string;
  modified: string;
};

export type FamiliarCardStats = {
  memoryCount: number;
  memoryAvailability: MemoryAvailability;
  latestMemory: { title: string; updatedAt: string } | null;
  lastSessionAt: string | null;
  /** Every non-archived session attributed to the familiar. */
  sessionsTotal: number;
  sessionsLast7d: number;
  /** `COUNT_LABELS.recentSessions`: the shared 90-day definition (issue 6357). */
  sessionsLast90d: number;
  hasActiveSession: boolean;
  /**
   * Routine streak — consecutive UTC days with at least one session, ending
   * today (one-day grace while today is still young). 0 when broken; the
   * card renders that as an em dash, never as a reprimand.
   */
  streakDays: number;
  /**
   * Sessions per UTC day for the roster card's mini activity strip —
   * ACTIVITY_DAYS entries, oldest first, today last. Same UTC day bucketing
   * as the profile-card heatmap so both surfaces agree.
   */
  activity: number[];
};

const DAY_MS = 24 * 60 * 60_000;
const SEVEN_DAYS_MS = 7 * DAY_MS;
const FIVE_MINUTES_MS = 5 * 60_000;
/** Days shown by the roster card activity strip. */
export const ACTIVITY_DAYS = 14;

/** Roster card stats for a familiar with no loaded sessions or memory. */
export function emptyStats(
  memoryAvailability: MemoryAvailability = "unavailable",
): FamiliarCardStats {
  return {
    memoryCount: 0,
    memoryAvailability,
    latestMemory: null,
    lastSessionAt: null,
    sessionsTotal: 0,
    sessionsLast7d: 0,
    sessionsLast90d: 0,
    hasActiveSession: false,
    streakDays: 0,
    activity: new Array<number>(ACTIVITY_DAYS).fill(0),
  };
}

function sessionStartAt(session: SessionRow): string | null {
  return session.created_at ?? session.updated_at ?? null;
}

export function buildFamiliarCardStats(args: {
  familiars: Familiar[];
  sessions: SessionRow[];
  fileEntries?: FamiliarFileMemoryStat[];
  memoryAvailability: MemoryAvailability;
  now?: number;
}): Map<string, FamiliarCardStats> {
  const now = args.now ?? Date.now();
  const sevenCutoff = now - SEVEN_DAYS_MS;
  const activeCutoff = now - FIVE_MINUTES_MS;
  const todayIndex = Math.floor(now / DAY_MS);

  const sessionsByFamiliar = new Map<string, SessionRow[]>();
  for (const session of args.sessions) {
    if (session.archived_at) continue;
    const fid = session.familiarId;
    if (!fid) continue;
    const bucket = sessionsByFamiliar.get(fid) ?? [];
    bucket.push(session);
    sessionsByFamiliar.set(fid, bucket);
  }

  const fileMemoriesByFamiliar = new Map<string, FamiliarFileMemoryStat[]>();
  for (const entry of args.fileEntries ?? []) {
    if (!entry.familiarId) continue;
    const bucket = fileMemoriesByFamiliar.get(entry.familiarId) ?? [];
    bucket.push(entry);
    fileMemoriesByFamiliar.set(entry.familiarId, bucket);
  }

  const result = new Map<string, FamiliarCardStats>();
  for (const familiar of args.familiars) {
    const sessions = sessionsByFamiliar.get(familiar.id) ?? [];
    const fileMemories = fileMemoriesByFamiliar.get(familiar.id) ?? [];
    const hasDurableMemory = fileMemories.length > 0;
    const allTrackedMemorySourcesReady = args.memoryAvailability === "ready";

    let lastSessionAt: string | null = null;
    let lastSessionMs = -Infinity;
    let sessionsLast7d = 0;
    let hasActiveSession = false;
    const activity = new Array<number>(ACTIVITY_DAYS).fill(0);
    const activeDays = new Set<number>();
    for (const session of sessions) {
      const startedAt = sessionStartAt(session);
      if (!startedAt) continue;
      const ms = Date.parse(startedAt);
      if (!Number.isFinite(ms)) continue;
      if (ms > lastSessionMs) {
        lastSessionMs = ms;
        lastSessionAt = startedAt;
      }
      if (ms > sevenCutoff && isFamiliarConversation(session)) sessionsLast7d += 1;
      if (ms > activeCutoff) hasActiveSession = true;
      const dayIndex = Math.floor(ms / DAY_MS);
      activeDays.add(dayIndex);
      const daysAgo = todayIndex - dayIndex;
      if (daysAgo >= 0 && daysAgo < ACTIVITY_DAYS) {
        activity[ACTIVITY_DAYS - 1 - daysAgo] += 1;
      }
    }

    let latestMemory: FamiliarCardStats["latestMemory"] = null;
    let latestMs = -Infinity;
    for (const entry of fileMemories) {
      const ms = Date.parse(entry.modified);
      if (!Number.isFinite(ms)) continue;
      if (ms > latestMs) {
        latestMs = ms;
        latestMemory = { title: entry.relPath, updatedAt: entry.modified };
      }
    }

    result.set(familiar.id, {
      memoryCount: fileMemories.length,
      memoryAvailability:
        hasDurableMemory || allTrackedMemorySourcesReady ? "ready" : "unavailable",
      latestMemory,
      lastSessionAt,
      sessionsTotal: sessions.length,
      sessionsLast7d,
      sessionsLast90d: recentSessionCount(sessions, familiar.id, now),
      hasActiveSession,
      streakDays: ritualStreak(activeDays, todayIndex),
      activity,
    });
  }
  return result;
}
