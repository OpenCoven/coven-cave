"use client";

import { Badge } from "@opencoven/ui/components/ui/badge";
import type { CardLifecycle } from "@/lib/cave-board-types";

const LABEL: Record<CardLifecycle, string> = {
  queued: "queued",
  dispatched: "dispatched",
  running: "running",
  review: "review",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
};

type Props = {
  lifecycle: CardLifecycle;
  needsHuman?: boolean;
  className?: string;
};

export function LifecycleBadge({ lifecycle, needsHuman, className }: Props) {
  return (
    <Badge
      className={`ui-lifecycle-badge${className ? ` ${className}` : ""}`}
      data-lifecycle={lifecycle}
      data-needs-human={needsHuman ? "true" : undefined}
      title={needsHuman ? `${LABEL[lifecycle]} · needs human` : LABEL[lifecycle]}
    >
      {LABEL[lifecycle]}
      {needsHuman ? <span className="ui-lifecycle-needs-human">needs human</span> : null}
    </Badge>
  );
}
