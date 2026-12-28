import type { ToolStatus } from "./chat-tool-state.ts";
// Pure model for the tool-activity card the Chat.dc.html hybrid draws (2a ④,
// "Tool use, skills and capabilities as components"):
//
//   • BATCHES — a real agent fires a block of calls, writes some prose, then
//     fires again. The design bands each block with its own tinted header
//     (batch index · what ran · how it ran · how long).
//   • SKILLS — the eyebrow row above the card, one chip per skill or MCP
//     server the turn actually reached for, with its call count.
//
// Everything here is derived from the transcript's own ToolEvent[] — no new
// plumbing, no fetch, no invented facts. `textOffset` (the length of the turn
// text when a tool's first event arrived) is the honest batch signal: calls
// issued in one block share an offset, and the offset only moves once the
// model has streamed more prose. Turns persisted before that field existed all
// land in one batch, which the card renders without any batch chrome at all.
//
// Deliberately dependency-free apart from the shared tool-category map, so it
// is unit-testable with bare node and can never disagree with the rows it
// annotates.

import { describeToolCall, toolServerLabel, type ToolActionKind } from "@/lib/tool-action";
import { mcpToolName, toolCategory, type ToolCategory } from "@/lib/tool-visual";

/** Minimal structural slice of chat-turn-state's ToolEvent the model reads. */
export type BatchTool = {
  id: string;
  name: string;
  input?: string;
  status: ToolStatus;
  durationMs?: number;
  textOffset?: number;
};

export type ToolBatch = {
  /** 1-based position of this batch within the turn. */
  index: number;
  /** Id of the batch's first tool — the row the header is rendered above. */
  headToolId: string;
  /** Every tool in the batch, in order. */
  toolIds: string[];
  /** Dominant category; drives the band's tint through data-tool-category. */
  category: ToolCategory;
  /** What was asked for — the distinct actions, in first-use order. */
  label: string;
  /** How it ran, in the design's short mono register. */
  mode: string;
  /** Summed wall time; absent when no tool in the batch reported one. */
  durationMs?: number;
};

/** A batch whose calls together took at least this long reads as long-running
 *  rather than as a count — the interesting fact about a 19-minute CI watch is
 *  the wait, not that it was one call. */
export const LONG_RUNNING_BATCH_MS = 60_000;

/** Distinct tool names shown in a batch label before it rolls up to "+N". */
const LABEL_NAME_CAP = 3;

/** Consecutive tools that share a `textOffset` were issued in one block.
 *  A tool with no offset joins the batch in progress rather than starting a
 *  new one, so a legacy turn (no offsets at all) is a single batch. */
export function toolBatches(tools: readonly BatchTool[]): ToolBatch[] {
  const groups: BatchTool[][] = [];
  let currentOffset: number | undefined;
  for (const tool of tools) {
    const offset = Number.isFinite(tool.textOffset) ? tool.textOffset : undefined;
    const startsBatch =
      groups.length === 0 ||
      (offset !== undefined && currentOffset !== undefined && offset !== currentOffset);
    if (startsBatch) {
      groups.push([tool]);
      currentOffset = offset;
    } else {
      groups[groups.length - 1]!.push(tool);
      if (currentOffset === undefined) currentOffset = offset;
    }
  }
  return groups.map((group, i) => {
    const durationMs = batchDuration(group);
    return {
      index: i + 1,
      headToolId: group[0]!.id,
      toolIds: group.map((t) => t.id),
      category: dominantCategory(group),
      label: batchLabel(group),
      mode: batchMode(group, durationMs),
      ...(durationMs !== undefined ? { durationMs } : {}),
    };
  });
}

/** The batch's own register: the most-used category, first-use order breaking
 *  ties, so a read+read+edit block reads as "read" and not as its last call. */
