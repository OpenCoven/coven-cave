import type { SessionRow } from "@/lib/types";

export type PulseDay = { key: string; label: string; count: number };

const DAY_MS = 24 * 60 * 60_000;

/**
 * UTC day key (YYYY-MM-DD) for an ISO timestamp — the same bucketing
 * {@link buildSessionPulse} uses, exported so session lists can be filtered
 * to a clicked pulse day. Null for missing/unparseable timestamps.
 */
export function sessionDayKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Bucket a familiar's sessions into per-day counts for the trailing `days`
 * window (oldest first, today last). Days are keyed by UTC date so they match
 * the sessions' ISO `updated_at` timestamps.
 */
export function buildSessionPulse(
  sessions: SessionRow[],
  familiarId: string,
  now: number,
  days = 14,
): PulseDay[] {
  const counts = new Map<string, number>();
  for (const session of sessions) {
    if (session.familiarId !== familiarId) continue;
    const key = sessionDayKey(session.updated_at);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from({ length: days }, (_, index) => {
    const daysBack = days - 1 - index;
    const day = new Date(now - daysBack * DAY_MS);
    const key = day.toISOString().slice(0, 10);
    return {
      key,
      label: day.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      count: counts.get(key) ?? 0,
    };
  });
}

export type PulseDelta = { current: number; previous: number; delta: number };

/**
 * Compare the newest half of a pulse window against the half before it —
 * e.g. for a 14-day pulse, this week's sessions vs the prior week's.
 */
export function pulseDelta(pulse: PulseDay[]): PulseDelta {
  const half = Math.floor(pulse.length / 2);
  const previous = pulse.slice(0, half).reduce((sum, day) => sum + day.count, 0);
  const current = pulse.slice(pulse.length - half).reduce((sum, day) => sum + day.count, 0);
  return { current, previous, delta: current - previous };
}

/** Total sessions across the pulse window. */
export function pulseTotal(pulse: PulseDay[]): number {
  return pulse.reduce((sum, day) => sum + day.count, 0);
}

/** "1 session" / "12 sessions" */
export function sessionCountLabel(count: number): string {
  return `${count.toLocaleString("en-US")} session${count === 1 ? "" : "s"}`;
}

/**
 * What a pulse chart says, in sentences, for assistive technology: whose
 * sessions, the span, the total, the newer half against the older one, and
 * the busiest day. A window with no sessions claims no busiest day.
 */
export function pulseSummary(pulse: PulseDay[], name: string): string {
  if (pulse.length === 0) return "";
  const total = pulseTotal(pulse);
  const parts = [
    `Sessions per day for ${name}, ${pulse[0].label} to ${pulse[pulse.length - 1].label}: ${sessionCountLabel(total)}.`,
  ];
  const half = Math.floor(pulse.length / 2);
  if (half > 0) {
    const { current, delta } = pulseDelta(pulse);
    const against =
      delta === 0
        ? `the same as the ${half} days before`
        : `${Math.abs(delta).toLocaleString("en-US")} ${delta > 0 ? "more" : "fewer"} than the ${half} days before`;
    parts.push(`${sessionCountLabel(current)} in the last ${half} days, ${against}.`);
  }
  const peak = Math.max(...pulse.map((day) => day.count));
  if (peak > 0) {
    // The most recent day wins a tie.
    const busiest = [...pulse].reverse().find((day) => day.count === peak);
    if (busiest) parts.push(`Busiest day ${busiest.label} with ${sessionCountLabel(peak)}.`);
  }
  return parts.join(" ");
}
