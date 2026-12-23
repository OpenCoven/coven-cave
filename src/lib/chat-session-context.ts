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
  id: "calls" | "elapsed" | "tokens" | "cost";
  label: string;
  value: string;
  title: string;
  tint: ChatContextTint;
  detail?: ChatContextDetail;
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
    label: note.id === "unknown" ? "outcome unknown" : note.id,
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

export function chatContextStats(args: {
  turns?: ChatContextTurn[];
  usage?: TurnUsage;
  costUsd?: number;
  durationMs?: number;
}): ChatContextStat[] {
  const stats: ChatContextStat[] = [];
  const turns = args.turns ?? (args.durationMs
    ? [{ role: "assistant" as const, durationMs: args.durationMs }]
    : []);
  const details = chatContextDetails({ turns });
  if (details.calls) {
    // A unit, not a state (cave-dkdev): "done 28" read as a second status
    // beside the pill one row up. The unit is "calls" (#6927 D3), the word
    // the run rail and the last-run summary use for the same count, which
    // includes every outcome; the title names the ones that did not succeed.
    const notes = callOutcomeNotes(callCounts(
      (args.turns ?? []).filter((turn) => turn.role === "assistant").flatMap((turn) => turn.tools ?? []).map((tool) => tool.status),
    ));
    stats.push({
      id: "calls",
      label: "calls",
      value: details.calls.value,
      tint: "success",
      title: [`${details.calls.value} tool ${details.calls.value === "1" ? "call" : "calls"}`, ...notes.map((note) => note.text)].join(" · "),
      detail: details.calls,
    });
  }
  if (details.elapsed) {
    // "active", not "elapsed" (cave-dkdev). This value is the SUM of assistant
    // turn durations — time the run actually spent thinking and calling tools.
    // "Elapsed" names wall-clock, which is a different and much larger number
    // for any chat left open, so the old label promised a fact the value was
    // not. The list row states wall-clock separately, and says "open".
    stats.push({
      id: "elapsed",
      label: "active",
      value: details.elapsed.value,
      tint: "accent",
      title: `Active ${details.elapsed.value} — time spent working, not time since the chat opened`,
      detail: details.elapsed,
    });
  }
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
