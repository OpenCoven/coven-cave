"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { memo, type CSSProperties, type ReactNode } from "react";
import type { FamiliarAnalyticsModel } from "@/components/familiar-analytics-data";
import { AuthedImage } from "@/components/ui/authed-image";
import { RelativeTime } from "@/components/ui/relative-time";
import { Icon } from "@/lib/icon";
import { deriveAnalyticsInsight } from "@/lib/familiar-analytics-insight";
import type { FamiliarProperty } from "@/lib/familiar-contract";
import type { ThreadConfidence } from "@/lib/thread-confidence";

/** The selected contract property's evidence, built by the parent (the copy
 *  legend and the real violation messages both live with the report). */
export type ContractPropertyDetail = {
  property: FamiliarProperty;
  pass: boolean;
  body: string[];
};

/** Ring geometry — shared by the dock's compact ring and the trust modal. */
const RING_RADIUS = 42;
export const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Map a confidence label to a tier class so every trust readout agrees. */
export function confidenceTier(
  label: ThreadConfidence["label"],
): "low" | "developing" | "reliable" | "trusted" {
  switch (label) {
    case "Trusted": return "trusted";
    case "Reliable": return "reliable";
    case "Developing": return "developing";
    default: return "low";
  }
}

/**
 * The trust ring: a radial read of the weighted thread-confidence score. With
 * no self-reports the arc stays empty and the label reads "no data" — an
 * unmeasured familiar is never rendered as a low-scoring one.
 */
export const TrustRing = memo(function TrustRing({
  confidence,
  size = "sm",
}: {
  confidence: ThreadConfidence;
  /** `lg` is the trust modal's hero ring; `sm` rides in the dock. */
  size?: "sm" | "lg";
}) {
  // One clamped number feeds both the arc and the printed score — an
  // out-of-range value must not let the ring and the digits disagree.
  const score = confidence.hasData ? Math.max(0, Math.min(100, confidence.score)) : null;
  const dash = score === null ? 0 : (score / 100) * RING_CIRCUMFERENCE;
  const tier = confidence.hasData ? confidenceTier(confidence.label) : "none";
  // In the dock the ring sits inside a button that already names the score, so
  // it is decoration. As the trust modal's hero it IS the headline — hiding it
  // would leave assistive tech with no score at all.
  const ringAria = size === "lg"
    ? {
        role: "img" as const,
        "aria-label": score === null
          ? "Trust not measured yet — no thread self-reports"
          : `Trust ${score} of 100, ${confidence.label}, from ${confidence.reportCount} thread report${confidence.reportCount === 1 ? "" : "s"}`,
      }
    : { "aria-hidden": true as const };
  return (
    <span className={`fa-ring fa-ring--${size} fa-ring--${tier}`} {...ringAria}>
      <svg viewBox="0 0 100 100" aria-hidden>
        <circle className="fa-ring__track" cx="50" cy="50" r={RING_RADIUS} />
        <circle
          className="fa-ring__value"
          cx="50"
          cy="50"
          r={RING_RADIUS}
          strokeDasharray={`${dash} ${RING_CIRCUMFERENCE}`}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <span className="fa-ring__label" aria-hidden={size === "lg"}>
        <strong>{score ?? "—"}</strong>
        {size === "lg" ? <span>{confidence.hasData ? confidence.label : "No data"}</span> : null}
      </span>
    </span>
  );
});


/** Identity and scope stay together while the evidence below changes. */
export function FamiliarAnalyticsOverview({
  model,
  confidence,
  healRequestCount,
  sessionCount,
  onRefresh,
  refreshing,
  children,
}: {
  model: FamiliarAnalyticsModel;
  confidence: ThreadConfidence;
  healRequestCount: number;
  sessionCount: number;
  onRefresh?: () => void;
  refreshing: boolean;
  children: ReactNode;
}) {
  const familiar = model.familiar;
  const name = familiar?.display_name ?? model.familiarId;
  const lastActive = model.growthReport?.lastActiveAt ?? model.recentSessions[0]?.updated_at;
  const insight = deriveAnalyticsInsight(model, healRequestCount, {
    confidence,
    threadReportCount: confidence.reportCount,
  });
  const hasFinding = confidence.hasData || model.contractReport?.properties.length || healRequestCount > 0 || lastActive;

  return (
    <header className="fa-overview" style={{ "--fa-familiar-accent": familiar?.color } as CSSProperties}>
      <div className="fa-overview__masthead">
        <nav className="fa-overview__links" aria-label="Familiar navigation">
          <a className="focus-ring" href="/dashboard/familiars/growth">Familiars</a>
          <a className="focus-ring" href={`/dashboard/familiars/${encodeURIComponent(model.familiarId)}/profile`}>Profile</a>
        </nav>
        {onRefresh ? (
          <CovenButton variant="ghost" density="compact" size="icon" type="button"
            className={`fa-icon-btn focus-ring${refreshing ? " is-refreshing" : ""}`}
            aria-label="Refresh familiar analytics" title="Refresh familiar analytics"
            disabled={refreshing} onClick={onRefresh}
          >
            <Icon name="ph:arrows-clockwise-bold" width={14} aria-hidden />
          </CovenButton>
        ) : null}
      </div>
      <div className="fa-overview__main">
        <div className="fa-overview__identity">
          <AuthedImage className="fa-overview__avatar" src={familiar?.avatarUrl} alt=""
            fallback={<span className="fa-overview__avatar" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>}
          />
          <div>
            <h1>{name}</h1>
            <p>{lastActive ? <>Last active <RelativeTime iso={lastActive} /></> : "No sessions yet"}</p>
          </div>
        </div>
        <div className="fa-overview__scope">
          {children}
          <span className="fa-overview__count" aria-live="polite">{sessionCount} {sessionCount === 1 ? "session" : "sessions"}</span>
        </div>
      </div>
      {hasFinding ? <p className={`fa-overview__finding fa-overview__finding--${insight.tone}`}>{insight.text}</p> : null}
    </header>
  );
}
