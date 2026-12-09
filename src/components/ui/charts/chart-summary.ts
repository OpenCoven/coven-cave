/**
 * Text summaries for charts. Each chart is exposed to assistive technology as
 * one image with one sentence, so the sentence has to carry the data: what
 * kind of chart, how much is in it, and the values a sighted reader would take
 * away. Pure functions, no chart library, so they are cheap to test.
 */

export type SummaryFormat = (value: number) => string;

const plain: SummaryFormat = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, ""));

/** Past this many entries a summary names the largest ones and counts the rest. */
export const SUMMARY_ENTRY_LIMIT = 8;

function listEntries(entries: Array<{ label: string; text: string; value: number }>): string {
  if (entries.length <= SUMMARY_ENTRY_LIMIT) return entries.map((entry) => `${entry.label} ${entry.text}`).join(", ");
  const top = [...entries].sort((a, b) => b.value - a.value).slice(0, SUMMARY_ENTRY_LIMIT);
  return `largest ${top.map((entry) => `${entry.label} ${entry.text}`).join(", ")}, and ${entries.length - top.length} more`;
}

export function summarizeBars(data: Array<{ label: string; value: number }>, format: SummaryFormat = plain): string {
  const noun = data.length === 1 ? "bar" : "bars";
  return `Bar chart, ${data.length} ${noun}: ${listEntries(data.map((d) => ({ label: d.label, text: format(d.value), value: d.value })))}.`;
}

export function summarizeDonut(data: Array<{ label: string; value: number }>, format: SummaryFormat = plain): string {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const share = (value: number) => (total > 0 ? ` (${Math.round((value / total) * 100)}%)` : "");
  const noun = data.length === 1 ? "part" : "parts";
  return `Donut chart, ${data.length} ${noun}, total ${format(total)}: ${listEntries(
    data.map((d) => ({ label: d.label, text: `${format(d.value)}${share(d.value)}`, value: d.value })),
  )}.`;
}

export function summarizeTrend(
  series: Array<{ label: string; points: Array<{ x: number; y: number }> }>,
  { threshold, format = plain }: { threshold?: number; format?: SummaryFormat } = {},
): string {
  const parts = series
    .filter((s) => s.points.length > 0)
    .map((s) => {
      const ys = s.points.map((p) => p.y);
      const first = ys[0];
      const last = ys[ys.length - 1];
      return `${s.label} from ${format(first)} to ${format(last)}, low ${format(Math.min(...ys))}, high ${format(Math.max(...ys))}`;
    });
  const limit = threshold != null ? ` Threshold ${format(threshold)}.` : "";
  return `Trend chart, ${series.length} series: ${parts.join("; ")}.${limit}`;
}