function dominantCategory(group: readonly BatchTool[]): ToolCategory {
  const counts = new Map<ToolCategory, number>();
  for (const tool of group) {
    const category = toolCategory(tool.name);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  let best: ToolCategory = toolCategory(group[0]!.name);
  let bestCount = 0;
  for (const tool of group) {
    const category = toolCategory(tool.name);
    const count = counts.get(category) ?? 0;
    if (count > bestCount) {
      best = category;
      bestCount = count;
    }
  }
  return best;
}

/** What was asked for: the distinct actions in the order the batch used them,
 *  rolled up past three so a wide fan-out stays one line. */
export function batchLabel(group: readonly BatchTool[]): string {
  const actions = group.map((tool) => describeToolCall(tool.name, tool.input));
  const names = [...new Set(actions.map((action) => action.plural))].map((many) => {
    const same = actions.filter((action) => action.plural === many);
    return same.length === 1 ? same[0]!.label : many;
  });
  if (names.length === 0) return "";
  if (names.length <= LABEL_NAME_CAP) return names.join(" · ");
  return `${names.slice(0, LABEL_NAME_CAP).join(" · ")} +${names.length - LABEL_NAME_CAP}`;
}

/** How it ran. The transcript records no start times, so this never claims
 *  parallelism it cannot see — it reports the shape it can: one call, N calls,
 *  or a batch whose wall time makes the wait the headline. */
function batchMode(group: readonly BatchTool[], duration: number | undefined): string {
  if (duration !== undefined && duration >= LONG_RUNNING_BATCH_MS) return "long-running";
  if (group.length === 1) return "single call";
  return `${group.length} calls`;
}

function batchDuration(group: readonly BatchTool[]): number | undefined {
  let total: number | undefined;
  for (const tool of group) {
    if (!Number.isFinite(tool.durationMs)) continue;
    total = (total ?? 0) + (tool.durationMs as number);
  }
  return total;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Past-tense phrases, in reading order: what was read, changed, then run. */
const DONE: ReadonlyArray<{ kinds: readonly ToolActionKind[]; byFile?: boolean; say: (count: number) => string }> = [
  { kinds: ["read"], byFile: true, say: (n) => `read ${plural(n, "file")}` },
  { kinds: ["list"], byFile: true, say: (n) => `listed ${plural(n, "folder")}` },
  { kinds: ["search"], say: (n) => `made ${plural(n, "search", "searches")}` },
  { kinds: ["edit", "write", "delete"], byFile: true, say: (n) => `changed ${plural(n, "file")}` },
  { kinds: ["run"], say: (n) => `ran ${plural(n, "command")}` },
  { kinds: ["page"], say: (n) => `opened ${plural(n, "web page")}` },
  { kinds: ["web-search"], say: (n) => `searched the web${n > 1 ? ` ${n} times` : ""}` },
  { kinds: ["agent"], say: (n) => `started ${plural(n, "agent")}` },
  { kinds: ["task"], say: () => "updated tasks" },
  { kinds: ["skill"], say: (n) => `used ${plural(n, "skill")}` },
  { kinds: ["mcp", "other"], say: (n) => `made ${plural(n, "other call")}` },
];

/**
 * What a run of calls did: "6 calls · read 2 files, changed 1 file, ran 3
 * commands". Every call is counted, but only finished work is described: a
 * refused or failed edit changed nothing, and a call with no known outcome
 * claims none (#7104). A command that exited with an error still ran.
 */
export function toolActivitySummary(tools: readonly BatchTool[]): string {
  if (tools.length === 0) return "";
  const actions = tools.map((tool) => ({ status: tool.status, action: describeToolCall(tool.name, tool.input) }));
  const phrases = DONE.flatMap(({ kinds, byFile, say }) => {
    const done = actions.filter(({ status, action }) =>
      kinds.includes(action.kind) && (status === "ok" || (status === "error" && action.kind === "run")));
    if (!done.length) return [];
    if (!byFile) return [say(done.length)];
    // The same file read twice is one file; a call that names none counts once.
    const files = new Set(done.flatMap(({ action }) => action.paths));
    const unnamed = done.reduce((sum, { action }) => sum + action.unnamedFiles, 0);
    return [say(files.size + unnamed + done.filter(({ action }) => !action.paths.length).length)];
  });
  // "1 call · made 1 other call" says nothing twice.
  const described = actions.some(({ action }) => action.kind !== "mcp" && action.kind !== "other");
  return [plural(tools.length, "call"), described ? phrases.join(", ") : ""].filter(Boolean).join(" · ");
}

/** The band's own duration, to the precision the number deserves: a batch of
 *  fast calls reads "0.4s" rather than the shared formatter's "0s", which
 *  claims the work took no time at all. Absent when nothing was reported. */
export function formatBatchDuration(durationMs: number | undefined): string {
  if (!Number.isFinite(durationMs) || (durationMs as number) < 0) return "";
  const ms = durationMs as number;
  if (ms < 1000) return `${Math.max(0.1, Math.round(ms / 100) / 10)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes ? `${hours}h ${restMinutes}m` : `${hours}h`;
}

export type TurnSkill = {
  /** Stable chip key — `skill:<name>` or `mcp:<server>`. */
  id: string;
  /** What to show: the skill's own name, or the MCP server's. */
  name: string;
  source: "skill" | "mcp";
  /** How many calls in this turn went through it. */
  calls: number;
};

/** The capabilities the turn actually reached for, in first-use order: skills
 *  invoked through the harness's Skill tool, then MCP servers named by their
 *  `mcp__<server>__<tool>` calls. A skill whose name cannot be read off its
 *  input yields no chip — an unnamed capability is worse than none. */
export function turnSkills(tools: readonly BatchTool[]): TurnSkill[] {
  const found = new Map<string, TurnSkill>();
  const bump = (id: string, name: string, source: TurnSkill["source"]) => {
    const existing = found.get(id);
    if (existing) existing.calls += 1;
    else found.set(id, { id, name, source, calls: 1 });
  };
  for (const tool of tools) {
    const raw = tool.name.trim();
    const lower = raw.toLowerCase();
    if (lower === "skill" || lower === "skills") {
      const name = skillNameFromInput(tool.input);
      if (name) bump(`skill:${name}`, name, "skill");
      continue;
    }
    const server = mcpToolName(raw)?.server;
    if (server) bump(`mcp:${server}`, toolServerLabel(server), "mcp");
  }
  return [...found.values()];
}

/** The skill's name as the harness passed it — `{"skill":"release-audit"}`,
 *  `{"command":"/release-audit"}`, or a bare name. Null when the payload does
 *  not say, so the chip row never guesses. */
function skillNameFromInput(input: string | undefined): string | null {
  const text = (input ?? "").trim();
  if (!text) return null;
  if (!text.startsWith("{")) return cleanSkillName(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  for (const key of ["skill", "name", "command", "skill_name", "skillName"]) {
    const value = record[key];
    if (typeof value === "string") {
      const name = cleanSkillName(value);
      if (name) return name;
    }
  }
  return null;
}

function cleanSkillName(value: string): string | null {
  const name = value.trim().replace(/^\/+/, "").split(/\s+/)[0] ?? "";
  return name || null;
}
