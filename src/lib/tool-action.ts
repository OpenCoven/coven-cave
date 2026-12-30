// One plain description of a tool call, whatever runtime made it (#7104).
//
// Every harness names its tools and their arguments differently: Claude's
// `Bash {command}`, Antigravity's `run_command {CommandLine}`, Codex's
// `/bin/zsh -lc '…'`, Grok's `read_file {target_file}`. The transcript shows
// what was done and to what, so all of them read "Run git status" or
// "Read notes.md". The runtime's own tool name stays in the open card.
//
// Pure: names and arguments in, words out. What happened to the call is its
// status, never this description, so the wording claims no outcome.

import type { ToolActivity } from "./chat-activity.ts";
import { runtimeDisplayLabel } from "./harness-adapters.ts";
import { toolArgSummary } from "./tool-arg-summary.ts";
import { bareToolName, mcpToolName, toolCategory, type ToolCategory } from "./tool-visual.ts";

export type ToolActionKind =
  | "read" | "list" | "search" | "edit" | "write" | "delete" | "run"
  | "page" | "web-search" | "agent" | "task" | "skill" | "mcp" | "other";

export type ToolAction = {
  kind: ToolActionKind;
  category: ToolCategory;
  /** The action, ready to stand before its target: "Run", "Read". */
  verb: string;
  /** The action for a set of calls: "Run commands". */
  plural: string;
  /** What it acts on, on one line. Empty when the runtime didn't say. */
  target: string;
  /** The action on its own: "Run a command". Safe where arguments must not show. */
  label: string;
  /** Verb and target, or the action on its own: "Run a command". */
  title: string;
  /** Files the call names, in order. */
  paths: string[];
  /** Files a shortened input counts but no longer names. */
  unnamedFiles: number;
};

const WORDS: Record<Exclude<ToolActionKind, "mcp" | "other">, { verb: string; one: string; many: string }> = {
  read: { verb: "Read", one: "Read a file", many: "Read files" },
  list: { verb: "List", one: "List a folder", many: "List folders" },
  search: { verb: "Search for", one: "Search files", many: "Search files" },
  edit: { verb: "Edit", one: "Edit a file", many: "Edit files" },
  write: { verb: "Write", one: "Write a file", many: "Write files" },
  delete: { verb: "Delete", one: "Delete a file", many: "Delete files" },
  run: { verb: "Run", one: "Run a command", many: "Run commands" },
  page: { verb: "Open", one: "Open a web page", many: "Open web pages" },
  "web-search": { verb: "Search the web for", one: "Search the web", many: "Search the web" },
  agent: { verb: "Start an agent:", one: "Start an agent", many: "Start agents" },
  task: { verb: "Update tasks:", one: "Update tasks", many: "Update tasks" },
  skill: { verb: "Use the skill", one: "Use a skill", many: "Use skills" },
};

/** How runtimes name the file or folder a call acts on. */
export const PATH_KEYS = [
  "file_path", "filePath", "path", "notebook_path", "target_file", "absolute_path",
  "Path", "AbsolutePath", "TargetFile", "DirectoryPath", "SearchPath", "SearchDirectory",
] as const;
const COMMAND_KEYS = ["command", "CommandLine", "cmd", "code"] as const;
const QUERY_KEYS = ["pattern", "query", "Query", "Pattern", "regex", "search_term", "glob_pattern"] as const;
const URL_KEYS = ["url", "Url", "URL"] as const;
const SKILL_KEYS = ["skill", "name", "command", "skill_name", "skillName"] as const;
const AGENT_KEYS = ["description", "goal", "agent", "prompt", "task"] as const;
const SALVAGED_KEYS = new Set<string>([...PATH_KEYS, ...COMMAND_KEYS, ...QUERY_KEYS, ...URL_KEYS]);

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A tool's arguments as an object. Chats saved before #7104 cut a long input
 * mid-JSON, so its file and command are read back out of what is left.
 */
