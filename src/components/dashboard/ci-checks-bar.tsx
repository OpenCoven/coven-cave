"use client";

import dynamic from "next/dynamic";

import { Icon, type IconName } from "@/lib/icon";
import { ciCheckSummary, type CiCheckCounts } from "@/lib/bento-dashboard";

// The Recharts body loads on first render, so the dashboard pays for it only
// once a pull request reports checks. The strip's row is held in CSS, and the
// counts below it are already on screen, so nothing stands in while it loads.
const CiChecksBarBody = dynamic(() => import("./ci-checks-bar.recharts"), {
  ssr: false,
  loading: () => null,
});

const STATES: { key: "passing" | "pending" | "failing"; icon: IconName }[] = [
  { key: "passing", icon: "ph:check-circle" },
  { key: "pending", icon: "ph:clock" },
  { key: "failing", icon: "ph:x-circle" },
];

/**
 * How the pull requests' checks split, as a thin segmented bar. Three parts
 * read beside their figures is a strip, not a donut. Pair it with
 * {@link CiCheckList}: the strip alone would say the state by colour only.
 */
export function CiChecksBar({ counts, complete }: { counts: CiCheckCounts; complete: boolean }) {
  return (
    <div className="bd-ci-bar">
      <CiChecksBarBody counts={counts} summary={ciCheckSummary(counts, complete)} />
    </div>
  );
}

/** The figures the strip draws. Each state carries an icon and a word. */
export function CiCheckList({ counts, complete }: { counts: CiCheckCounts; complete: boolean }) {
  return (
    <ul className="bd-ci-list">
      {STATES.map(({ key, icon }) => (
        <li key={key} className="bd-ci-item" data-state={key} data-zero={counts[key] === 0 || undefined}>
          <Icon name={icon} width={11} aria-hidden />
          <span className="bd-ci-count">{counts[key]}</span> {key}
        </li>
      ))}
      {counts.unreported > 0 ? (
        <li className="bd-ci-item" data-zero>
          <span className="bd-ci-count">{counts.unreported}</span> no checks
        </li>
      ) : null}
      {complete ? null : (
        <li className="bd-ci-item" data-zero>
          partial list
        </li>
      )}
    </ul>
  );
}
