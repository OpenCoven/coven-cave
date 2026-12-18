"use client";

/**
 * The Recharts variants Cave uses, each built the way a surface should build
 * one: ChartContainer + ChartConfig, `chartA11yProps` for the keyboard layer
 * and the text summary, `useChartMotion` on every series, colours by
 * `chartColor(key)`. Copy from here.
 */

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Label,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartKey,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  chartA11yProps,
  chartColor,
  useChartMotion,
  type ChartConfig,
} from "@/components/ui/chart";

import {
  BUDGET_USE,
  FILES_BY_AREA,
  FILES_BY_LANGUAGE,
  SERIES_COLORS,
  TOTAL_COMMITS,
  TOTAL_FILES,
  WEEKDAY_COMMITS,
  WEEKLY_COMMITS,
  formatCount,
  formatWeek,
} from "./gallery-data";
import { GalleryCard } from "./gallery-parts";

const HEIGHT = 220;
/** A hovered point: the series colour inside a 2px ring of the surface, so it reads where lines cross. */
const ACTIVE_DOT = { r: 4, strokeWidth: 2, stroke: "var(--bg-raised)" } as const;
const weekLabel = (value: unknown) => `Week of ${formatWeek(String(value))}`;

const commitsConfig = { commits: { label: "Commits", color: "var(--chart-1)" } } satisfies ChartConfig;

const splitConfig = {
  web: { label: "Web source", color: "var(--chart-1)" },
  native: { label: "Native shells", color: "var(--chart-2)" },
} satisfies ChartConfig;

const filesConfig = { files: { label: "Files", color: "var(--chart-1)" } } satisfies ChartConfig;

const languageKeys = ["typescript", "markdown", "javascript", "swift", "other"] as const;
const languageConfig = Object.fromEntries(
  FILES_BY_LANGUAGE.map((row, index) => [languageKeys[index], { label: row.language, color: SERIES_COLORS[index] }]),
) as ChartConfig;
const languageRows = FILES_BY_LANGUAGE.map((row, index) => ({
  language: languageKeys[index],
  files: row.files,
  fill: chartColor(languageKeys[index]),
}));

const budgetKeys = ["rootCss", "shellJs", "firstLoadJs", "firstLoadCss"] as const;
const budgetConfig = Object.fromEntries(
  BUDGET_USE.map((row, index) => [budgetKeys[index], { label: `${row.budget} ${row.used}%`, color: SERIES_COLORS[index] }]),
) as ChartConfig;
const budgetRows = BUDGET_USE.map((row, index) => ({ budget: budgetKeys[index], used: row.used, fill: chartColor(budgetKeys[index]) }));

const peakWeek = WEEKLY_COMMITS.reduce((best, row) => (row.commits > best.commits ? row : best));
const quietWeek = WEEKLY_COMMITS.reduce((best, row) => (row.commits < best.commits ? row : best));
const busiestDay = WEEKDAY_COMMITS.reduce((best, row) => (row.commits > best.commits ? row : best));
const share = (value: number, total: number) => `${Math.round((value / total) * 100)}%`;

function AreaExample() {
  const motion = useChartMotion();
  return (
    <ChartContainer config={commitsConfig} height={HEIGHT}>
      <AreaChart
        data={WEEKLY_COMMITS}
        margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        {...chartA11yProps(
          `Area chart of commits landed on main per week for twelve weeks, ${TOTAL_COMMITS} in total. Highest ${peakWeek.commits} in the week of ${formatWeek(peakWeek.week)}, lowest ${quietWeek.commits} in the week of ${formatWeek(quietWeek.week)}.`,
        )}
      >
        <CartesianGrid vertical={false} />
        <XAxis dataKey="week" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={formatWeek} />
        <YAxis tickLine={false} axisLine={false} width={28} tickCount={4} />
        <ChartTooltip cursor content={<ChartTooltipContent indicator="line" labelFormatter={weekLabel} />} />
        <Area
          dataKey="commits"
          type="monotone"
          stroke={chartColor("commits")}
          strokeWidth={2}
          fill={chartColor("commits")}
          fillOpacity={0.1}
          activeDot={ACTIVE_DOT}
          {...motion}
        />
      </AreaChart>
    </ChartContainer>
  );
}