export function toolInputRecord(input?: string | null): Rec | null {
  const raw = (input ?? "").trim();
  if (!raw.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    const salvaged: Rec = {};
    for (const [, key, value] of raw.matchAll(/"([A-Za-z_]\w*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
      if (!SALVAGED_KEYS.has(key!) || key! in salvaged) continue;
      try { salvaged[key!] = JSON.parse(`"${value}"`); } catch { /* an invalid escape names nothing */ }
    }
    return Object.keys(salvaged).length ? salvaged : null;
  }
}

function first(record: Rec | null, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === "string" && value.trim()) return value;
    if (Array.isArray(value) && value.length && value.every((part) => typeof part === "string")) return value.join(" ");
  }
  return "";
}

/** Codex names the files of one change set: `changes: [{ path, kind }]`. */
export type ToolFileChange = { path: string; kind: "add" | "delete" | "update"; diff?: string };
export function toolFileChanges(record: Rec | null): ToolFileChange[] {
  if (!Array.isArray(record?.changes)) return [];
  return record.changes.flatMap((change) => {
    if (!isRecord(change) || typeof change.path !== "string" || !change.path) return [];
    const kind = isRecord(change.kind) ? change.kind.type : change.kind;
    return [{
      path: change.path,
      kind: kind === "add" || kind === "delete" ? kind : "update" as const,
      ...(typeof change.diff === "string" ? { diff: change.diff } : {}),
    }];
  });
}

/** A change set cut to size counts the files it no longer names (#7104). */
export type FilesNotKept = { count: number; kinds: string[]; diff: string };
export function filesNotKept(record: Rec | null): FilesNotKept | null {
  const gone = record?.filesNotKept;
  if (!isRecord(gone) || typeof gone.count !== "number" || !(gone.count > 0)) return null;
  return {
    count: gone.count,
    kinds: Array.isArray(gone.kinds) ? gone.kinds.filter((kind) => typeof kind === "string") : [],
    diff: typeof gone.diff === "string" ? gone.diff : "",
  };
}

/** An added or deleted file may arrive as its plain content; an updated one as
 *  unified-diff hunks. */
export const isHunkDiff = ({ kind, diff = "" }: ToolFileChange) => kind === "update" || /^(@@|\+|-)/.test(diff);

/** One changed file's body as diff lines, without its file header. */
export function fileChangeLines(change: ToolFileChange): string[] {
  const body = (change.diff ?? "").replace(/\n$/, "");
  if (!body) return [];
  const sign = isHunkDiff(change) ? "" : change.kind === "add" ? "+" : "-";
  return body.split("\n").map((line) => `${sign}${line}`);
}

const PATCH_FILE = /^\*\*\* (Update|Add|Delete) File: (.+)$/gm;
export const PATCH_FILES_NOT_KEPT = /^\*\*\* ([\d,]+) more files? not kept$/m;
export const isPatchText = (text: string) => text.trimStart().startsWith("*** Begin Patch");

/** The patch text some runtimes pass instead of one file and its strings. */
export function toolPatchText(input?: string | null): string | null {
  const record = toolInputRecord(input);
  const text = record ? first(record, ["patch", "patchText", "input"]) : (input ?? "");
  return isPatchText(text) ? text.trim() : null;
}

/** Codex runs every command through a login shell. Show the command itself. */
export function plainCommand(command: string): string {
  const wrapped = /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+([\s\S]+)$/.exec(command.trim());
  if (!wrapped) return command.trim();
  const body = wrapped[1]!.trim();
  if (body.length > 1 && body.startsWith("'") && body.endsWith("'")) return body.slice(1, -1).replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'");
  if (body.length > 1 && body.startsWith('"') && body.endsWith('"')) return body.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
  return body;
}

const TARGET_CHARS = 80;
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
const clip = (value: string) => { const flat = oneLine(value); return flat.length <= TARGET_CHARS ? flat : `${flat.slice(0, TARGET_CHARS - 1)}…`; };

