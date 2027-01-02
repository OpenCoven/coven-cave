"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { forwardRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Icon } from "@/lib/icon";
import type { CardLifecycle } from "@/lib/cave-board-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { AccessCell } from "@/lib/projects/project-access-matrix";
import type { ProjectPageStatus } from "@/lib/projects/project-page-status";
import {
  CHAT_ACTIVITY_DAYS,
  chatActivitySummary,
  dayBarLevel,
  taskStripSegments,
  type ProjectStats,
  type TaskBucket,
} from "@/lib/projects/project-stats";

/** A familiar paired with what it can reach in one project. */
export type FamiliarAccess = { familiar: ResolvedFamiliar; cell: AccessCell };

function levelWord(cell: AccessCell): string {
  return cell.state === "write" ? "Full" : cell.state === "read" ? "Read" : "No access";
}

/**
 * Up to four overlapping avatars for the familiars that can reach a project.
 * The stack is one image to assistive tech; its name lists every familiar and
 * level, including the ones folded into "+n".
 */
export function FamiliarStack({ entries, size = "md" }: { entries: readonly FamiliarAccess[]; size?: "sm" | "md" }) {
  if (entries.length === 0) {
    return <span className="cave-projects__muted">None</span>;
  }
  const shown = entries.slice(0, 4);
  const rest = entries.length - shown.length;
  const label = entries.map((entry) => `${entry.familiar.display_name} · ${levelWord(entry.cell)}`).join(", ");
  return (
    <span className="cave-projects__stack" role="img" aria-label={`Familiars with access: ${label}`} title={label}>
      {shown.map((entry) => (
        <span key={entry.familiar.id} className="cave-projects__stack-item" aria-hidden>
          <FamiliarAvatar familiar={entry.familiar} size={size} />
        </span>
      ))}
      {rest > 0 ? (
        <span className="cave-projects__stack-more" aria-hidden>
          +{rest}
        </span>
      ) : null}
    </span>
  );
}

/** The state word, with a dot only for live states. The word carries the meaning; colour repeats it. */
export function ProjectStatusLabel({ status, pill = false }: { status: ProjectPageStatus; pill?: boolean }) {
  return (
    <span
      className={`cave-projects__status${pill ? " cave-projects__status--pill" : ""}`}
      data-tone={status.tone}
      data-kind={status.kind}
    >
      {status.live ? <span className="cave-projects__status-dot" aria-hidden /> : null}
      {status.label}
    </span>
  );
}

const SEGMENTS = [
  { key: "running", word: "running" },
  { key: "review", word: "in review" },
  { key: "failed", word: "failed" },
  { key: "queued", word: "queued" },
] as const;

function grow(count: number): CSSProperties {
  return { flexGrow: count };
}

/** The open tasks as one proportional bar: running, review, failed, queued. */
export function TaskBar({ tasks }: { tasks: ProjectStats["tasks"] }) {
  const parts = SEGMENTS.filter((segment) => tasks[segment.key] > 0);
  const label = parts.length > 0
    ? parts.map((segment) => `${tasks[segment.key]} ${segment.word}`).join(", ")
    : "No open tasks";
  return (
    <span className="cave-projects__taskbar" role="img" aria-label={label} title={label}>
      {parts.map((segment) => (
        <span
          key={segment.key}
          className="cave-projects__taskbar-seg"
          data-lifecycle={segment.key}
          style={grow(tasks[segment.key])}
        />
      ))}
    </span>
  );
}

/** Six steps of intensity; a day with six or more chats is as strong as it gets. */
function heatLevel(count: number): number {
  return Math.min(6, Math.max(0, count));
}

/** Fourteen days of chats as cells, oldest first. */
export function HeatStrip({ stats }: { stats: Pick<ProjectStats, "chatBuckets" | "recentChats"> }) {
  return (
    <span className="cave-projects__heat" role="img" aria-label={chatActivitySummary(stats)}>
      {stats.chatBuckets.slice(-CHAT_ACTIVITY_DAYS).map((count, index) => (
        <span key={index} className="cave-projects__heat-cell" data-level={heatLevel(count)} />
      ))}
    </span>
  );
}

/** Pin toggle. Its name says what the next press does. */
export function PinButton({
  name,
  pinned,
  onToggle,
  size = "md",
}: {
  name: string;
  pinned: boolean;
  onToggle: () => void;
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      className={`cave-projects__pin focus-ring${size === "sm" ? " cave-projects__pin--sm" : ""}`}
      aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
      aria-pressed={pinned}
      title={pinned ? "Unpin" : "Pin to the top"}
      data-pinned={pinned || undefined}
      onClick={(event) => {
        // The pin sits inside a row or card that opens the project.
        event.stopPropagation();
        onToggle();
      }}
    >
      <Icon name={pinned ? "ph:push-pin-fill" : "ph:push-pin"} width={14} aria-hidden />
    </button>
  );
}

/**
 * The one section header on Projects: a sentence-case label, a quiet count,
 * and an optional link at the right edge. The count sits outside the heading
 * so the section's name stays its label.
 */
export function SectionHeader({
  id,
  label,
  count,
  action,
  as: Tag = "h3",
}: {
  id?: string;
  label: ReactNode;
  count?: number;
  action?: ReactNode;
  as?: "h3" | "h4" | "span";
}) {
  return (
    <div className="cave-projects__section-head">
      <Tag className="cave-projects__section-label" id={id}>{label}</Tag>
      {typeof count === "number" ? <span className="cave-projects__section-count">{count}</span> : null}
      {action ? <span className="cave-projects__section-action">{action}</span> : null}
    </div>
  );
}