function LineExample({ tooltipIndex, indicator = "line" }: { tooltipIndex?: number; indicator?: "dot" | "line" | "dashed" }) {
  const motion = useChartMotion();
  const pinned = tooltipIndex !== undefined;
  const webTotal = WEEKLY_COMMITS.reduce((sum, row) => sum + row.web, 0);
  const nativeTotal = WEEKLY_COMMITS.reduce((sum, row) => sum + row.native, 0);
  return (
    <ChartContainer config={splitConfig} height={pinned ? 180 : HEIGHT}>
      <LineChart
        data={WEEKLY_COMMITS}
        margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        {...chartA11yProps(
          `Line chart of weekly commits touching web source and the native shells for twelve weeks. Web source ${webTotal} in total, native shells ${nativeTotal}.`,
        )}
      >
        <CartesianGrid vertical={false} />
        <XAxis dataKey="week" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={formatWeek} />
        <YAxis tickLine={false} axisLine={false} width={28} tickCount={4} />
        <ChartTooltip
          cursor
          defaultIndex={tooltipIndex}
          content={<ChartTooltipContent indicator={indicator} labelFormatter={weekLabel} />}
        />
        <Line dataKey="web" type="monotone" stroke={chartColor("web")} strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} {...motion} />
        <Line dataKey="native" type="monotone" stroke={chartColor("native")} strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} {...motion} />
        {/* Two series, so the legend is not optional: it names what each colour is. */}
        <ChartLegend content={<ChartLegendContent />} />
      </LineChart>
    </ChartContainer>
  );
}

