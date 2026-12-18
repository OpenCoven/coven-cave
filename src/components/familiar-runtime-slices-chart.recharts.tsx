"use client";

/**
 * Success rate by model or by harness: one horizontal bar per slice on a
 * shared 0 to 100% scale, with the slice's name and rate on the line above the
 * bar and its sample on the line below. The name sits above the bar, not
 * beside it, so a long model id keeps the row's whole width at phone size.
 *
 * A chart body: loaded with next/dynamic from familiar-runtime-charts.tsx.
 */

import { Bar, BarChart, Rectangle, XAxis, YAxis, usePlotArea, type BarShapeProps } from "recharts";

import { ChartContainer, ChartTooltip, chartA11yProps, chartColor, useChartMotion, type ChartConfig } from "@/components/ui/chart";
import { SLICE_ROW_HEIGHT, fitParts, fitText, type RuntimeSliceRow } from "@/lib/familiar-runtime-chart-data";

const BAR_SIZE = 8;
const NAME_SIZE = 12;
const META_SIZE = 10;
/** A fixed-pitch character is six tenths of its size wide; the meta line is measured as if it were. */
const NAME_CHAR = NAME_SIZE * 0.6;
const META_CHAR = META_SIZE * 0.6;
/** Room kept for the rate at the end of the name line ("Unreported" is the longest). */
const RATE_ROOM = 76;

const config = { rate: { label: "Success rate", color: "var(--chart-1)" } } satisfies ChartConfig;

/** A thin sample is drawn lighter: still there, but not a bar to compare rows on. */
function SliceBar(props: BarShapeProps) {
  const row = props.payload as RuntimeSliceRow | undefined;
  if (!(props.width > 0)) return <g />;
  return <Rectangle {...props} fillOpacity={row?.lowSample ? 0.55 : 1} />;
}

/** The two text lines of every row, placed from the plot's own geometry. */
function RowText({ rows }: { rows: RuntimeSliceRow[] }) {
  const plot = usePlotArea();
  if (!plot || rows.length === 0) return null;
  const band = plot.height / rows.length;
  return (
    <g className="fa-runtime-slices__text" aria-hidden>
      {rows.map((row, index) => {
        const middle = plot.y + band * index + band / 2;
        const nameY = middle - BAR_SIZE / 2 - 7;
        const metaY = middle + BAR_SIZE / 2 + 14;
        return (
          <g key={row.key}>
            <text x={plot.x} y={nameY} fontSize={NAME_SIZE} className="fa-runtime-slices__name">
              {fitText(row.name, plot.width - RATE_ROOM, NAME_CHAR)}
            </text>
            <text x={plot.x + plot.width} y={nameY} fontSize={NAME_SIZE} textAnchor="end" className="fa-runtime-slices__rate">
              {row.rateText}
            </text>
            <text x={plot.x} y={metaY} fontSize={META_SIZE} className="fa-runtime-slices__meta">
              {fitParts(row.meta, plot.width, META_CHAR)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function SliceTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: RuntimeSliceRow }> }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const facts: Array<[string, string]> = [
    ["Success", row.rateText],
    ["Attempts", row.lowSample ? `${row.attempts} (small sample)` : String(row.attempts)],
    ["Median duration", row.durationText],
    ...(row.provider ? ([["Provider", row.provider]] as Array<[string, string]>) : []),
    ["Reported as", row.spellings],
  ];
  return (
    <div className="cave-chart-tooltip fa-runtime-slices__tip">
      <div className="cave-chart-tooltip__label">{row.name}</div>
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

export default function RuntimeSlicesChartBody({ rows, summary }: { rows: RuntimeSliceRow[]; summary: string }) {
  const motion = useChartMotion();
  return (
    <ChartContainer config={config} height={rows.length * SLICE_ROW_HEIGHT} className="fa-runtime-slices">
      <BarChart
        data={rows}
        layout="vertical"
        barCategoryGap={0}
        margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
        {...chartA11yProps(summary)}
      >
        {/* Every bar is read against the same whole: the full track is 100%. */}
        <XAxis type="number" domain={[0, 100]} hide />
        <YAxis type="category" dataKey="key" hide />
        <ChartTooltip cursor={false} content={<SliceTooltip />} />
        <Bar
          dataKey="bar"
          fill={chartColor("rate")}
          barSize={BAR_SIZE}
          radius={[0, 4, 4, 0]}
          background={{ radius: 4 }}
          shape={SliceBar}
          {...motion}
        />
        <RowText rows={rows} />
      </BarChart>
    </ChartContainer>
  );
}
