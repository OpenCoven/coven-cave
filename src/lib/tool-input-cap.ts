// Keep a long tool input readable once it is cut to size (#7104).
//
// Cutting the JSON text itself breaks it, and with it the file name, the diff
// and every field of the card. Cut the long values inside it instead, and say
// how much is missing. An edit across several files keeps every file it can
// name, and counts the ones it can't.

import {
  fileChangeLines, filesNotKept, isHunkDiff, isPatchText, PATCH_FILES_NOT_KEPT, PATH_KEYS, toolFileChanges, toolInputRecord, toolPatchText,
} from "./tool-action.ts";
import { cutLineCount, cutLinesMarker, hiddenDiffLines } from "./tool-edit-stat.ts";

const WHOLE_KEYS = new Set<string>(PATH_KEYS);
const CUT_CHARACTERS = /… ([\d,]+) more characters not kept$/;
const LIMITS = [4_000, 2_000, 1_000, 500, 250, 120, 60] as const;

/** `text` is the longest a value may be, `files` how many of a set to keep. */
type Fit = { text: number; bodies: boolean; files: number };

function cutValue(value: string, limit: number): string {
  if (value.length <= limit) return value;
  let head = value.slice(0, limit);
  // Never leave half of a surrogate pair behind.
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
  // A value cut once already says how many lines it lost; keep counting from there.
  const missingLines = (rest: string) =>
    cutLinesMarker(rest.replace(/\n$/, "").split("\n").reduce((sum, line) => sum + cutLineCount(line), 0));
  const lineEnd = head.lastIndexOf("\n");
  if (lineEnd > 0) return `${head.slice(0, lineEnd)}\n${missingLines(value.slice(lineEnd + 1))}`;
  // The first line alone is too long: cut it, and still count the lines after it.
  const firstEnd = value.indexOf("\n");
  const line = firstEnd > 0 ? value.slice(0, firstEnd) : value;
  const earlier = CUT_CHARACTERS.exec(line);
  const missing = earlier ? earlier.index - head.length + Number(earlier[1]!.replaceAll(",", "")) : line.length - head.length;
  const cut = `${head}… ${missing.toLocaleString("en-US")} more characters not kept`;
  const rest = firstEnd > 0 ? value.slice(firstEnd + 1) : "";
  return rest ? `${cut}\n${missingLines(rest)}` : cut;
}

/** Whole diff lines up to `limit`, then how much of each side is missing. */
function cutDiffLines(lines: readonly string[], limit: number): string[] {
  let used = 0;
  let kept = 0;
  while (kept < lines.length && (used += lines[kept]!.length + 1) <= limit) kept += 1;
  return [...lines.slice(0, kept), ...hiddenDiffLines(lines.slice(kept))];
}

/** A patch keeps its file headers, which are what name the files. */
function cutPatch(patch: string, fit: Fit): string {
  const [begin = "", ...rest] = patch.trim().split("\n");
  const end = rest.at(-1)?.startsWith("*** End Patch") ? [rest.pop()!] : [];
  const files: { head: string[]; body: string[] }[] = [];
  let earlier = 0;
  for (const line of rest) {
    const gone = PATCH_FILES_NOT_KEPT.exec(line);
    if (gone) {
      earlier += Number(gone[1]!.replaceAll(",", ""));
      files.push({ head: [], body: [] });
    } else if (/^\*\*\* (?:Update|Add|Delete) File: /.test(line)) files.push({ head: [line], body: [] });
    else if (/^\*\*\* Move to: /.test(line)) files.at(-1)?.head.push(line);
    else files.at(-1)?.body.push(line);
  }
  const named = files.filter((file) => file.head.length);
  const loose = files.filter((file) => !file.head.length);
  const gone = earlier + Math.max(0, named.length - fit.files);
  return [
    begin,
    ...named.slice(0, fit.files).flatMap(({ head, body }) => [...head, ...cutDiffLines(body, fit.bodies ? fit.text : 0)]),
    ...(gone ? [`*** ${gone.toLocaleString("en-US")} more ${gone === 1 ? "file" : "files"} not kept`] : []),
    ...hiddenDiffLines([...named.slice(fit.files), ...loose].flatMap(({ body }) => body)),
    ...end,
  ].join("\n");
}

