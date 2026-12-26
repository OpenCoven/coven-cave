"use client";

/**
 * The three non-plot states every chart has: nothing to plot, still loading,
 * and failed. Each one ends with a next step. They hold the chart's height so
 * a card does not jump when data arrives, and they import no chart library.
 */

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import "@/styles/charts.css";

export type ChartStatus = "ready" | "loading" | "error";

/** State props shared by every chart facade in this directory. */
export type ChartStateProps = {
  /** `ready` unless the caller is still fetching or the fetch failed. */
  status?: ChartStatus;
  /** What the chart shows, in lower case, for state copy: "session trend". */
  subject?: string;
  /** What is missing when there is nothing to plot. Replaces the chart's own default. */
  emptyHeadline?: ReactNode;
  /** The next step when there is nothing to plot. */
  emptyHint?: ReactNode;
  /** An action that resolves the empty state. Use <Button>. */
  emptyAction?: ReactNode;
  /** Safe diagnostic detail for a failed load. */
  errorDetail?: ReactNode;
  /** Retries the failed load. Without it the error names the recovery in `errorDetail`. */
  onRetry?: () => void;
};

const DEFAULT_SUBJECT = "chart";

export function ChartEmpty({
  headline = "No data yet",
  hint = "This chart fills in as activity is recorded. Check back after the next session.",
  action,
}: {
  headline?: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="cave-chart-state cave-chart-state--empty" role="status">
      <div className="cave-chart-state__headline">{headline}</div>
      <div className="cave-chart-state__hint">{hint}</div>
      {action ? <div className="cave-chart-state__actions">{action}</div> : null}
    </div>
  );
}

export function ChartLoading({ subject = DEFAULT_SUBJECT }: { subject?: string }) {
  return (
    <div className="cave-chart-state cave-chart-state--loading" role="status" aria-label={`Loading ${subject}…`}>
      <Skeleton variant="card" className="cave-chart-state__skeleton" />
    </div>
  );
}

export function ChartError({
  subject = DEFAULT_SUBJECT,
  detail = "Check the connection, then try again.",
  onRetry,
}: {
  subject?: string;
  detail?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="cave-chart-state cave-chart-state--error" role="alert">
      <div className="cave-chart-state__headline">{`Couldn't load ${subject}`}</div>
      <div className="cave-chart-state__hint">{detail}</div>
      {onRetry ? (
        <div className="cave-chart-state__actions">
          <Button size="xs" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Picks the state to show instead of a plot, or null when the chart should
 * draw. Loading and error win over emptiness: a failed request must never read
 * as a convincing empty chart.
 */
export function chartStateFor(isEmpty: boolean, props: ChartStateProps, emptyHeadline?: ReactNode): ReactNode | null {
  const { status = "ready", subject, emptyHint, emptyAction, errorDetail, onRetry } = props;
  const headline = props.emptyHeadline ?? emptyHeadline;
  if (status === "loading") return <ChartLoading subject={subject} />;
  if (status === "error") return <ChartError subject={subject} detail={errorDetail} onRetry={onRetry} />;
  if (isEmpty) return <ChartEmpty headline={headline} hint={emptyHint} action={emptyAction} />;
  return null;
}
