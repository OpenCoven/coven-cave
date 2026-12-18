// Classify unified GitHub diff hunks for the React review surface.

export type DiffLineType = "add" | "del" | "context" | "meta";

export type DiffLine = {
  type: DiffLineType;
  /** The raw line, including its leading +/-/space marker. */
  text: string;
  /** 1-based line number in the old file, or null for additions/headers. */
  oldNo: number | null;
  /** 1-based line number in the new file, or null for deletions/headers. */
  newNo: number | null;
};

const META_PREFIX =
  /^(@@|diff |index |--- |\+\+\+ |new file|deleted file|rename |similarity |old mode|new mode|Binary files)/;

/** Classify a single unified-diff line by its leading marker. */
export function classifyDiffLine(line: string): DiffLineType {
  if (META_PREFIX.test(line)) return "meta";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "context";
}

/**
 * Parse a unified-diff hunk (or multi-hunk patch) into classified rows with
 * old/new line numbers tracked across `@@ -a,b +c,d @@` headers. Trailing
 * newlines are trimmed so the row count matches the visible lines.
 */
export function parseDiff(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  if (!patch) return out;
  let oldNo = 0;
  let newNo = 0;
  for (const text of patch.replace(/\n+$/, "").split("\n")) {
    const type = classifyDiffLine(text);
    if (type === "meta") {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (m) {
        oldNo = Number.parseInt(m[1], 10);
        newNo = Number.parseInt(m[2], 10);
      }
      out.push({ type, text, oldNo: null, newNo: null });
      continue;
    }
    if (type === "add") {
      out.push({ type, text, oldNo: null, newNo: newNo++ });
    } else if (type === "del") {
      out.push({ type, text, oldNo: oldNo++, newNo: null });
    } else {
      out.push({ type, text, oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return out;
}

/** Count added/removed lines in a parsed diff (for the `+a −b` summary chip). */
export function diffStats(lines: DiffLine[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const l of lines) {
    if (l.type === "add") additions += 1;
    else if (l.type === "del") deletions += 1;
  }
  return { additions, deletions };
}

const DIFF_LINE_CLASS: Record<DiffLineType, string> = {
  add: "gh-diff__line gh-diff__line--add",
  del: "gh-diff__line gh-diff__line--del",
  context: "gh-diff__line gh-diff__line--ctx",
  meta: "gh-diff__line gh-diff__line--meta",
};

/** CSS class for a diff row of the given type. */
export function diffLineClass(type: DiffLineType): string {
  return DIFF_LINE_CLASS[type];
}
