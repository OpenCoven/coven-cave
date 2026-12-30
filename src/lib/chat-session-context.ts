import type { ToolStatus } from "./chat-tool-state.ts";
import { callCounts, callOutcomeNotes, callsLabel } from "./run-activity-counts.ts";
// Pure model for the chat session's slim context row (Chat.dc.html 2a ③).
//
// The row states what a machine decided about the last run — done, elapsed,
// tokens, cost — beneath the human title row (serif title + lifecycle
// actions). It used to also carry project/branch/model/cwd chips, but those
// duplicated the header's identity line one row up and were dropped as
// redundant chrome. Context-window fill lives in the composer meter alone
// (#5944): this row repeated it, and on a run total each copy read a different
// red.
//
// Kept free of React so the stat derivation is unit-testable and so the row
// never invents facts: every stat is dropped when its fact is unknown.

import { formatCost, formatTokens, type TurnUsage } from "./usage-format.ts";

/** Accent used for the stat dot. Maps to a CSS custom property in the
 *  stylesheet rather than a raw colour so themes stay in charge. */
export type ChatContextTint = "accent" | "success" | "warning" | "danger" | "muted";

export type ChatContextStat = {
  id: "tokens" | "cost";
  label: string;
  value: string;
  title: string;
  tint: ChatContextTint;
};

export type ChatContextDetailRow = {
  id: string;
  label: string;
  value: string;
  tint: ChatContextTint;
};

export type ChatContextDetail = {
  heading: string;
  rows: ChatContextDetailRow[];
};

export type ChatContextTurn = {
  role: "user" | "assistant" | "system";
  durationMs?: number;
  reasoning?: string;
  tools?: Array<{
    name: string;
    input?: string;
    status: ToolStatus;
    durationMs?: number;
  }>;
};

export type ChatContextDetails = {
  calls: (ChatContextDetail & { value: string }) | null;
  elapsed: (ChatContextDetail & { value: string }) | null;
};

