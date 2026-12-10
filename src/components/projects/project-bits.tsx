"use client";

import { forwardRef, type CSSProperties, type ReactNode } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Icon } from "@/lib/icon";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { AccessCell } from "@/lib/projects/project-access-matrix";
import type { ProjectPageStatus } from "@/lib/projects/project-page-status";
import {
  CHAT_ACTIVITY_DAYS,
  chatActivitySummary,
  type ProjectStats,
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

/** Tiny uppercase section label. */
export function Eyebrow({ children, as: Tag = "h3" }: { children: ReactNode; as?: "h3" | "h4" | "span" }) {
  return <Tag className="cave-projects__eyebrow">{children}</Tag>;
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