function BarExample() {
  const motion = useChartMotion();
  return (
    <ChartContainer config={filesConfig} height={HEIGHT}>
      {/* Bars run sideways so seven folder names stay readable at phone width. */}
      <BarChart
        data={FILES_BY_AREA}
        layout="vertical"
        margin={{ top: 0, right: 44, bottom: 0, left: 0 }}
        {...chartA11yProps(
          `Bar chart of tracked files in the seven largest folders: ${FILES_BY_AREA.map((row) => `${row.area} ${formatCount(row.files)}`).join(", ")}.`,
        )}
      >
        <XAxis type="number" hide />
        <YAxis dataKey="area" type="category" tickLine={false} axisLine={false} width={84} />
        <ChartTooltip cursor content={<ChartTooltipContent hideIndicator />} />
        {/* Rounded data end, square at the baseline, never thicker than 24px. */}
        <Bar dataKey="files" fill={chartColor("files")} radius={[0, 4, 4, 0]} maxBarSize={24} {...motion}>
          <LabelList dataKey="files" position="right" offset={8} formatter={(value: unknown) => formatCount(Number(value))} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

function PieExample() {
  const motion = useChartMotion();
  return (
    <ChartContainer config={languageConfig} height={HEIGHT + 40}>
      <PieChart
        {...chartA11yProps(
          `Donut chart of ${formatCount(TOTAL_FILES)} tracked files by language: ${FILES_BY_LANGUAGE.map((row) => `${row.language} ${formatCount(row.files)} (${share(row.files, TOTAL_FILES)})`).join(", ")}.`,
        )}
      >
        <ChartTooltip
          content={
            <ChartTooltipContent
              hideLabel
              nameKey="language"
              valueFormatter={(value) => `${formatCount(Number(value))} (${share(Number(value), TOTAL_FILES)})`}
            />
          }
        />
        {/* A 2-degree gap in the surface separates the parts. No stroke is drawn around them. */}
        <Pie
          data={languageRows}
          dataKey="files"
          nameKey="language"
          innerRadius="62%"
          outerRadius="100%"
          // The first part starts at twelve o'clock and the rest follow clockwise.
          startAngle={90}
          endAngle={-270}
          paddingAngle={2}
          stroke="none"
          {...motion}
        >
          <Label
            position="center"
            content={({ viewBox }) => {
              if (!viewBox || !("cx" in viewBox) || typeof viewBox.cx !== "number" || typeof viewBox.cy !== "number") return null;
              return (
                <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                  <tspan x={viewBox.cx} y={viewBox.cy - 4} className="chart-gallery__centre-value">
                    {formatCount(TOTAL_FILES)}
                  </tspan>
                  <tspan x={viewBox.cx} y={viewBox.cy + 14} className="chart-gallery__centre-label">
                    files
                  </tspan>
                </text>
              );
            }}
          />
        </Pie>
        <ChartLegend content={<ChartLegendContent nameKey="language" />} />
      </PieChart>
    </ChartContainer>
  );
}

function RadarExample() {
  const motion = useChartMotion();
  return (
    <ChartContainer config={commitsConfig} height={HEIGHT}>
      <RadarChart
        data={WEEKDAY_COMMITS}
        margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
        {...chartA11yProps(
          `Radar chart of ${TOTAL_COMMITS} commits by weekday: ${WEEKDAY_COMMITS.map((row) => `${row.day} ${row.commits}`).join(", ")}. ${busiestDay.day} is the busiest.`,
        )}
      >
        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
        <PolarGrid />
        <PolarAngleAxis dataKey="day" />
        <Radar
          dataKey="commits"
          stroke={chartColor("commits")}
          strokeWidth={2}
          fill={chartColor("commits")}
          fillOpacity={0.12}
          dot={{ r: 3, fillOpacity: 1 }}
          {...motion}
        />
      </RadarChart>
    </ChartContainer>
  );
}

function RadialExample() {
  const motion = useChartMotion();
  return (
    <>
      <ChartContainer config={budgetConfig} height={HEIGHT}>
        <RadialBarChart
          data={budgetRows}
          innerRadius="32%"
          outerRadius="100%"
          startAngle={90}
          endAngle={-270}
          {...chartA11yProps(
            `Radial chart of build budget use: ${BUDGET_USE.map((row) => `${row.budget} ${row.used}% (${row.detail})`).join(", ")}.`,
          )}
        >
          {/* A full turn is 100% of a budget, so every ring is read against the same scale. */}
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
          <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel nameKey="budget" valueFormatter={(value) => `${value}%`} />} />
          <RadialBar dataKey="used" background cornerRadius={4} {...motion} />
        </RadialBarChart>
      </ChartContainer>
      {/* A polar chart is centred on the whole plot, so its key goes below the plot, not inside it. */}
      <ChartKey config={budgetConfig} />
    </>
  );
}

export default function ChartGalleryBody() {
  return (
    <>
      <div className="chart-gallery__grid">
        <GalleryCard
          id="area"
          title="Area"
          note="One measure over time, where the amount matters as much as the direction. Commits landed on main each week."
          height={HEIGHT}
          emptyHint="Commits appear here once a full week of history exists."
          columns={["Week of", "Commits"]}
          rows={WEEKLY_COMMITS.map((row) => [formatWeek(row.week), row.commits])}
        >
          <AreaExample />
        </GalleryCard>

        <GalleryCard
          id="line"
          title="Line"
          note="Two or more series on one scale. Weekly commits that touched web source (src) and the native shells (src-tauri, apps/ios)."
          height={HEIGHT}
          emptyHint="Both lines appear once a full week of history exists."
          columns={["Week of", "Web source", "Native shells"]}
          rows={WEEKLY_COMMITS.map((row) => [formatWeek(row.week), row.web, row.native])}
        >
          <LineExample />
        </GalleryCard>

        <GalleryCard
          id="bar"
          title="Bar"
          note="Amounts across named groups, largest first, one colour. Tracked files in the seven largest folders."
          height={HEIGHT}
          emptyHint="Folders appear here once the repository has tracked files."
          columns={["Folder", "Files"]}
          rows={FILES_BY_AREA.map((row) => [row.area, formatCount(row.files)])}
        >
          <BarExample />
        </GalleryCard>

        <GalleryCard
          id="pie"
          title="Pie"
          note="Parts of one whole, five at most, with one part clearly ahead. Tracked files by language."
          height={HEIGHT + 40}
          emptyHint="Languages appear here once the repository has tracked files."
          columns={["Language", "Files", "Share"]}
          rows={FILES_BY_LANGUAGE.map((row) => [row.language, formatCount(row.files), share(row.files, TOTAL_FILES)])}
        >
          <PieExample />
        </GalleryCard>

        <GalleryCard
          id="radar"
          title="Radar"
          note="One measure around a cycle. The same commits by the weekday they landed on."
          height={HEIGHT}
          emptyHint="Weekdays fill in once commits land across a full week."
          columns={["Weekday", "Commits"]}
          rows={WEEKDAY_COMMITS.map((row) => [row.day, row.commits])}
        >
          <RadarExample />
        </GalleryCard>

        <GalleryCard
          id="radial"
          title="Radial"
          note="Progress toward a limit, a few at a time. How much of each build budget the production build uses."
          height={HEIGHT + 40}
          emptyHint="Run a production build to measure budget use."
          columns={["Budget", "Used", "Measured"]}
          rows={BUDGET_USE.map((row) => [row.budget, `${row.used}%`, row.detail])}
        >
          <RadialExample />
        </GalleryCard>
      </div>

      <article className="chart-gallery__card" data-gallery-chart="tooltip" aria-labelledby="chart-gallery-tooltip">
        <header>
          <h3 id="chart-gallery-tooltip">Tooltip</h3>
          <p>
            One tooltip reads every series at the hovered position, value last and strongest. The three indicators, pinned open on
            the week of {formatWeek(WEEKLY_COMMITS[4].week)}. Arrow keys move it once the chart has focus.
          </p>
        </header>
        <div className="chart-gallery__tooltips">
          {(["dot", "line", "dashed"] as const).map((indicator) => (
            <figure key={indicator} data-tooltip-indicator={indicator}>
              <figcaption>{indicator === "dot" ? "Dot" : indicator === "line" ? "Line" : "Dashed"}</figcaption>
              <LineExample tooltipIndex={4} indicator={indicator} />
            </figure>
          ))}
        </div>
      </article>
    </>
  );
}