/** A path as the project sees it. Cut from the front, so its file name stays. */
export function displayToolPath(path: string, projectRoot?: string | null): string {
  const root = projectRoot?.replace(/\/+$/, "");
  const short = root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : root === path ? "the project folder" : path;
  if (short.length <= TARGET_CHARS) return short;
  const tail = short.slice(-(TARGET_CHARS - 2));
  const slash = tail.indexOf("/");
  return `…${slash >= 0 ? tail.slice(slash) : tail}`;
}

/** Looking in on a command, or steering a page or an agent already open, starts
 *  nothing: "ran 3 commands" must not count two status checks (#7104). */
const STEERS: ReadonlyArray<[RegExp, string]> = [
  [/^(command_?status|bash_?output|read_?terminal|get_(command|terminal)_output)$/, "Check a command"],
  [/^(send_?command_?input|write_?stdin)$/, "Send input to a command"],
  [/^kill_?(shell|bash)$/, "Stop a command"],
];
const steers = (name: string) => STEERS.find(([names]) => names.test(name))?.[1];

function actionKind(name: string, category: ToolCategory, record: Rec | null, changes: ToolFileChange[]): ToolActionKind {
  const n = bareToolName(name).toLowerCase();
  if (steers(n)) return "other";
  if (n === "skill" || n === "skills" || n === "skill_view") return "skill";
  if (category === "edit") {
    const kinds = new Set<string>([...changes.map((change) => change.kind), ...(filesNotKept(record)?.kinds ?? [])]);
    if (kinds.size === 1 && kinds.has("delete")) return "delete";
    if (kinds.size === 1 && kinds.has("add")) return "write";
    if (/^(delete|remove)/.test(n)) return "delete";
    return /(write|create)/.test(n) && !/todo/.test(n) ? "write" : "edit";
  }
  if (category === "read") return /^(ls|list)/.test(n) ? "list" : "read";
  if (category === "web") {
    if (/search/.test(n) && !first(record, URL_KEYS)) return "web-search";
    // A click, a scroll or a screenshot happens on a page that is already open.
    return first(record, URL_KEYS) || /(fetch|open|navigate|visit|goto|url|crawl|read.?browser.?page)/.test(n) ? "page" : "other";
  }
  if (category === "shell") return /javascript/.test(n) ? "other" : "run";
  if (category === "agent" && /^(manage|define|list|wait|close|send|stop)_/.test(n)) return "other";
  if (category === "search" || category === "agent" || category === "task" || category === "mcp") return category;
  return "other";
}

