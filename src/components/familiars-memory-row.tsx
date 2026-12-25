"use client";
import { ListRow } from "@opencoven/ui/components/ui/list-row";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Icon } from "@/lib/icon";
import type { FileMemoryRow } from "@/lib/memory-rows";
import { formatBytes } from "@/components/familiars-memory-utils";

function compactRowPath(path: string): string {
  const home = path.replace(/^\/Users\/[^/]+/, "~");
  const parts = home.split("/").filter(Boolean);
  if (home.length <= 64 || parts.length <= 4) return home;
  return `${home.startsWith("~") ? "~" : `/${parts[0]}`}/…/${parts.slice(-3).join("/")}`;
}

type MemoryRowItemProps = {
  age: string;
  /** On the timeline (#7095) a row is a point on the day's line: it shows its
   *  time of day instead of an age, and leaves the folder to the reader. */
  timeline?: { title: string; time: string; stamp: string };
  selected: boolean;
  onSelect: () => void;
  onExpand: () => void;
  row: FileMemoryRow;
  onDelete?: () => void;
};

export function MemoryRowItem({
  row,
  age,
  timeline,
  selected,
  onSelect,
  onExpand,
  onDelete,
}: MemoryRowItemProps) {
  const size = formatBytes(row.size);
  return (
    <ListRow selected={selected}
      data-timeline={timeline ? "true" : undefined}
      className={`fm-memory-row group/row relative flex min-w-0 items-stretch gap-1 transition-colors ${
        selected
          ? "is-selected"
          : ""
      }`}
    >
      <CovenButton variant="ghost"
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className="fm-memory-row__main focus-ring-inset flex min-w-0 flex-1 items-start gap-3 text-left"
      >
        {timeline ? (
          <span className="fm-memory-row__node" aria-hidden />
        ) : (
          <span className="fm-memory-row__provenance" data-kind={row.kind}>
            <Icon
              name="ph:file-text"
              width={13}
              aria-hidden
            />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="fm-memory-row__title block min-w-0 flex-1 truncate" title={row.title}>
              {timeline?.title ?? row.title}
            </span>
            {timeline ? (
              <time className="fm-memory-row__age shrink-0" dateTime={row.sortTime} title={timeline.stamp}>{timeline.time}</time>
            ) : (
              <span className="fm-memory-row__age shrink-0">{age}</span>
            )}
          </span>
          {timeline ? null : (
            <span className="mt-0.5 block truncate text-[length:var(--text-xs)] text-[var(--text-secondary)]">
              {compactRowPath(row.path)}
            </span>
          )}
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
            <span className="truncate">{row.sourceLabel}</span>
            {size ? <><span aria-hidden>·</span><span>{size}</span></> : null}
            {row.stale ? (
              <span className="inline-flex items-center gap-1 text-[var(--color-warning)]" title="Stale — suggested for cleanup">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--color-warning)]" />
                <span>stale</span>
              </span>
            ) : null}
          </span>
        </span>
      </CovenButton>
      <div className="fm-memory-row__actions touch-always-visible flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100">
        <CovenButton variant="ghost"
          type="button"
          onClick={onExpand}
          aria-label={`Expand ${row.title} to reader view`}
          title="Expand to reader view"
          className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <Icon name="ph:arrows-out" width={12} aria-hidden />
        </CovenButton>
        {row.kind === "file" && onDelete && row.protection !== "structural" ? (
          <CovenButton variant="ghost"
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${row.title}`}
            className="memory-card-delete focus-ring inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--color-warning)]"
          >
            <Icon name="ph:trash" width={12} aria-hidden />
          </CovenButton>
        ) : null}
      </div>
    </ListRow>
  );
}