const LIFECYCLE_CHIP: Record<CardLifecycle, { label: string; tone: "accent" | "warning" | "danger" | "muted" | "neutral" }> = {
  queued: { label: "Queued", tone: "neutral" },
  dispatched: { label: "Starting", tone: "accent" },
  running: { label: "Running", tone: "accent" },
  review: { label: "Needs review", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  completed: { label: "Completed", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

/** A task's state as Projects' sentence-case chip: the word carries the
 *  meaning, the tone repeats it, and live work keeps its dot. */
export function TaskStatusChip({ lifecycle }: { lifecycle: CardLifecycle }) {
  const chip = LIFECYCLE_CHIP[lifecycle];
  const live = lifecycle === "running" || lifecycle === "dispatched";
  return (
    <span className="cave-projects__status cave-projects__status--chip" data-tone={chip.tone} data-lifecycle={lifecycle}>
      {live ? <span className="cave-projects__status-dot" aria-hidden /> : null}
      {chip.label}
    </span>
  );
}

/**
 * A project's tasks as one segmented strip of the states that hold any, each
 * a button that opens Tasks on that state. With no tasks at all it is one
 * line and an action.
 */
export function TaskStrip({
  tasks,
  onOpenState,
  onStart,
}: {
  tasks: ProjectStats["tasks"];
  onOpenState: (bucket: TaskBucket) => void;
  onStart: () => void;
}) {
  const segments = taskStripSegments(tasks);
  if (segments.length === 0) {
    return (
      <p className="cave-projects__strip-idle">
        No tasks yet.{" "}
        <CovenButton variant="link" density="compact" type="button" className="cave-projects__inline-action focus-ring" onClick={onStart}>
          Start one
        </CovenButton>
      </p>
    );
  }
  return (
    <div className="cave-projects__strip" role="group" aria-label="Tasks by state">
      {segments.map((segment) => (
        <button
          key={segment.bucket}
          type="button"
          className="cave-projects__strip-seg focus-ring"
          data-bucket={segment.bucket}
          data-tone={segment.tone}
          onClick={() => onOpenState(segment.bucket)}
        >
          <span className="cave-projects__strip-dot" aria-hidden />
          <span className="cave-projects__strip-label">{segment.label}</span>
          <span className="cave-projects__strip-count">{segment.count}</span>
          <span className="sr-only">{segment.count === 1 ? " task" : " tasks"}, show in Tasks</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Fourteen days of chats as small bars, oldest first. The bars are one image
 * whose name is the summary; pointing at a day, or arrowing through them with
 * the bars focused, reads that day's count in the line beneath.
 */
export function ActivityBars({ buckets, labels }: { buckets: readonly number[]; labels: readonly string[] }) {
  const days = buckets.slice(-CHAT_ACTIVITY_DAYS);
  const max = Math.max(0, ...days);
  const [day, setDay] = useState<number | null>(null);
  const last = days.length - 1;
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = day ?? last;
    const next =
      event.key === "ArrowLeft" ? Math.max(0, from - 1)
        : event.key === "ArrowRight" ? Math.min(last, from + 1)
          : event.key === "Home" ? 0
            : event.key === "End" ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setDay(next);
  };
  const count = day === null ? 0 : days[day] ?? 0;
  return (
    <div className="cave-projects__days">
      <div
        className="cave-projects__days-bars focus-ring"
        role="img"
        aria-label={`${chatActivitySummary({ recentChats: days.reduce((sum, n) => sum + n, 0) })}. Arrow keys read each day.`}
        tabIndex={0}
        onFocus={() => setDay((value) => value ?? last)}
        onBlur={() => setDay(null)}
        onKeyDown={move}
        onPointerLeave={() => setDay(null)}
      >
        {days.map((value, index) => (
          <span
            key={index}
            className="cave-projects__day"
            data-level={dayBarLevel(value, max)}
            data-active={index === day || undefined}
            onPointerEnter={() => setDay(index)}
          />
        ))}
      </div>
      <p className="cave-projects__days-readout" aria-live="polite">
        {day === null ? `Last ${CHAT_ACTIVITY_DAYS} days` : `${labels[day] ?? ""}: ${count} chat${count === 1 ? "" : "s"}`}
      </p>
    </div>
  );
}

/**
 * A project's name as the one action that opens it. Its hit area covers the
 * whole row or card it sits in, so the row reads as a link without nesting
 * interactive elements.
 */
export const OpenProjectButton = forwardRef<HTMLButtonElement, { name: string; onOpen: () => void }>(
  function OpenProjectButton({ name, onOpen }, ref) {
    return (
      <button type="button" ref={ref} className="cave-projects__open" onClick={onOpen}>
        {name}
      </button>
    );
  },
);

/** A chat's or task's title as the action that opens it, inside its row. */
export function TitleButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="cave-projects__link-title focus-ring" onClick={onClick}>
      {children}
    </button>
  );
}

/** A quiet "go there" link at the edge of a section: "All 12", "Manage access". */
export function MoreButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="cave-projects__more focus-ring" onClick={onClick}>
      {children}
      <Icon name="ph:caret-right" width={10} aria-hidden />
    </button>
  );
}
