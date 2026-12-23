import { cutLineCount } from "./tool-input-cap.ts";

export const isDiffFileHeader = (line: string) => line.startsWith("+++") || line.startsWith("---");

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
