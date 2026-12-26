"use client";

import { useMemo } from "react";
import { Bar, BarChart, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";
import type { CiCheckCounts } from "@/lib/bento-dashboard";

/** The bar is a thin strip: the counts beside it carry the figures. */
export const CI_BAR_HEIGHT = 8;

// Check states are states, so they take the state colours, in a fixed order.
// The keys are prefixed: a bare "pending" could match a global colour token.
const CONFIG = {
  ciPassing: { label: "Passing", color: "var(--color-success)" },
  ciPending: { label: "Pending", color: "var(--color-warning)" },
  ciFailing: { label: "Failing", color: "var(--color-danger)" },
} satisfies ChartConfig;

type SegmentProps = { x?: number; y?: number; width?: number; height?: number; fill?: string };

/**
 * One part of the strip. Parts are separated by a gap in the surface, not an
 * outline: each is inset a pixel on both sides. A part too narrow for the
 * inset keeps its full width, so one failing check among hundreds still shows.
 */
function Segment({ x = 0, y = 0, width = 0, height = 0, fill }: SegmentProps) {
  if (width <= 0 || height <= 0) return null;
  const inset = width > 4 ? 1 : 0;
  return <rect x={x + inset} y={y} width={width - inset * 2} height={height} rx={2} fill={fill} />;
}

export default function CiChecksBarBody({ counts, summary }: { counts: CiCheckCounts; summary: string }) {
  const motion = useChartMotion();
  const rows = useMemo(
    () => [{ name: "checks", ciPassing: counts.passing, ciPending: counts.pending, ciFailing: counts.failing }],
    [counts.passing, counts.pending, counts.failing],
  );

  return (
    <ChartContainer config={CONFIG} height={CI_BAR_HEIGHT} className="cave-chart--ci-checks">
      <BarChart
        data={rows}
        layout="vertical"
        margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
        barCategoryGap={0}
        {...chartA11yProps(summary)}
      >
        <XAxis type="number" hide domain={[0, Math.max(counts.reported, 1)]} />
        <YAxis type="category" dataKey="name" hide />
        {/* The strip is shorter than its tooltip and sits at the foot of the
            dashboard frame, so the tooltip opens above it. It is pinned to the
            strip's top edge here and lifted by its own height in the dashboard
            sheet: Recharts' own upward placement reads the tooltip's size one
            render late, which leaves a keyboard-opened tooltip below the strip. */}
        <ChartTooltip
          cursor={false}
          allowEscapeViewBox={{ x: false, y: true }}
          position={{ y: 0 }}
          content={<ChartTooltipContent hideLabel />}
        />
        <Bar dataKey="ciPassing" stackId="ci" fill={chartColor("ciPassing")} shape={<Segment />} {...motion} />
        <Bar dataKey="ciPending" stackId="ci" fill={chartColor("ciPending")} shape={<Segment />} {...motion} />
        <Bar dataKey="ciFailing" stackId="ci" fill={chartColor("ciFailing")} shape={<Segment />} {...motion} />
      </BarChart>
    </ChartContainer>
  );
}
