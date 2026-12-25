"use client";

/**
 * The session pulse as an area: sessions per day (or per week, for the ALL
 * window) across the page's time window. One series, so the tile's heading
 * names it and there is no legend.
 *
 * A chart body: loaded with next/dynamic from familiar-pulse-chart.tsx.
 */

import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { Area, AreaChart, ReferenceDot, XAxis, YAxis, useActiveTooltipDataPoints, usePlotArea } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";
import type { PulsePoint } from "@/lib/session-pulse-series";

/** Room for the hovered point's ring at the top, at either end and on the baseline. */
const MARGIN = { top: 6, right: 6, bottom: 4, left: 6 } as const;

const config = {
  count: { label: "Sessions", color: "var(--chart-1)" },
} satisfies ChartConfig;

const pointOf = (payload: unknown): PulsePoint | null => {
  const first = Array.isArray(payload) ? (payload[0] as { payload?: PulsePoint } | undefined) : undefined;
  return first?.payload ?? null;
};

type PlotSpan = { x: number; width: number };

/**
 * Keeps what the handlers outside the chart need from inside it: the point the
 * tooltip is on, which arrow keys move through Recharts' own state, and where
 * the plot sits, which turns a pointer position into a day. Only a child of
 * the chart can read either.
 */
function ChartProbe({ active, plot }: { active: { current: PulsePoint | null }; plot: { current: PlotSpan | null } }) {
  const points = useActiveTooltipDataPoints<PulsePoint>();
  const area = usePlotArea();
  const point = points?.[0] ?? null;
  const x = area?.x;
  const width = area?.width;
  // After each commit, not during render: the handlers read these on the next event.
  useEffect(() => {
    active.current = point;
    plot.current = x === undefined || width === undefined ? null : { x, width };
  }, [active, plot, point, x, width]);
  return null;
}

export default function PulseChartBody({
  points,
  height,
  summary,
  selectedKey,
  onSelect,
}: {
  points: PulsePoint[];
  height: number;
  summary: string;
  selectedKey: string | null;
  /** Called with a point that is one day. Absent when the points are weeks. */
  onSelect?: (point: PulsePoint) => void;
}) {
  const motion = useChartMotion();
  const active = useRef<PulsePoint | null>(null);
  const plot = useRef<PlotSpan | null>(null);
  const selected = selectedKey ? points.find((point) => point.key === selectedKey) : undefined;

  const select = (point: PulsePoint | null | undefined) => {
    if (onSelect && point?.day) onSelect(point);
  };
  // Handled on the way down: Recharts' own keyboard layer takes Enter to hide
  // the tooltip, which would drop the day the reader is on before it could be
  // picked a second time to clear the filter.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onSelect || (event.key !== "Enter" && event.key !== " ")) return;
    if (!active.current) return;
    event.preventDefault();
    event.stopPropagation();
    select(active.current);
  };

  return (
    // The key handler sits on a wrapper: the chart's own focusable element is the SVG Recharts draws.
    <div className="fa-pulse-chart__plot" data-selectable={onSelect ? "true" : undefined} onKeyDownCapture={onKeyDownCapture}>
      <ChartContainer config={config} height={height}>
        <AreaChart
          data={points}
          margin={MARGIN}
          onClick={(_, event) => {
            // The day under the pointer, from where the pointer is. The chart's
            // own active index can still be the one the arrow keys left behind.
            const span = plot.current;
            const { clientX, currentTarget } = event as MouseEvent<Element>;
            if (!span || span.width <= 0 || points.length === 0) return;
            const x = clientX - currentTarget.getBoundingClientRect().left - span.x;
            const index = Math.round((x / span.width) * (points.length - 1));
            select(points[Math.max(0, Math.min(points.length - 1, index))]);
          }}
          {...chartA11yProps(summary)}
        >
          <XAxis dataKey="key" hide />
          {/* From zero, so the height of the area is the count and a quiet window is not stretched to fill the tile. */}
          <YAxis hide domain={[0, (max: number) => Math.max(1, max)]} />
          <ChartTooltip
            cursor
            // The tile is shorter than the tip, so the tip may leave the plot upward and never covers the line.
            allowEscapeViewBox={{ x: false, y: true }}
            content={
              <ChartTooltipContent
                indicator="line"
                labelFormatter={(_, payload) => pointOf(payload)?.label ?? null}
              />
            }
          />
          <Area
            dataKey="count"
            type="monotone"
            stroke={chartColor("count")}
            strokeWidth={2}
            fill={chartColor("count")}
            fillOpacity={0.16}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2 }}
            {...motion}
          />
          {selected ? (
            <ReferenceDot
              x={selected.key}
              y={selected.count}
              r={4}
              className="fa-pulse-chart__selected"
              ifOverflow="visible"
            />
          ) : null}
          <ChartProbe active={active} plot={plot} />
        </AreaChart>
      </ChartContainer>
    </div>
  );
}
