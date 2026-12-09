"use client";

/**
 * Context pressure across the window's thread reports: one horizontal bar per
 * reading, each measured against the number of reports. The reading's name is
 * on the axis and its count at the end of the row, so no bar depends on its
 * colour.
 *
 * A chart body: loaded with next/dynamic from familiar-signal-charts.tsx.
 */

import { Bar, BarChart, Rectangle, XAxis, YAxis, usePlotArea, type BarShapeProps } from "recharts";

import { ChartContainer, ChartTooltip, chartA11yProps, chartColor, useChartMotion, type ChartConfig } from "@/components/ui/chart";
import type { PressureRow } from "@/lib/familiar-signal-chart-data";

export const PRESSURE_ROW_HEIGHT = 22;
/** Room past the end of the track for a row's count. */
const COUNT_ROOM = 34;
/** The count stops short of the chart's edge, so a wider digit cannot cross it. */
const COUNT_INSET = 6;

/** Status colours: these readings are states, not series. */
const config = {
  adequate: { label: "Adequate", color: "var(--text-muted)" },
  tight: { label: "Tight", color: "var(--color-warning)" },
  excess: { label: "Excess", color: "var(--color-warning)" },
  critical: { label: "Critical", color: "var(--color-danger)" },
} satisfies ChartConfig;

function PressureBar(props: BarShapeProps) {
  const row = props.payload as PressureRow | undefined;
  if (!row || !(props.width > 0)) return <g />;
  return <Rectangle {...props} fill={chartColor(row.key)} />;
}

/** Each row's count, past the end of its track: one column, clear of every bar. */
function RowCounts({ rows }: { rows: PressureRow[] }) {
  const plot = usePlotArea();
  if (!plot || rows.length === 0) return null;
  const band = plot.height / rows.length;
  return (
    <g aria-hidden>
      {rows.map((row, index) => (
        <text
          key={row.key}
          x={plot.x + plot.width + COUNT_ROOM - COUNT_INSET}
          y={plot.y + band * index + band / 2}
          textAnchor="end"
          dominantBaseline="central"
          className="fa-pressure__count"
        >
          {row.count}
        </text>
      ))}
    </g>
  );
}

function PressureTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: PressureRow }> }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="cave-chart-tooltip fa-pressure__tip">
      <div className="cave-chart-tooltip__label">{row.label}</div>
      <div className="cave-chart-tooltip__rows">
        <div className="cave-chart-tooltip__row">
          <div className="cave-chart-tooltip__item">
            <div className="cave-chart-tooltip__name">
              <span>Reports</span>
            </div>
            <span className="cave-chart-tooltip__value">
              {row.count} ({row.share}%)
            </span>
          </div>
        </div>
      </div>
      <p className="fa-pressure__meaning">{row.meaning}</p>
    </div>
  );
}

export default function ContextPressureChartBody({ rows, summary }: { rows: PressureRow[]; summary: string }) {
  const motion = useChartMotion();
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <ChartContainer config={config} height={rows.length * PRESSURE_ROW_HEIGHT} className="fa-pressure__chart">
      <BarChart
        data={rows}
        layout="vertical"
        barCategoryGap={0}
        margin={{ top: 0, right: COUNT_ROOM, bottom: 0, left: 0 }}
        {...chartA11yProps(summary)}
      >
        {/* Every bar is read against the same whole: all the reports in the window. */}
        <XAxis type="number" domain={[0, Math.max(1, total)]} hide />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={80} interval={0} />
        <ChartTooltip cursor={false} content={<PressureTooltip />} />
        <Bar dataKey="count" barSize={8} radius={[0, 4, 4, 0]} background={{ radius: 4 }} shape={PressureBar} {...motion} />
        <RowCounts rows={rows} />
      </BarChart>
    </ChartContainer>
  );
}
