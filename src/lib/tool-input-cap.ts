// Keep a long tool input readable once it is cut to size (#7104).
//
// Cutting the JSON text itself breaks it, and with it the file name, the diff
// and every field of the card. Cut the long values inside it instead, and say
// how much is missing.

import { PATH_KEYS } from "./tool-action.ts";

const WHOLE_KEYS = new Set<string>(PATH_KEYS);
const CUT_LINES = /… ([\d,]+) more lines? (?:not kept|truncated)$/;
const CUT_CHARACTERS = /… ([\d,]+) more characters not kept$/;
const LIMITS = [4_000, 2_000, 1_000, 500, 250, 120, 60] as const;

function cutValue(value: string, limit: number): string {
  if (value.length <= limit) return value;
  let head = value.slice(0, limit);
  // Never leave half of a surrogate pair behind.
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
  const lineEnd = head.lastIndexOf("\n");
  if (lineEnd > 0) {
    const kept = head.slice(0, lineEnd);
    // A value cut once already says how many lines it lost; keep counting from there.
    const missing = value.slice(lineEnd + 1).replace(/\n$/, "").split("\n").reduce((sum, line) => sum + cutLineCount(line), 0);
    return `${kept}\n… ${missing.toLocaleString("en-US")} more ${missing === 1 ? "line" : "lines"} not kept`;
  }
  const earlier = CUT_CHARACTERS.exec(value);
  const missing = earlier ? earlier.index - head.length + Number(earlier[1]!.replaceAll(",", "")) : value.length - head.length;
  return `${head}… ${missing.toLocaleString("en-US")} more characters not kept`;
}

function cutDeep(value: unknown, limit: number): unknown {
  if (typeof value === "string") return cutValue(value, limit);
  if (Array.isArray(value)) return value.map((entry) => cutDeep(entry, limit));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
      // A shortened path would name, and open, a different file.
      [key, typeof entry === "string" && WHOLE_KEYS.has(key) ? entry : cutDeep(entry, limit)]));
  }
  return value;
}

/** Fit a JSON object's text into `cap` as valid JSON, or null when it isn't an
 *  object or can't fit even with its values cut short. */
export function capToolInputJson(input: string, cap: number, size: (text: string) => number = (text) => text.length): string | null {
  if (!input.trimStart().startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return null;
  }
  for (const limit of LIMITS) {
    const text = JSON.stringify(cutDeep(parsed, limit), null, 2);
    if (size(text) <= cap) return text;
  }
  return null;
}

/** Lines a cut value left out, so a diff's counts still tell the truth. */
export function cutLineCount(line: string): number {
  const match = CUT_LINES.exec(line);
  return match ? Number(match[1]!.replaceAll(",", "")) : 1;
}
