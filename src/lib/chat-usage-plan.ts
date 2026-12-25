import { formatCost, formatTokens, type TurnUsage } from "./usage-format.ts";

export type ChatUsagePlanAvailability =
  | "authoritative"
  | "estimated"
  | "unconfigured"
  | "unavailable";

export type ChatUsagePlanPeriod = {
  id: "monthly";
  label: string;
  startsAt: string;
  endsAt: string;
};

export type ChatUsagePlanTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  costUsd: number;
};

export type ChatUsageUnit = "tokens" | "usd" | "percent";

export type ChatUsageWindow = {
  id: string;
  title: string;
  used: number;
  limit?: number;
  unit: ChatUsageUnit;
  usedPercent?: number;
  remainingPercent?: number;
  resetsAt?: string;
  resetDescription?: string;
  usageKnown: boolean;
  limitKnown: boolean;
};

/** One UTC day of the period: what this familiar and model used that day. */
export type ChatUsageDay = {
  /** UTC calendar day, YYYY-MM-DD. */
  date: string;
  totalTokens: number;
  costUsd: number;
};

export type ChatUsagePlanSnapshot = {
  model: string;
  planName?: string;
  availability: ChatUsagePlanAvailability;
  source: "provider" | "local-conversations";
  updatedAt: string;
  period: ChatUsagePlanPeriod;
  totals: ChatUsagePlanTotals;
  windows: {
    tokens?: ChatUsageWindow;
    cost?: ChatUsageWindow;
    /** Provider-reported quota buckets in percent, tightest first. */
    quota?: ChatUsageWindow[];
  };
  /** Usage per UTC day from the period's first day through today, zero-filled. */
  days?: ChatUsageDay[];
  /** Who reported `windows.quota` and for which group of models. */
  quota?: { provider: string; group: string };
};

export type TurnUsageLike = {
  usage?: TurnUsage;
  costUsd?: number;
  /** When the turn was written (ISO). Places the turn on its day. */
  createdAt?: string;
};

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function roundedPercent(used: number, limit: number): number {
  return Math.round((used / limit) * 100);
}

export function makeUsageWindow(args: {
  id: string;
  title: string;
  used: number;
  limit?: number;
  unit: ChatUsageUnit;
  resetsAt?: string;
  resetDescription?: string;
}): ChatUsageWindow {
  const rawUsed = finiteNonNegative(args.used) ?? 0;
  const limit = finiteNonNegative(args.limit);
  if (!limit || limit <= 0) {
    return {
      id: args.id,
      title: args.title,
      used: rawUsed,
      unit: args.unit,
      ...(args.resetsAt ? { resetsAt: args.resetsAt } : {}),
      ...(args.resetDescription ? { resetDescription: args.resetDescription } : {}),
      usageKnown: rawUsed > 0,
      limitKnown: false,
    };
  }

  const used = Math.min(rawUsed, limit);
  const usedPercent = Math.min(100, Math.max(0, roundedPercent(used, limit)));
  return {
    id: args.id,
    title: args.title,
    used,
    limit,
    unit: args.unit,
    usedPercent,
    remainingPercent: Math.max(0, 100 - usedPercent),
    ...(args.resetsAt ? { resetsAt: args.resetsAt } : {}),
    ...(args.resetDescription ? { resetDescription: args.resetDescription } : {}),
    usageKnown: true,
    limitKnown: true,
  };
}

export function aggregateTurnUsage(turns: TurnUsageLike[]): ChatUsagePlanTotals {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheCreationTokens = 0;
  let costUsd = 0;

  for (const turn of turns) {
    const usage = turn.usage;
    if (usage) {
      inputTokens += finiteNonNegative(usage.inputTokens) ?? 0;
      outputTokens += finiteNonNegative(usage.outputTokens) ?? 0;
      cacheReadTokens += finiteNonNegative(usage.cacheReadTokens) ?? 0;
      cacheCreationTokens += finiteNonNegative(usage.cacheCreationTokens) ?? 0;
    }
    costUsd += finiteNonNegative(turn.costUsd) ?? 0;
  }

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens,
    costUsd,
  };
}

