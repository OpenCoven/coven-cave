"use client";

import { Badge } from "@opencoven/ui/components/ui/badge";
import { Icon } from "@/lib/icon";
import type { CardLifecycle } from "@/lib/cave-board-types";

const LABEL: Record<CardLifecycle, string> = {
  queued: "Queued",
  dispatched: "Dispatched",
  running: "Running",
  review: "Review",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

type Props = {
  lifecycle: CardLifecycle;
  needsHuman?: boolean;
  className?: string;
};

/** The task's state. One waiting on a person keeps its own word and turns red
 *  with a warning icon; the reason is in the tooltip and read aloud. */
export function LifecycleBadge({ lifecycle, needsHuman, className }: Props) {
  return (
    <Badge
      className={`ui-lifecycle-badge${className ? ` ${className}` : ""}`}
      data-lifecycle={lifecycle}
      data-needs-human={needsHuman ? "true" : undefined}
      title={needsHuman ? `${LABEL[lifecycle]}, needs your attention` : LABEL[lifecycle]}
    >
      {needsHuman ? <Icon name="ph:warning-circle-fill" width={11} aria-hidden /> : null}
      {LABEL[lifecycle]}
      {needsHuman ? <span className="sr-only">, needs your attention</span> : null}
    </Badge>
  );
}
