"use client";

/**
 * Storage by area: one horizontal bar per area, ranked largest first, all on
 * one scale whose end is the largest area. The area's name and size sit on the
 * line above its bar, so a long name keeps the row's full width at phone size.
 *
 * A chart body: loaded with next/dynamic from settings-storage.tsx.
 */

import { Bar, BarChart, XAxis, YAxis, usePlotArea } from "recharts";

import { ChartContainer, ChartTooltip, chartA11yProps, chartColor, useChartMotion, type ChartConfig } from "@/components/ui/chart";
import { relativeTime } from "@/lib/relative-time";
import { STORAGE_ROW_HEIGHT, type StorageChartRow } from "@/lib/settings-storage-chart";

const BAR_SIZE = 8;
const NAME_SIZE = 12;

const config = { bytes: { label: "Size", color: "var(--chart-1)" } } satisfies ChartConfig;

/** The name and size line of every row, placed from the plot's own geometry. */
function RowText({ rows }: { rows: StorageChartRow[] }) {
  const plot = usePlotArea();
  if (!plot || rows.length === 0) return null;
  const band = plot.height / rows.length;
  return (
    <g className="settings-storage-chart__text" aria-hidden>
      {rows.map((row, index) => {
        const y = plot.y + band * index + band / 2 - BAR_SIZE / 2 - 6;
        return (
          <g key={row.key}>
            <text x={plot.x} y={y} fontSize={NAME_SIZE} className="settings-storage-chart__name">
              {row.label}
            </text>
            <text x={plot.x + plot.width} y={y} fontSize={NAME_SIZE} textAnchor="end" className="settings-storage-chart__size">
              {row.sizeText}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function StorageTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: StorageChartRow }> }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const changed = row.lastModifiedMs === null ? "Never" : relativeTime(new Date(row.lastModifiedMs).toISOString());
  const facts: Array<[string, string]> = [
    ["Size", row.sizeText],
    ["Files", row.filesText],
    ["Last changed", changed],
  ];
  return (
    <div className="cave-chart-tooltip settings-storage-chart__tip">
      <div className="cave-chart-tooltip__label">{row.label}</div>
      <div className="cave-chart-tooltip__rows">
        {facts.map(([label, value]) => (
          <div key={label} className="cave-chart-tooltip__row">
            <div className="cave-chart-tooltip__item">
              <div className="cave-chart-tooltip__name">
                <span>{label}</span>
              </div>
              <span className="cave-chart-tooltip__value">{value}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function StorageChartBody({ rows, summary }: { rows: StorageChartRow[]; summary: string }) {
  const motion = useChartMotion();
  const largest = Math.max(1, ...rows.map((row) => row.bytes));
  return (
    <ChartContainer config={config} height={rows.length * STORAGE_ROW_HEIGHT} className="settings-storage-chart">
      <BarChart data={rows} layout="vertical" barCategoryGap={0} margin={{ top: 0, right: 0, bottom: 0, left: 0 }} {...chartA11yProps(summary)}>
        <XAxis type="number" domain={[0, largest]} hide />
        <YAxis type="category" dataKey="key" hide />
        <ChartTooltip cursor={false} content={<StorageTooltip />} />
        {/* 4px rounded data end, square at the baseline. */}
        <Bar dataKey="bytes" fill={chartColor("bytes")} barSize={BAR_SIZE} radius={[0, 4, 4, 0]} minPointSize={2} {...motion} />
        <RowText rows={rows} />
      </BarChart>
    </ChartContainer>
  );
}
