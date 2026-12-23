// Structured diff rendering for file-mutation tool calls (CHAT-D8-02).
//
// Edit/Write tool inputs arrive as pretty-printed JSON strings (see
// formatToolPayload/formatToolInputValue in chat-tool-events.ts): an Edit is
// `{"file_path": …, "old_string": …, "new_string": …}`. Rendering that JSON
// blob through SyntaxBlock buries the actual change. This module converts the
// payload into unified-diff-style text so the chat can render it with diff
// gutter chrome — the same way Claude Code shows every Edit as a before/after
// block.
//
// Deliberately NOT an LCS line differ: Edit old_string/new_string pairs are
// already minimal context by construction (the harness requires a unique
// match), so a full-block -/+ diff is faithful.

import { describeToolCall, toolFileChanges, toolInputRecord, toolPatchText, type ToolFileChange } from "./tool-action.ts";
import { isDiffFileHeader } from "./tool-edit-stat.ts";
import { cutLineCount } from "./tool-input-cap.ts";
import { toolCategory } from "./tool-visual.ts";

/** How each runtime names an edit's before and after text. */
const EDIT_PAIRS = [
  ["old_string", "new_string"], ["oldString", "newString"], ["old_str", "new_str"],
  ["oldText", "newText"], ["TargetContent", "ReplacementContent"],
] as const;
const EDIT_LISTS = ["edits", "ReplacementChunks", "replacements"] as const;
const CONTENT_KEYS = ["content", "new_source", "file_text", "CodeContent", "contents"] as const;

/** Cap rendered diff output; beyond this we truncate with a marker. */
const MAX_DIFF_LINES = 400;

type Rec = Record<string, unknown>;

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function prefixLines(text: string, prefix: "+" | "-"): string[] {
  // A trailing newline would otherwise render a spurious empty +/- row.
  if (text === "") return [];
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (!body) return [`${prefix}`];
  return body.split("\n").map((line) => `${prefix}${line}`);
}

/** -old/+new hunk body for one edit pair. Empty old_string (file-creation
 *  style edits) yields an all-plus hunk. */
function editHunk(oldString: string, newString: string): string[] {
  return [
    ...(oldString ? prefixLines(oldString, "-") : []),
    ...(newString ? prefixLines(newString, "+") : []),
  ];
}

function editPair(record: Rec): [string, string] | null {
  for (const [before, after] of EDIT_PAIRS) {
    const oldText = str(record[before]);
    const newText = str(record[after]);
    if (oldText !== undefined && newText !== undefined) return [oldText, newText];
  }
  return null;
}

/** One file of a Codex change set. An added or deleted file may arrive as its
 *  plain content; an updated one as unified-diff hunks. */
function changeDiff({ path, kind, diff = "" }: ToolFileChange): string[] {
  const hunks = kind === "update" || /^(@@|\+|-)/.test(diff)
    ? diff.replace(/\n$/, "").split("\n")
    : prefixLines(diff, kind === "add" ? "+" : "-");
  return [`--- a/${path}`, `+++ b/${path}`, ...hunks];
}

function capLines(lines: string[]): string {
  if (lines.length <= MAX_DIFF_LINES) return lines.join("\n");
  const hidden = lines.slice(MAX_DIFF_LINES);
  // Say how much of each side is missing, so the +/− counts still add up.
  const rest = (["-", "+"] as const).flatMap((sign) => {
    const count = hidden.reduce((sum, line) => line.startsWith(sign) && !isDiffFileHeader(line) ? sum + cutLineCount(line) : sum, 0);
    return count ? [`${sign}… ${count.toLocaleString("en-US")} more ${count === 1 ? "line" : "lines"} truncated`] : [];
  });
  return [...lines.slice(0, MAX_DIFF_LINES), ...rest].join("\n");
}

/**
 * Convert a file-mutation tool input payload into unified-diff-style text.
 *
 * Returns null for non-mutation tools, non-JSON input, or payload shapes we
 * don't recognise — callers fall back to their current raw rendering.
 */
export function toolInputAsDiff(name: string, input?: string | null): string | null {
  if (toolCategory(name) !== "edit") return null;
  const patch = toolPatchText(input);
  if (patch) return capLines(patch.split("\n"));
  const record = toolInputRecord(input);
  if (!record) return null;
  const file = describeToolCall(name, input).paths[0] ?? "file";

  const changes = toolFileChanges(record).filter((change) => change.diff);
  if (changes.length) return capLines(changes.flatMap(changeDiff));

  // Edit-like: { old_string, new_string } → -old/+new with a/b headers.
  const pair = editPair(record);
  if (pair) return capLines([`--- a/${file}`, `+++ b/${file}`, ...editHunk(...pair)]);

  // MultiEdit: { edits: [{ old_string, new_string }, …] } → one hunk per edit.
  const list = EDIT_LISTS.map((key) => record[key]).find(Array.isArray);
  if (list) {
    const edits = list.flatMap((edit) => {
      const change = edit && typeof edit === "object" ? editPair(edit as Rec) : null;
      return change ? [change] : [];
    });
    if (!edits.length) return null;
    const lines = [`--- a/${file}`, `+++ b/${file}`];
    edits.forEach((edit, i) => {
      lines.push(`@@ edit ${i + 1}/${edits.length} @@`);
      lines.push(...editHunk(...edit));
    });
    return capLines(lines);
  }

  // Write-like: { content } (or NotebookEdit's { new_source }) → all-plus.
  const content = CONTENT_KEYS.map((key) => str(record[key])).find((value) => value !== undefined);
  if (content !== undefined) {
    return capLines([`+++ b/${file}`, ...prefixLines(content, "+")]);
  }

  return null;
}

/**
 * Best-effort file path a tool call targets, for transcript display. Relative
 * paths are still useful here because mutation diffs should remain visible in
 * chat even when the Code workspace cannot open the file directly.
 */
export function toolTargetPath(name: string, input?: string | null): string | null {
  const action = describeToolCall(name, input);
  return ["read", "edit", "write"].includes(action.kind) ? action.paths[0] ?? null : null;
}

/**
 * Best-effort absolute file path a tool call targets, for click-to-open in the
 * Code workspace. Returns null for non-file tools, unparseable input, or when
 * no concrete absolute path is present (so callers render a plain, non-clickable
 * label rather than a dead link).
 */
export function toolTargetFile(name: string, input?: string | null): string | null {
  const path = toolTargetPath(name, input);
  return path && path.startsWith("/") ? path : null;
}