/** Describe a call from its tool name and arguments. */
export function describeToolCall(name: string, input?: string | null, projectRoot?: string | null): ToolAction {
  const record = toolInputRecord(input);
  const changes = toolFileChanges(record);
  const category = toolCategory(name);
  const kind = actionKind(name, category, record, changes);
  const patch = category === "edit" ? toolPatchText(input) ?? "" : "";
  const patchFiles = [...patch.matchAll(PATCH_FILE)].map((match) => match[2]!.trim());
  const path = first(record, PATH_KEYS);
  const paths = [...new Set(changes.length ? changes.map((change) => change.path) : patchFiles.length ? patchFiles : path ? [path] : [])];
  const unnamedFiles = changes.length ? filesNotKept(record)?.count ?? 0 : Number(PATCH_FILES_NOT_KEPT.exec(patch)?.[1]?.replaceAll(",", "") ?? 0);
  const fileCount = paths.length + unnamedFiles;
  const files = fileCount > 1 ? `${fileCount} files` : paths.length ? displayToolPath(paths[0]!, projectRoot) : "";

  if (kind === "mcp") {
    const mcp = mcpToolName(name);
    const verb = `Use ${mcp ? toolServerLabel(mcp.server) : "a connected tool"}`;
    const target = mcp?.tool ? words(mcp.tool) : "";
    return { kind, category, verb, plural: verb, label: verb, target, title: target ? `${verb}: ${target}` : verb, paths: [], unnamedFiles: 0 };
  }
  if (kind === "other") {
    const verb = steers(bareToolName(name).toLowerCase()) ?? `Use ${words(bareToolName(name)) || "a tool"}`;
    const target = clip(toolArgSummary(name, input));
    return { kind, category, verb, plural: verb, label: verb, target: target.startsWith("{") ? "" : target, title: verb, paths, unnamedFiles };
  }

  const action = record?.action;
  const raw = input?.trim().startsWith("{") ? "" : (input ?? "");
  let target = "";
  if (kind === "run") target = clip(plainCommand(first(record, COMMAND_KEYS) || raw));
  else if (kind === "search") target = clip(first(record, QUERY_KEYS)) || files;
  else if (kind === "web-search") target = clip(first(record, QUERY_KEYS) || (isRecord(action) ? first(action, QUERY_KEYS) : "") || raw);
  else if (kind === "page") target = clip(first(record, URL_KEYS) || raw).replace(/^https?:\/\//, "");
  else if (kind === "agent") target = clip(first(record, AGENT_KEYS));
  else if (kind === "skill") target = clip((first(record, SKILL_KEYS) || raw).replace(/^\/+/, ""));
  else if (kind === "task") target = clip(first(record, ["subject", "description", "title"]));
  else target = files || (kind === "read" || kind === "list" ? clip(raw) : "");
  const { verb, one, many } = WORDS[kind];
  return { kind, category, verb: target ? verb : one, plural: many, label: one, target, title: target ? `${verb} ${target}` : one, paths, unnamedFiles };
}

/** Names whose capitals a plain first letter would get wrong. */
const SERVER_NAMES: Record<string, string> = { github: "GitHub", gitlab: "GitLab", openai: "OpenAI", hubspot: "HubSpot", posthog: "PostHog", youtube: "YouTube" };

/** A connected tool's server as a name: `cua_repl` reads "Cua repl" (#7260). */
export function toolServerLabel(server: string): string {
  const plain = words(server);
  return SERVER_NAMES[plain] ?? (plain ? plain[0]!.toUpperCase() + plain.slice(1) : server);
}

function words(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-./]+/g, " ").trim().toLowerCase();
}

/** Cave has no approval receipt to show yet (#5765), so the card says that. */
export const APPROVAL_NOT_SHOWN = "This card can’t show who approved this call, or confirm what it changed.";

/** When a call was made. Some runtimes report a call only once it is over; the
 *  time Cave first saw that is when it ended, so it isn't offered as this. */
export function toolCalledAt(activity: Pick<ToolActivity, "firstObservedAt" | "terminalObservedAt"> | undefined): number | null {
  return activity && activity.terminalObservedAt !== activity.firstObservedAt ? activity.firstObservedAt : null;
}

/** Which familiar made a call, and when (#7172). Either part is left out when
 *  Cave didn't record it. */
export function toolCalledBy(familiar: string | null, time: string | null): string | null {
  if (!familiar) return time ? `Called ${time}.` : null;
  return time ? `Called by ${familiar}, ${time}.` : `Called by ${familiar}.`;
}

/** Who told Cave about a call, as a sentence (#7104). */
export function toolReportedBy(
  activity: { source: ToolActivity["source"]; producer: Pick<ToolActivity["producer"], "harness" | "version"> } | undefined,
): string {
  if (!activity) return "Cave has no record of what reported this call.";
  const { harness, version } = activity.producer;
  const runtime = `${runtimeDisplayLabel(harness)}${version ? ` ${version}` : ""}`;
  if (activity.source === "application") return `Noted by Cave while ${runtime} ran.`;
  return `Reported by ${activity.source === "hook-report" ? "a hook in " : ""}${runtime}${version ? "" : ", which didn’t give its version"}.`;
}
