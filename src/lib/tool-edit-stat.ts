export const isDiffFileHeader = (line: string) => line.startsWith("+++") || line.startsWith("---");

const CUT_LINES = /… ([\d,]+) more lines? (?:not kept|truncated)$/;

/** Lines a cut value left out, so a diff's counts still tell the truth. */
export function cutLineCount(line: string): number {
  const match = CUT_LINES.exec(line);
  return match ? Number(match[1]!.replaceAll(",", "")) : 1;
}

export function cutLinesMarker(count: number, reason: "not kept" | "truncated" = "not kept"): string {
  return `… ${count.toLocaleString("en-US")} more ${count === 1 ? "line" : "lines"} ${reason}`;
}

/** What stands in for hidden diff lines: how much of each side is missing, so
 *  the +/− counts still add up. */
export function hiddenDiffLines(hidden: readonly string[], reason?: "not kept" | "truncated"): string[] {
  return (["-", "+"] as const).flatMap((sign) => {
    const count = hidden.reduce((sum, line) => line.startsWith(sign) && !isDiffFileHeader(line) ? sum + cutLineCount(line) : sum, 0);
    return count ? [`${sign}${cutLinesMarker(count, reason)}`] : [];
  });
}

// Count insertions/deletions from a unified-diff string (output of toolInputAsDiff).
export function diffStat(diff: string): { insertions: number; deletions: number } {
  let insertions = 0, deletions = 0;
  for (const line of diff.split("\n")) {
    if (isDiffFileHeader(line)) continue;
    if (line.startsWith("+")) insertions += cutLineCount(line);
    else if (line.startsWith("-")) deletions += cutLineCount(line);
  }
  return { insertions, deletions };
}