function cutChanges(record: Record<string, unknown>, fit: Fit): Record<string, unknown> {
  const changes = record.changes as unknown[];
  const cut = changes.slice(0, fit.files).map((change) => {
    const [named] = toolFileChanges({ changes: [change] });
    if (named?.diff === undefined) return cutDeep(change, fit);
    const lines = isHunkDiff(named) || !fit.bodies ? cutDiffLines(fileChangeLines(named), fit.bodies ? fit.text : 0) : null;
    return { ...(change as object), diff: lines ? lines.join("\n") : cutValue(named.diff, fit.text) };
  });
  const dropped = toolFileChanges({ changes: changes.slice(fit.files) });
  const earlier = filesNotKept(record);
  if (!dropped.length && !earlier) return { ...record, changes: cut };
  return { ...record, changes: cut, filesNotKept: {
    count: dropped.length + (earlier?.count ?? 0),
    kinds: [...new Set([...(earlier?.kinds ?? []), ...dropped.map((change) => change.kind)])],
    diff: hiddenDiffLines([...dropped.flatMap(fileChangeLines), ...(earlier?.diff ?? "").split("\n")]).join("\n"),
  } };
}

function cutDeep(value: unknown, fit: Fit): unknown {
  if (typeof value === "string") return isPatchText(value) ? cutPatch(value, fit) : cutValue(value, fit.text);
  if (Array.isArray(value)) return value.map((entry) => cutDeep(entry, fit));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (toolFileChanges(record).length) {
      const { changes, filesNotKept: gone, ...rest } = record;
      return { ...cutDeep(rest, fit) as object, ...cutChanges({ changes, ...(gone ? { filesNotKept: gone } : {}) }, fit) };
    }
    return Object.fromEntries(Object.entries(record).map(([key, entry]) =>
      // A shortened path would name, and open, a different file.
      [key, typeof entry === "string" && WHOLE_KEYS.has(key) ? entry : cutDeep(entry, fit)]));
  }
  return value;
}

/** Fit a tool's input into `cap`, or null when it is neither a JSON object nor
 *  a patch, or can't fit even with its values cut short. */
export function capToolInput(input: string, cap: number, size: (text: string) => number = (text) => text.length): string | null {
  const patch = isPatchText(input);
  let parsed: unknown = input;
  if (!patch) {
    if (!input.trimStart().startsWith("{")) return null;
    try {
      parsed = JSON.parse(input);
    } catch {
      return null;
    }
  }
  const attempt = (fit: Fit, indent?: number) => {
    const cut = cutDeep(parsed, fit);
    const text = patch ? cut as string : JSON.stringify(cut, null, indent);
    return size(text) <= cap ? text : null;
  };
  const all = Number.POSITIVE_INFINITY;
  for (const text of LIMITS) {
    const fitted = attempt({ text, bodies: true, files: all }, 2);
    if (fitted) return fitted;
  }
  const files = patch || !toolFileChanges(toolInputRecord(input)).length
    ? (toolPatchText(input)?.match(/^\*\*\* (?:Update|Add|Delete) File: /gm)?.length ?? 0)
    : toolFileChanges(toolInputRecord(input)).length;
  if (!files) return null;
  // Every file's name matters more than what changed inside it.
  const names = attempt({ text: 60, bodies: false, files: all });
  if (names) return names;
  let low = 1, high = files - 1, best: string | null = null;
  while (low <= high) {
    const keep = Math.floor((low + high) / 2);
    const fitted = attempt({ text: 60, bodies: false, files: keep });
    if (fitted) { best = fitted; low = keep + 1; } else high = keep - 1;
  }
  return best;
}
