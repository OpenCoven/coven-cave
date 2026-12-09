/**
 * Pure derivations shared by the dashboard and Settings: daily session counts
 * for the dashboard, and display rows for the local space-usage scan. They are
 * clock-injected so they unit-test without a wall clock.
 */

import type { SessionRow } from "@/lib/types";
import type { SpaceUsageArea } from "@/lib/server/space-usage";

const DAY_MS = 86_400_000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function sessionDayMs(s: SessionRow): number | null {
  const raw = s.created_at ?? s.updated_at;
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

/** Count of non-archived sessions per day over the last `days`, oldest-first.
 *  `familiarId === null` counts across all familiars. */
export function sessionsPerDay(
  sessions: SessionRow[],
  familiarId: string | null,
  nowMs: number,
  days = 7,
): number[] {
  const todayStart = startOfDay(nowMs);
  const buckets = new Array(days).fill(0);
  for (const s of sessions) {
    if (s.archived_at) continue;
    if (familiarId !== null && s.familiarId !== familiarId) continue;
    const t = sessionDayMs(s);
    if (t === null) continue;
    const idx = days - 1 - Math.round((todayStart - startOfDay(t)) / DAY_MS);
    if (idx >= 0 && idx < days) buckets[idx] += 1;
  }
  return buckets;
}

// ─── Space usage (rows for the storage view) ─────────────────────────────────

export type SpaceUsageRow = {
  id: string;
  label: string;
  relPath: string;
  bytes: number;
  files: number;
  lastModifiedMs: number | null;
  truncated: boolean;
  /** 0–100 share of the total scanned bytes (for the inline bar). */
  sharePct: number;
  /** Where cleaning this area up happens, when a surface owns it. */
  href: string | null;
  actionLabel: string | null;
};

/** Cleanup destinations per area — the surface where the data is managed. */
const SPACE_ACTIONS: Record<string, { href: string; label: string }> = {
  conversations: { href: "/?mode=agents", label: "Review sessions" },
  workspaces: { href: "/?mode=agents", label: "Open familiars" },
  memory: { href: "/?mode=agents", label: "Manage memory" },
  knowledge: { href: "/?mode=agents", label: "Open vault" },
  journal: { href: "/?mode=journal", label: "Open journal" },
  // FlowView is retired; flow data is managed from the Schedules surface.
  // ?mode=flow now remaps to inbox in setMode anyway (cave-hyor) — link the
  // real destination directly.
  flows: { href: "/?mode=inbox", label: "Open schedules" },
  prompts: { href: "/?mode=marketplace", label: "Manage prompts" },
  skills: { href: "/?mode=marketplace", label: "Manage skills" },
};

/** Turn scanned areas into display rows: drop missing/empty areas, compute the
 *  share of the total, and attach each area's cleanup destination. */
export function spaceUsageRows(areas: SpaceUsageArea[]): SpaceUsageRow[] {
  const present = areas.filter((a) => a.exists && a.files > 0);
  const total = present.reduce((sum, a) => sum + a.bytes, 0);
  return present.map((a) => ({
    id: a.id,
    label: a.label,
    relPath: a.relPath,
    bytes: a.bytes,
    files: a.files,
    lastModifiedMs: a.lastModifiedMs,
    truncated: a.truncated,
    sharePct: total > 0 ? Math.round((a.bytes / total) * 100) : 0,
    href: SPACE_ACTIONS[a.id]?.href ?? null,
    actionLabel: SPACE_ACTIONS[a.id]?.label ?? null,
  }));
}

/** Human byte size: 0 B, 512 B, 1.2 KB, 34 MB, 1.5 GB. One decimal under 10. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  const text = u === 0 ? String(Math.round(v)) : v < 10 ? v.toFixed(1) : String(Math.round(v));
  return `${text} ${units[u]}`;
}
