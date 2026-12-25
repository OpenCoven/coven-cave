"use client";

/**
 * The trust ring's arc: the weighted thread-confidence score as a share of
 * 100, drawn as a radial bar. The score and the tier are printed in the middle
 * of the ring by TrustRing, in HTML, so they keep the page's type and tokens.
 *
 * A chart body: loaded with next/dynamic from familiar-analytics-dock.tsx.
 */

import { PolarAngleAxis, RadialBar, RadialBarChart } from "recharts";

import { ChartContainer, chartA11yProps, chartColor, useChartMotion, type ChartConfig } from "@/components/ui/chart";

// The tier sets --fa-ring-color on the ring (familiar-analytics.css). It is a
// state colour, because the tier is a state: low, developing, reliable, trusted.
const config = {
  score: { label: "Trust", color: "var(--fa-ring-color)" },
} satisfies ChartConfig;

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 } as const;

export default function TrustRingBody({
  score,
  size,
  summary,
}: {
  /** 0 to 100, already clamped. */
  score: number;
  /** The ring's box in pixels. */
  size: number;
  /**
   * The sentence the ring stands for. Null where the ring is decoration: in
   * the dock it sits inside a button that already names the score, and a
   * second focus stop inside that button would be a trap.
   */
  summary: string | null;
}) {
  const motion = useChartMotion();
  return (
    <ChartContainer config={config} height={size} className="fa-ring__chart">
      <RadialBarChart
        data={[{ name: "Trust", score }]}
        // From twelve o'clock, clockwise: the same sweep the ring has always had.
        startAngle={90}
        endAngle={-270}
        innerRadius="75%"
        outerRadius="93%"
        margin={NO_MARGIN}
        {...(summary ? chartA11yProps(summary) : { accessibilityLayer: false })}
      >
        {/* The whole ring is 100, whatever the score. */}
        <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
        <RadialBar dataKey="score" background cornerRadius={999} fill={chartColor("score")} {...motion} />
      </RadialBarChart>
    </ChartContainer>
  );
}
