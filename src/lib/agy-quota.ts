// Antigravity CLI quota (#6854).
//
// `agy usage --json` prints one envelope whose `command.data.groups` lists
// quota groups ("Gemini Models", "Claude and GPT models"). Models in a group
// share its buckets: a weekly limit and a 5-hour limit, each reported as the
// fraction remaining and, once used, a reset time. Cave shows the group that
// holds the selected model on the usage chip.
//
// The output is untrusted: unknown windows keep AGY's own bucket name, a
// group without buckets is dropped, and anything malformed yields null.
// This module is client-safe: no Node imports.

export type AgyQuotaBucket = {
  id: string;
  /** "weekly", "5h", or a window this Cave does not know yet. */
  window: string;
  /** AGY's bucket name, used as the title for an unknown window. */
  name: string;
  /** 0 to 1. */
  remainingFraction: number;
  resetsAt?: string;
};

export type AgyQuotaGroup = {
  name: string;
  /** Model labels from the group's description, as `agy models` labels them. */
  models: string[];
  buckets: AgyQuotaBucket[];
};

const MAX_GROUPS = 16;
const MAX_BUCKETS = 8;

function text(value: unknown, max = 120): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  return cleaned || null;
}

function isoTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function groupModels(description: unknown): string[] {
  const listed = text(description, 2000)?.match(/models within this group:\s*(.+)$/i)?.[1];
  if (!listed) return [];
  return listed
    .split(",")
    .map((name) => name.trim().replace(/\.$/, ""))
    .filter(Boolean)
    .slice(0, 64);
}

/** Parse `agy usage --json` stdout. Null when it is not a usage report. */
export function parseAgyQuota(stdout: string): AgyQuotaGroup[] | null {
  let envelope: unknown;
  try {
    envelope = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const command = (envelope as { command?: { name?: unknown; data?: { groups?: unknown } } } | null)?.command;
  if (command?.name !== "usage" || !Array.isArray(command.data?.groups)) return null;
  const groups: AgyQuotaGroup[] = [];
  for (const rawGroup of command.data.groups.slice(0, MAX_GROUPS)) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const group = rawGroup as { name?: unknown; description?: unknown; buckets?: unknown };
    const name = text(group.name);
    if (!name || !Array.isArray(group.buckets)) continue;
    const buckets: AgyQuotaBucket[] = [];
    for (const rawBucket of group.buckets.slice(0, MAX_BUCKETS)) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const bucket = rawBucket as { id?: unknown; name?: unknown; window?: unknown; remaining_fraction?: unknown; reset_time?: unknown };
      const fraction = bucket.remaining_fraction;
      if (typeof fraction !== "number" || !Number.isFinite(fraction)) continue;
      const window = text(bucket.window, 32) ?? "unknown";
      const resetsAt = isoTime(bucket.reset_time);
      buckets.push({
        id: text(bucket.id, 64) ?? `${name}-${window}`,
        window,
        name: text(bucket.name) ?? window,
        remainingFraction: Math.min(1, Math.max(0, fraction)),
        ...(resetsAt ? { resetsAt } : {}),
      });
    }
    if (buckets.length) groups.push({ name, models: groupModels(group.description), buckets });
  }
  return groups;
}

/** The group that holds a model, by its `agy models` label. With no label
 * (the runtime default) or no match, the first group, which is AGY's own
 * default family. */
export function agyQuotaGroupFor(
  groups: readonly AgyQuotaGroup[],
  modelLabel: string | null | undefined,
): AgyQuotaGroup | null {
  const label = modelLabel?.trim().toLowerCase();
  if (label) {
    const match = groups.find((group) => group.models.some((model) => model.toLowerCase() === label));
    if (match) return match;
  }
  return groups[0] ?? null;
}

/** A bucket's window, as the chip names it. */
export function agyQuotaWindowTitle(bucket: Pick<AgyQuotaBucket, "window" | "name">): string {
  if (bucket.window === "weekly") return "weekly";
  if (bucket.window === "5h") return "5-hour";
  return bucket.name;
}
