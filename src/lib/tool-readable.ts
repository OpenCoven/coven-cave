// Human-readable names for tool-call inputs and outputs.
//
// Names, order and kind for the fields of a tool's JSON: `file_path` reads
// "File" and comes first. tool-result.ts builds the card's blocks from these
// (#7260); chat-tool-card.tsx draws them.
//
// Pure and unit-tested.

/** Coarse render hint for a single field value. */
export type ReadableFieldKind =
  | "path"
  | "command"
  | "code"
  | "url"
  | "number"
  | "boolean"
  | "text"
  | "json";

// Render the most identifying keys first; everything else follows in payload
// order. Mirrors PREFERRED_KEYS in tool-arg-summary.ts but tuned for the full
// field list rather than a one-line summary.
const KEY_ORDER = [
  "file_path",
  "path",
  "notebook_path",
  "command",
  "pattern",
  "url",
  "query",
  "prompt",
  "description",
  "skill",
  "old_string",
  "new_string",
  "content",
  "new_source",
  "limit",
  "offset",
] as const;

// Nicer labels than a raw humanisation would produce. Keys not listed here fall
// back to humaniseKey().
const LABEL_OVERRIDES: Record<string, string> = {
  file_path: "File",
  path: "Path",
  notebook_path: "Notebook",
  command: "Command",
  pattern: "Pattern",
  url: "URL",
  query: "Query",
  prompt: "Prompt",
  description: "Description",
  skill: "Skill",
  old_string: "Find",
  new_string: "Replace with",
  new_str: "Replace with",
  old_str: "Find",
  content: "Content",
  new_source: "Content",
  limit: "Limit",
  offset: "Offset",
  todos: "To-dos",
  subagent_type: "Agent",
  glob: "Glob",
  output_mode: "Output mode",
  filePath: "File",
  target_file: "File",
  AbsolutePath: "File",
  TargetFile: "File",
  CommandLine: "Command",
  cmd: "Command",
  Cwd: "Folder",
  cwd: "Folder",
  workdir: "Folder",
  exit_code: "Exit code",
};

// Acronyms that should stay upper-cased after humanisation.
const ACRONYMS = new Set(["url", "uri", "id", "api", "ip", "sql", "json", "html", "css", "ui", "ux"]);

/** snake_case / kebab-case / camelCase → "Title case" with acronym fixups. */
export function humaniseKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2") // camelCase boundary
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return key;
  return words
    .map((word, i) => {
      if (ACRONYMS.has(word)) return word.toUpperCase();
      if (i === 0) return word.charAt(0).toUpperCase() + word.slice(1);
      return word;
    })
    .join(" ");
}

export function toolFieldLabel(key: string): string {
  return LABEL_OVERRIDES[key] ?? humaniseKey(key);
}

const URL_RE = /^(https?:\/\/|www\.)/i;
const CODE_KEYS = new Set(["old_string", "new_string", "old_str", "new_str", "oldString", "newString", "content", "new_source", "file_text", "patch", "patchText", "CodeContent", "TargetContent", "ReplacementContent"]);
const PATH_KEYS = new Set(["file_path", "path", "notebook_path", "cwd", "directory", "filePath", "target_file", "Path", "AbsolutePath", "TargetFile", "DirectoryPath", "SearchPath", "Cwd", "workdir"]);
const COMMAND_KEYS = new Set(["command", "CommandLine", "cmd"]);

export function toolValueKind(key: string, value: unknown): ReadableFieldKind {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (value !== null && typeof value === "object") return "json";
  const str = typeof value === "string" ? value : String(value ?? "");
  if (CODE_KEYS.has(key)) return "code";
  if (COMMAND_KEYS.has(key)) return "command";
  if (PATH_KEYS.has(key)) return "path";
  if (URL_RE.test(str.trim())) return "url";
  return "text";
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** A payload's entries, the most identifying keys first. */
export function orderedToolEntries(record: Record<string, unknown>): Array<[string, unknown]> {
  const orderIndex = (key: string): number => {
    const i = (KEY_ORDER as readonly string[]).indexOf(key);
    return i === -1 ? KEY_ORDER.length : i;
  };
  return Object.entries(record).sort(([a], [b]) => orderIndex(a) - orderIndex(b));
}

/**
 * Pretty-print a tool output payload. JSON outputs get 2-space indentation so
 * the structure is legible; everything else (logs, plain text, diffs) passes
 * through untouched.
 */
export function prettyToolOutput(output?: string | null): string {
  const raw = output ?? "";
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = tryParseJson(trimmed);
    if (parsed !== undefined) {
      try {
        return JSON.stringify(parsed, null, 2);
      } catch {
        return raw;
      }
    }
  }
  return raw;
}
