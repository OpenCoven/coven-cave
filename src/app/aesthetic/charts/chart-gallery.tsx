"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";

import { BarChart } from "@/components/ui/charts/bar-chart";
import { ChartLoading, type ChartStatus } from "@/components/ui/charts/chart-states";
import { DonutChart } from "@/components/ui/charts/donut-chart";
import { TrendChart } from "@/components/ui/charts/trend-chart";

import {
  FILES_BY_LANGUAGE,
  SERIES_COLORS,
  SNAPSHOT,
  TOTAL_COMMITS,
  WEEKDAY_COMMITS,
  WEEKLY_COMMITS,
  formatCount,
  formatWeek,
} from "./gallery-data";
import "./chart-gallery.css";

// The Recharts variants load after first paint, like every chart in Cave.
const ChartGalleryBody = dynamic(() => import("./chart-gallery.recharts"), {
  ssr: false,
  loading: () => (
    <div className="chart-gallery__card chart-gallery__card--loading">
      <ChartLoading subject="chart gallery" />
    </div>
  ),
});

const SERIES = [
  { token: "--chart-1", hue: "violet" },
  { token: "--chart-2", hue: "pink" },
  { token: "--chart-3", hue: "orange" },
  { token: "--chart-4", hue: "blue" },
  { token: "--chart-5", hue: "green" },
] as const;

const weeklyMean = Math.round(TOTAL_COMMITS / WEEKLY_COMMITS.length);
const trendSeries = [
  {
    id: "commits",
    label: "Commits",
    color: "var(--chart-1)",
    points: WEEKLY_COMMITS.map((row) => ({ x: Date.parse(`${row.week}T00:00:00Z`) / 1000, y: row.commits })),
  },
];
const weekdayBars = WEEKDAY_COMMITS.map((row) => ({ label: row.day, value: row.commits }));
const languageParts = FILES_BY_LANGUAGE.map((row, index) => ({
  label: row.language,
  value: row.files,
  color: SERIES_COLORS[index],
}));

/** The state a chart is asked to show. `error` recovers to `ready` on Retry, as a real reload would. */
function StateExample() {
  const [status, setStatus] = useState<ChartStatus>("error");
  return (
    <BarChart
      data={weekdayBars}
      height={180}
      defaultColor="var(--chart-1)"
      status={status}
      subject="commits by weekday"
      errorDetail="The history could not be read. Retry to load it again."
      onRetry={() => setStatus("ready")}
    />
  );
}

export function ChartGallery() {
  return (
    <div className="chart-gallery">
      <div className="chart-gallery__inner">
        <header className="chart-gallery__header">
          <h1>Charts</h1>
          <p>
            Every chart in Cave is built on one base: shadcn/ui charts on Recharts, styled with Cave tokens. This page shows each
            variant with data and without. The numbers are measurements of this repository at commit {SNAPSHOT.commit} ({SNAPSHOT.date}
            ), so nothing here is sample data. See also the <Link href="/aesthetic">token reference</Link>.
          </p>
        </header>

        <section className="chart-gallery__section" aria-labelledby="chart-gallery-series">
          <h2 id="chart-gallery-series">Series colours</h2>
          <div className="chart-gallery__card">
            <ul className="chart-gallery__swatches">
              {SERIES.map((series) => (
                <li key={series.token}>
                  <i aria-hidden />
                  <span>
                    <code>{series.token}</code> {series.hue}
                  </span>
                </li>
              ))}
            </ul>
            <header>
              <p>
                Assign the five in order and stop at five. Neighbours stay apart for colour-blind readers; a legend, a label or the
                tooltip still names every series, because colour is never the only signal.
              </p>
            </header>
          </div>
        </section>

        <section className="chart-gallery__section" aria-labelledby="chart-gallery-variants">
          <h2 id="chart-gallery-variants">Variants</h2>
          <ChartGalleryBody />
        </section>

        <section className="chart-gallery__section" aria-labelledby="chart-gallery-primitives">
          <h2 id="chart-gallery-primitives">Ready-made charts</h2>
          <div className="chart-gallery__grid">
            <article className="chart-gallery__card" data-gallery-chart="trend-chart">
              <header>
                <h3>TrendChart</h3>
                <p>
                  A line per series with an optional area and a dashed threshold. Weekly commits against the twelve-week mean of{" "}
                  {weeklyMean}.
                </p>
              </header>
              <TrendChart
                series={trendSeries}
                height={180}
                threshold={weeklyMean}
                formatX={(seconds) => `Week of ${formatWeek(new Date(seconds * 1000).toISOString().slice(0, 10))}`}
                subject="weekly commits"
              />
            </article>

            <article className="chart-gallery__card" data-gallery-chart="bar-chart">
              <header>
                <h3>BarChart</h3>
                <p>Named groups in one colour. Commits by weekday.</p>
              </header>
              <BarChart data={weekdayBars} height={180} defaultColor="var(--chart-1)" subject="commits by weekday" />
            </article>

            <article className="chart-gallery__card" data-gallery-chart="donut-chart">
              <header>
                <h3>DonutChart</h3>
                <p>Parts of a whole with a legend. Tracked files by language.</p>
              </header>
              <DonutChart data={languageParts} size={220} thickness={28} legend formatValue={formatCount} subject="files by language" />
            </article>

            <article className="chart-gallery__card" data-gallery-chart="states">
              <header>
                <h3>Loading, error and empty</h3>
                <p>Each state holds the chart's height and ends with a next step. Retry loads the chart.</p>
              </header>
              <div className="chart-gallery__tooltips">
                <figure>
                  <figcaption>Loading</figcaption>
                  <BarChart data={weekdayBars} height={180} status="loading" subject="commits by weekday" />
                </figure>
                <figure>
                  <figcaption>Error</figcaption>
                  <StateExample />
                </figure>
                <figure>
                  <figcaption>Empty</figcaption>
                  <BarChart data={[]} height={180} subject="commits by weekday" emptyHint="Commits appear here after the first one lands." />
                </figure>
              </div>
            </article>
          </div>
        </section>
      </div>
    </div>
  );
}