const DAY_MS = 86_400_000;

/**
 * Tokens and cost per UTC day of the period, from its first day through the
 * day `now` falls on (or the period's last day), zero-filled. A turn stamped
 * after `now` still inside the period (clock skew) counts on the last day, so
 * the days always add up to the period's totals.
 */
export function usageDays(turns: TurnUsageLike[], period: ChatUsagePlanPeriod, now = new Date()): ChatUsageDay[] {
  const start = Date.parse(period.startsAt);
  const end = Date.parse(period.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const last = Math.min(end - 1, Math.max(start, now.getTime()));
  const count = Math.floor((last - start) / DAY_MS) + 1;
  const days: ChatUsageDay[] = Array.from({ length: count }, (_, index) => ({
    date: new Date(start + index * DAY_MS).toISOString().slice(0, 10),
    totalTokens: 0,
    costUsd: 0,
  }));
  for (const turn of turns) {
    const time = typeof turn.createdAt === "string" ? Date.parse(turn.createdAt) : Number.NaN;
    if (!Number.isFinite(time) || time < start || time >= end) continue;
    const day = days[Math.min(count - 1, Math.floor((time - start) / DAY_MS))];
    const totals = aggregateTurnUsage([turn]);
    day.totalTokens += totals.totalTokens;
    day.costUsd += totals.costUsd;
  }
  return days;
}

export function monthlyUsagePeriod(now = new Date()): ChatUsagePlanPeriod {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return {
    id: "monthly",
    label: "Monthly",
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
  };
}

export function buildChatUsagePlanSnapshot(args: {
  model: string;
  planName?: string;
  availability: ChatUsagePlanAvailability;
  source: ChatUsagePlanSnapshot["source"];
  updatedAt: string;
  period: ChatUsagePlanPeriod;
  totals: ChatUsagePlanTotals;
  tokenLimit?: number;
  costLimitUsd?: number;
  days?: ChatUsageDay[];
}): ChatUsagePlanSnapshot {
  const tokenWindow = makeUsageWindow({
    id: `${args.period.id}-tokens`,
    title: args.period.label,
    used: args.totals.totalTokens,
    limit: args.tokenLimit,
    unit: "tokens",
    resetsAt: args.period.endsAt,
  });
  const costWindow = makeUsageWindow({
    id: `${args.period.id}-cost`,
    title: args.period.label,
    used: args.totals.costUsd,
    limit: args.costLimitUsd,
    unit: "usd",
    resetsAt: args.period.endsAt,
  });

  return {
    model: args.model,
    ...(args.planName ? { planName: args.planName } : {}),
    availability: args.availability,
    source: args.source,
    updatedAt: args.updatedAt,
    period: args.period,
    totals: args.totals,
    windows: {
      tokens: tokenWindow,
      cost: costWindow,
    },
    ...(args.days ? { days: args.days } : {}),
  };
}

/** One provider quota bucket: how much is left, as the provider reports it. */
export type ProviderQuotaBucket = {
  id: string;
  title: string;
  /** 0 to 1. */
  remainingFraction: number;
  resetsAt?: string;
};

/** Attach provider-reported quota (the Antigravity CLI's groups, #6854) to a
 * local snapshot. The quota is authoritative: it comes from the provider,
 * not from Cave's transcripts. Buckets are kept tightest first. */
export function withProviderQuota(
  snapshot: ChatUsagePlanSnapshot,
  quota: { provider: string; group: string; buckets: readonly ProviderQuotaBucket[] },
): ChatUsagePlanSnapshot {
  const windows = quota.buckets
    .map((bucket) => makeUsageWindow({
      id: bucket.id,
      title: bucket.title,
      used: (1 - Math.min(1, Math.max(0, bucket.remainingFraction))) * 100,
      limit: 100,
      unit: "percent",
      resetsAt: bucket.resetsAt,
    }))
    .sort((a, b) => (a.remainingPercent ?? 100) - (b.remainingPercent ?? 100));
  if (windows.length === 0) return snapshot;
  return {
    ...snapshot,
    availability: "authoritative",
    source: "provider",
    windows: { ...snapshot.windows, quota: windows },
    quota: { provider: quota.provider, group: quota.group },
  };
}

function formatResetTime(iso: string | undefined): string | null {
  if (!iso) return null;
  const time = new Date(iso);
  if (!Number.isFinite(time.getTime())) return null;
  const soon = time.getTime() - Date.now() < 24 * 60 * 60 * 1000;
  return soon
    ? time.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : time.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatWindowValue(value: number, unit: ChatUsageUnit): string {
  if (unit === "percent") return `${Math.round(value)}%`;
  if (unit === "usd") return formatCost(value) ?? "$0.00";
  return `${formatTokens(value) ?? Math.round(value).toLocaleString()} tok`;
}

function formatWindowRatio(window: ChatUsageWindow): string | null {
  if (!window.limitKnown || window.limit === undefined || window.usedPercent === undefined) {
    return window.used > 0 ? `${formatWindowValue(window.used, window.unit)} used` : null;
  }
  const used = window.unit === "usd" ? (formatCost(window.used) ?? "$0.00") : (formatTokens(window.used) ?? String(window.used));
  const limit = window.unit === "usd" ? (formatCost(window.limit) ?? `$${window.limit.toFixed(2)}`) : (formatTokens(window.limit) ?? String(window.limit));
  return window.unit === "usd"
    ? `${window.usedPercent}% · ${used}/${limit}`
    : `${window.usedPercent}% · ${used}/${limit} tok`;
}

export function formatChatUsagePlanSummary(snapshot: ChatUsagePlanSnapshot | null | undefined): string | null {
  if (!snapshot || snapshot.availability === "unavailable") return "Usage unavailable";
  const tightest = snapshot.windows.quota?.[0];
  if (snapshot.quota && tightest?.remainingPercent !== undefined) {
    return `${snapshot.quota.group} ${tightest.remainingPercent}% left (${tightest.title})`;
  }
  const tokens = snapshot.windows.tokens;
  if (tokens?.limitKnown) {
    const ratio = formatWindowRatio(tokens);
    return ratio ? `${snapshot.planName ?? "Plan"} ${ratio}` : null;
  }
  const cost = snapshot.windows.cost;
  if (cost?.limitKnown) {
    const ratio = formatWindowRatio(cost);
    return ratio ? `${snapshot.planName ?? "Plan"} ${ratio}` : null;
  }
  const fallback = tokens ? formatWindowRatio(tokens) : null;
  if (fallback) return `Usage ${fallback}`;
  return snapshot.availability === "unconfigured" ? "No plan limits" : null;
}

export function chatUsagePlanTooltip(snapshot: ChatUsagePlanSnapshot | null | undefined): string | null {
  if (!snapshot) return null;
  if (snapshot.availability === "unavailable") return "Plan usage is unavailable.";
  if (snapshot.quota && snapshot.windows.quota?.length) {
    const buckets = snapshot.windows.quota.map((window) => {
      const reset = formatResetTime(window.resetsAt);
      return `${window.title} ${window.remainingPercent ?? 0}% left${reset ? `, resets ${reset}` : ""}`;
    });
    return [
      `${snapshot.quota.group} quota, reported by ${snapshot.quota.provider}`,
      ...buckets,
      `model ${snapshot.model}`,
    ].join(" · ");
  }
  const pieces = [
    snapshot.planName ? `plan ${snapshot.planName}` : "plan limits not configured",
    `model ${snapshot.model}`,
    `${snapshot.totals.inputTokens.toLocaleString()} input`,
    `${snapshot.totals.outputTokens.toLocaleString()} output`,
  ];
  if (snapshot.totals.cacheReadTokens > 0) pieces.push(`${snapshot.totals.cacheReadTokens.toLocaleString()} cache read`);
  if (snapshot.totals.cacheCreationTokens > 0) pieces.push(`${snapshot.totals.cacheCreationTokens.toLocaleString()} cache write`);
  if (snapshot.totals.costUsd > 0) pieces.push(formatCost(snapshot.totals.costUsd) ?? `$${snapshot.totals.costUsd.toFixed(4)}`);
  pieces.push(`resets ${new Date(snapshot.period.endsAt).toLocaleDateString()}`);
  if (snapshot.availability === "estimated") pieces.push("estimated from local chat transcripts");
  if (snapshot.availability === "unconfigured") pieces.push("add local plan limits to show percent used");
  return pieces.join(" · ");
}

/**
 * The chat header chip's text, or null when there is no chip. The chip shows
 * whenever this month has usage, with or without plan limits; with nothing
 * used and no limits there is nothing to say.
 */
export function usagePlanChipLabel(snapshot: ChatUsagePlanSnapshot | null | undefined): string | null {
  if (!snapshot) return null;
  if (snapshot.availability === "unconfigured") {
    const { totalTokens, costUsd } = snapshot.totals;
    if (totalTokens > 0) return `${formatTokens(totalTokens) ?? Math.round(totalTokens)} tok this month`;
    if (costUsd > 0) return `${formatCost(costUsd)} this month`;
    return null;
  }
  return formatChatUsagePlanSummary(snapshot);
}

export type UsagePlanMeter = {
  id: string;
  title: string;
  used: number;
  limit: number;
  /** 0 to 100, the share of the limit used. */
  percent: number;
  /** "1.2M of 3M tok · 40%" or "$4.20 of $10.00 · 42%". */
  text: string;
};

/** One meter per window that has a configured limit: tokens first, then spend. */
export function usagePlanMeters(snapshot: ChatUsagePlanSnapshot): UsagePlanMeter[] {
  const meters: UsagePlanMeter[] = [];
  for (const window of [snapshot.windows.tokens, snapshot.windows.cost]) {
    if (!window?.limitKnown || window.limit === undefined || window.usedPercent === undefined) continue;
    const usd = window.unit === "usd";
    const used = usd ? (formatCost(window.used) ?? "$0.00") : `${formatTokens(window.used) ?? Math.round(window.used)}`;
    const limit = usd ? (formatCost(window.limit) ?? `$${window.limit.toFixed(2)}`) : `${formatTokens(window.limit) ?? Math.round(window.limit)} tok`;
    meters.push({
      id: window.id,
      title: usd ? "Spend" : "Tokens",
      used: window.used,
      limit: window.limit,
      percent: window.usedPercent,
      text: `${used} of ${limit} · ${window.usedPercent}%`,
    });
  }
  return meters;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "June 3" for "2026-06-03". Spelled by hand so every engine reads it the same. */
export function usageDayLabel(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${MONTHS[month - 1] ?? ""} ${day}`.trim();
}

/** The tokens-per-day chart's one-sentence summary for assistive technology. */
export function summarizeUsageDays(days: ChatUsageDay[]): string {
  if (days.length === 0) return "Tokens per day this month: no days yet.";
  const total = days.reduce((sum, day) => sum + day.totalTokens, 0);
  const tokens = (n: number) => `${formatTokens(n) ?? Math.round(n)} tokens`;
  const peak = days.reduce((best, day) => (day.totalTokens > best.totalTokens ? day : best), days[0]);
  const used = days.filter((day) => day.totalTokens > 0).length;
  const peakText = peak.totalTokens > 0 ? `, most on ${usageDayLabel(peak.date)} with ${tokens(peak.totalTokens)}` : "";
  return `Area chart, tokens per day this month, ${days.length} ${days.length === 1 ? "day" : "days"}, ${used} with use, total ${tokens(total)}${peakText}.`;
}