/** Duration in the row's compact grammar: 38s · 4m 12s · 1h 03m. */
export function formatContextDuration(ms?: number): string | null {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${String(mins % 60).padStart(2, "0")}m`;
}

/** How long a finished reply took. Its row and the header share these words, so
 *  it reads the same in both. A reply that took any time never says "0s". */
export function formatReplyDuration(ms?: number): string | null {
  return formatContextDuration(ms ? Math.max(1_000, ms) : ms);
}

function positiveMs(value: number | undefined): number {
  return value != null && Number.isFinite(value) && value > 0 ? value : 0;
}


type ToolCategory = "shell" | "read" | "edit" | "github" | "search" | "other";

const TOOL_CATEGORY_ORDER: readonly ToolCategory[] = [
  "shell",
  "read",
  "edit",
  "github",
  "search",
  "other",
];

const TOOL_CATEGORY_TINT: Record<ToolCategory, ChatContextTint> = {
  shell: "success",
  read: "accent",
  edit: "warning",
  github: "accent",
  search: "muted",
  other: "muted",
};

function contextToolCategory(name: string, input?: string): ToolCategory {
  const haystack = `${name} ${input ?? ""}`.trim().toLowerCase();
  if (/(^|\s)gh\s|github|pull request|issue/.test(haystack)) return "github";
  if (/bash|shell|exec|terminal|command|script/.test(haystack)) return "shell";
  if (/edit|write|apply|patch|str_replace|create/.test(haystack)) return "edit";
  if (/grep|search|find|glob|\brg\b/.test(haystack)) return "search";
  if (/read|view|open|\bcat\b|\bls\b|\blist\b/.test(haystack)) return "read";
  return "other";
}

export function chatContextDetails(args: {
  turns?: ChatContextTurn[];
}): ChatContextDetails {
  const assistantTurns = (args.turns ?? []).filter((turn) => turn.role === "assistant");
  // Every call, whatever its outcome (#6927 item 5): the run rail and the
  // last-run summary count the same calls from the same model.
  const allTools = assistantTurns.flatMap((turn) => turn.tools ?? []);
  const outcomes = callCounts(allTools.map((tool) => tool.status));
  const counts = new Map<ToolCategory, number>();
  for (const tool of allTools) {
    const category = contextToolCategory(tool.name, tool.input);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const categoryRows = TOOL_CATEGORY_ORDER.flatMap((category) => {
    const count = counts.get(category) ?? 0;
    return count > 0
      ? [{
          id: category,
          label: category,
          value: callsLabel(count),
          tint: TOOL_CATEGORY_TINT[category],
        }]
      : [];
  });
  const outcomeRows: ChatContextDetailRow[] = callOutcomeNotes(outcomes).map((note) => ({
    id: note.id,
    label: note.id === "unknown" ? "without a result" : note.id,
    value: callsLabel(note.count),
    tint: note.id === "failed" ? "danger" : note.id === "running" ? "accent" : "warning",
  }));
  const calls = outcomes.calls > 0
    ? {
        heading: "Calls",
        value: String(outcomes.calls),
        rows: [...categoryRows, ...outcomeRows],
      }
    : null;

  let totalDuration = 0;
  let toolDuration = 0;
  let thinkingDuration = 0;
  for (const turn of assistantTurns) {
    const turnDuration = positiveMs(turn.durationMs);
    const turnToolDuration = (turn.tools ?? []).reduce(
      (sum, tool) => sum + positiveMs(tool.durationMs),
      0,
    );
    totalDuration += turnDuration;
    toolDuration += turnToolDuration;
    if (turn.reasoning?.trim()) {
      thinkingDuration += Math.max(0, turnDuration - turnToolDuration);
    }
  }
  toolDuration = Math.min(totalDuration, toolDuration);
  thinkingDuration = Math.min(Math.max(0, totalDuration - toolDuration), thinkingDuration);
  const idleDuration = Math.max(0, totalDuration - toolDuration - thinkingDuration);
  const elapsedRows: ChatContextDetailRow[] = [];
  const pushDuration = (id: string, label: string, value: number, tint: ChatContextTint) => {
    const formatted = formatContextDuration(value);
    if (formatted) elapsedRows.push({ id, label, value: formatted, tint });
  };
  pushDuration("thinking", "thinking", thinkingDuration, "accent");
  pushDuration("tools", "tools", toolDuration, "success");
  pushDuration("idle", "idle", idleDuration, "muted");
  const elapsedValue = formatContextDuration(totalDuration);
  const elapsed = elapsedValue
    ? { heading: "Active", value: elapsedValue, rows: elapsedRows }
    : null;

  return { calls, elapsed };
}

export type ChatRunTotals = {
  /** "4 calls · 4m 16s": the parts that are real, in one line. */
  line: string;
  title: string;
  details: ChatContextDetails;
};

/**
 * The whole chat's work in one line (#6927 item 4, D7). The run summary shows
 * it beside the last run's status, and its popover breaks it down.
 *
 * The time is the SUM of assistant turn durations (cave-dkdev): time spent
 * thinking and calling tools, not time since the chat opened. The run rail
 * states that one separately.
 */
export function chatRunTotals(turns: ChatContextTurn[]): ChatRunTotals | null {
  const details = chatContextDetails({ turns });
  const calls = details.calls ? callsLabel(Number(details.calls.value)) : null;
  const active = details.elapsed?.value ?? null;
  if (!calls && !active) return null;
  const notes = callOutcomeNotes(callCounts(
    turns.filter((turn) => turn.role === "assistant").flatMap((turn) => turn.tools ?? []).map((tool) => tool.status),
  ));
  return {
    line: [calls, active].filter(Boolean).join(" · "),
    title: `This chat: ${[
      calls ? `${details.calls?.value} tool ${details.calls?.value === "1" ? "call" : "calls"}` : null,
      ...notes.map((note) => note.text),
      active ? `${active} spent working` : null,
    ].filter(Boolean).join(" · ")}`,
    details,
  };
}

/** The last run's usage. Calls and active time are the run summary's. */
export function chatContextStats(args: {
  usage?: TurnUsage;
  costUsd?: number;
}): ChatContextStat[] {
  const stats: ChatContextStat[] = [];
  const total = args.usage ? args.usage.inputTokens + args.usage.outputTokens : 0;
  const tokens = total > 0 ? formatTokens(total) : null;
  if (tokens) {
    stats.push({
      id: "tokens",
      label: "tokens",
      value: tokens,
      tint: "muted",
      title: `${total.toLocaleString()} tokens on the last run`,
    });
  }
  const cost = formatCost(args.costUsd);
  if (cost) {
    stats.push({ id: "cost", label: "cost", value: cost, tint: "warning", title: `Last run cost ${cost}` });
  }
  return stats;
}
