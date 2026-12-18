"use client";

import { toggleSetMember } from "@/lib/toggle-set-member";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeReviewQueueControls } from "@/components/code-review-queue-controls";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { HiddenUnicodeText } from "@/components/ui/hidden-unicode-text";
import { IconButton } from "@/components/ui/icon-button";
import { StandardSelect } from "@/components/ui/select";
import { useAnnouncer } from "@/components/ui/live-region";
import { Icon, type IconName } from "@/lib/icon";
import { copyText } from "@/lib/clipboard";
import { CODE_TRACKER_DETAIL_MIN_WIDTH_PX, codeSessionBranch, codeSessionWorkRoot, type CodeWorkbenchTab } from "@/lib/code-surface";
import { useWorktreeChanges } from "@/lib/use-worktree-changes";
import { resolveFamiliar, type ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { CodeQueueMode, CodeReviewQueue } from "@/lib/code-review-queue";
import type { SessionRow } from "@/lib/types";
import "@/styles/code-tracker.css";

type Field = "status" | "project" | "familiar";
const fields: Field[] = ["status", "project", "familiar"];
const names = { status: "Status", project: "Project", familiar: "Familiar" };
const icons: Record<string, IconName> = {
  running: "ph:pulse",
  completed: "ph:check-circle",
  failed: "ph:warning",
  paused: "ph:pause",
  queued: "ph:hourglass",
};
function display(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
function fieldValue(row: SessionRow, field: Field) {
  if (field === "project") return row.project_root || "";
  if (field === "familiar") return row.familiarId || "";
  return row.status || "unreported";
}
function title(row: SessionRow) {
  return row.title?.trim() || row.id;
}

type TrackerProps = {
  queue: CodeReviewQueue;
  mode: CodeQueueMode;
  setMode: (mode: CodeQueueMode) => void;
  selected: SessionRow | null;
  onSelect: (id: string | null) => void;
  onOpen: (row: SessionRow, tab: CodeWorkbenchTab, path?: string) => void;
  onChat: (id: string, familiarId?: string | null) => void;
  onNew: () => void;
  onRetry?: () => void;
  familiar?: { id: string; display_name: string };
  /** Resolved familiars, for their avatars. A familiar missing here still
   *  gets its glyph, named by its label. */
  familiars?: readonly ResolvedFamiliar[];
  loading?: boolean;
  failed?: boolean;
};
function SessionDetails({
  row,
  familiar,
  onClose,
  onOpen,
  onChat,
}: Pick<TrackerProps, "familiar" | "onOpen" | "onChat"> & { row: SessionRow; onClose: () => void }) {
  const { announce } = useAnnouncer();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const desk = heading.current?.closest(".code-desk-page");
    if (desk && desk.clientWidth < CODE_TRACKER_DETAIL_MIN_WIDTH_PX) heading.current?.focus({ preventScroll: true });
  }, [row.id]);
  const changes = useWorktreeChanges(codeSessionWorkRoot(row), row.status === "running");
  async function copyLink() {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set("mode", "code");
    url.searchParams.set("session", row.id);
    announce((await copyText(url.href)) ? "Session link copied." : "Could not copy the session link.");
  }
  const changedCount = changes.files.length;
  const description = changes.ok && changes.repoRoot && !changes.missingRoot
    ? changedCount === 0
      ? "The working tree is clean."
      : `The working tree has ${changedCount} changed file${changedCount === 1 ? "" : "s"}.`
    : null;
  const properties = [
    ["Status", display(fieldValue(row, "status"))],
    ["Familiar", familiar?.id === row.familiarId ? familiar?.display_name : row.familiarId],
    ["Project", row.project_root?.split(/[\\/]/).filter(Boolean).at(-1)],
    ["Branch", codeSessionBranch(row)],
    ["Harness", row.harness],
    ["Model", row.model],
  ];
  return (
    <aside
      className="code-tracker__detail"
      aria-label="Session details"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="code-tracker__detail-bar">
        <code title={row.id}>{row.id}</code>
        <IconButton
          size="sm"
          icon="ph:link-simple"
          aria-label="Copy session link"
          title="Copy session link"
          onClick={() => void copyLink()}
        />
        <IconButton
          size="sm"
          icon="ph:x"
          aria-label="Close session details"
          title="Close session details"
          onClick={onClose}
        />
      </div>
      <div className="code-tracker__detail-body">
        <h3 ref={heading} tabIndex={-1}>
          <HiddenUnicodeText text={title(row)} />
        </h3>
        {description && <p className="code-tracker__description">{description}</p>}
        <div className="code-tracker__actions">
          <Button size="sm" leadingIcon="ph:code" onClick={() => onOpen(row, "files")}>
            Open workbench
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChat(row.id, row.familiarId)}>
            Open in Chat
          </Button>
        </div>
        <dl>
          {properties
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <HiddenUnicodeText text={value || ""} />
                </dd>
              </div>
            ))}
        </dl>
        {(row.diff || changes.files.length > 0) && (
          <section>
            <h4>Changes</h4>
            <Button size="xs" variant="ghost" leadingIcon="ph:git-diff" onClick={() => onOpen(row, "diff")}>
              View diff{row.diff ? ` · +${row.diff.additions} −${row.diff.deletions}` : ""}
            </Button>
            {changes.files.map((file) => (
              <Button
                key={file.path}
                size="xs"
                variant="ghost"
                title={file.path}
                onClick={() => onOpen(row, "diff", file.path)}
              >
                <HiddenUnicodeText text={file.path} />
              </Button>
            ))}
          </section>
        )}
        {row.pullRequest?.number && (
          <section>
            <h4>Pull request</h4>
            <Button size="xs" variant="ghost" onClick={() => onOpen(row, "pr")}>
              {row.pullRequest.repo} #{row.pullRequest.number}
            </Button>
          </section>
        )}
        {(row.created_at || row.updated_at) && (
          <section>
            <h4>Activity</h4>
            <dl>
              {[
                ["Created", row.created_at],
                ["Updated", row.updated_at],
              ].map(([label, stamp]) =>
                stamp && Number.isFinite(Date.parse(stamp)) ? (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <time dateTime={stamp}>{new Date(stamp).toLocaleString()}</time>
                    </dd>
                  </div>
                ) : null,
              )}
            </dl>
          </section>
        )}
      </div>
    </aside>
  );
}

export function CodeTracker({
  queue,
  mode,
  setMode,
  selected,
  onSelect,
  onOpen,
  onChat,
  onNew,
  onRetry,
  familiar,
  familiars,
  loading,
  failed,
}: TrackerProps) {
  const [filters, setFilters] = useState<Partial<Record<Field, string>>>({});
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  const labelFor = (field: Field, value: string) =>
    field === "project"
      ? value.split(/[\\/]/).filter(Boolean).at(-1) || value
      : field === "status"
        ? display(value)
        : field === "familiar" && familiar?.id === value
          ? familiar.display_name
          : value;
  const options = (field: Field) =>
    Array.from(new Set(queue.sessions.map((row) => fieldValue(row, field)).filter(Boolean)))
      .sort()
      .map((value) => ({ value, label: labelFor(field, value) }));
  // The familiar's avatar, not two letters of its name ("Nova" read as "NO", #6916).
  const avatarFor = (id: string) =>
    familiars?.find((candidate) => candidate.id === id) ??
    resolveFamiliar({ id, display_name: labelFor("familiar", id), role: "" }, { archived: false });
  // One familiar filters nothing, so its filter only shows with two or more.
  const familiarOptions = options("familiar");
  const matches = (row: SessionRow, current = filters) =>
    fields.every((field) => !current[field] || fieldValue(row, field) === current[field]);
  function apply(field: Field, value: string) {
    const next = { ...filters, [field]: value };
    setFilters(next);
    if (selected && !matches(selected, next)) onSelect(null);
  }
  // The header picker can select a session outside the list's local filters.
  // Reveal that row without discarding compatible filters or other group choices.
  const selectedId = selected?.id;
  const selectedStatus = selected && fieldValue(selected, "status");
  const selectedProject = selected?.project_root;
  const selectedFamiliar = selected?.familiarId;
  useEffect(() => {
    if (!selectedId || !selectedStatus) return;
    const values = { project: selectedProject, status: selectedStatus, familiar: selectedFamiliar };
    setFilters((previous) => {
      const conflicts = fields.filter((field) => previous[field] && previous[field] !== values[field]);
      if (!conflicts.length) return previous;
      const next = { ...previous };
      for (const field of conflicts) delete next[field];
      return next;
    });
    setFolded((previous) => {
      if (!previous.has(selectedStatus)) return previous;
      const next = new Set(previous);
      next.delete(selectedStatus);
      return next;
    });
  }, [selectedId, selectedProject, selectedFamiliar, selectedStatus]);
  const grouped = new Map<string, SessionRow[]>();
  for (const row of queue.sessions.filter((row) => matches(row))) {
    const status = fieldValue(row, "status");
    if (!grouped.has(status)) grouped.set(status, []);
    grouped.get(status)!.push(row);
  }
  function close() {
    const id = selected?.id;
    onSelect(null);
    requestAnimationFrame(() => {
      const trigger =
        id && list.current?.querySelector<HTMLButtonElement>(`[data-code-session-id="${CSS.escape(id)}"]`);
      (trigger || list.current?.querySelector<HTMLButtonElement>("button"))?.focus();
    });
  }
  return (
    <div className="code-tracker" data-detail={!!selected}>
      <div className="code-tracker__list" role="navigation" aria-label="Coding sessions" ref={list}>
        <div className="code-tracker__tools">
          <StandardSelect
            label="Filter sessions"
            title="Filter sessions"
            value=""
            showCaret={false}
            renderValue={() => (
              <>
                <Icon name="ph:funnel" width={14} /> Filter
              </>
            )}
            options={fields.map((field) => ({
              label: names[field],
              options: options(field).map((option) => ({ ...option, value: field + ":" + option.value })),
            }))}
            onChange={(key) => {
              const i = key.indexOf(":");
              apply(key.slice(0, i) as Field, key.slice(i + 1));
            }}
          />
          {familiarOptions.length > 1 && familiarOptions.map((actor) => (
            <Button
              key={actor.value}
              className="code-tracker__avatar"
              size="xs"
              aria-label={`Filter by ${actor.label}`}
              title={actor.label}
              aria-pressed={filters.familiar === actor.value}
              onClick={() => apply("familiar", filters.familiar === actor.value ? "" : actor.value)}
            >
              <FamiliarAvatar familiar={avatarFor(actor.value)} size="sm" />
            </Button>
          ))}
          <span className="code-tracker__spacer" />
          <CodeReviewQueueControls
            mode={mode}
            reviewableCount={queue.reviewableCount}
            allLocalCount={queue.allLocalCount}
            outsideCurrentFilter={queue.outsideCurrentFilter}
            onModeChange={setMode}
          />
          <IconButton icon="ph:plus" aria-label="New session" title="New session" onClick={onNew} />
        </div>
        {fields.some((field) => filters[field]) && (
          <div className="code-tracker__filters" aria-label="Active filters">
            {fields.map(
              (field) =>
                filters[field] && (
                  <div key={field} className="code-tracker__chip">
                    <StandardSelect
                      label={`Edit ${names[field]} filter`}
                      value={filters[field]!}
                      options={options(field)}
                      onChange={(value) => apply(field, value)}
                      renderValue={() => (
                        <>
                          {names[field]} · {labelFor(field, filters[field]!)}
                        </>
                      )}
                    />
                    <IconButton
                      icon="ph:x"
                      size="xs"
                      aria-label={`Remove ${names[field]} filter`}
                      onClick={() => apply(field, "")}
                    />
                  </div>
                ),
            )}
          </div>
        )}
        <div className="code-tracker__scroll">
          {failed && (
            <p role="status">
              Session updates unavailable.{" "}
              {onRetry && (
                <Button size="xs" onClick={onRetry}>
                  Retry
                </Button>
              )}
            </p>
          )}
          {!grouped.size && !failed && (
            <p role="status">
              {loading
                ? "Loading sessions…"
                : fields.some((field) => filters[field])
                  ? "No sessions match these filters."
                  : mode === "reviewable"
                    ? "No GitHub repository sessions need review."
                    : "No local sessions yet."}
            </p>
          )}
          {[...grouped].map(([status, rows]) => (
            <section key={status} aria-label={display(status)}>
              <Button
                variant="ghost"
                size="sm"
                className="code-tracker__group"
                data-status={status}
                aria-expanded={!folded.has(status)}
                onClick={() =>
                  setFolded((previous) => toggleSetMember(previous, status))
                }
              >
                <Icon name={icons[status] || "ph:circle"} width={14} /> {display(status)}{" "}
                <span>{rows.length}</span>
                <Icon name={folded.has(status) ? "ph:caret-right" : "ph:caret-down"} width={11} />
              </Button>
              {!folded.has(status) &&
                rows.map((row) => (
                  <Button
                    variant="ghost"
                    key={row.id}
                    className="code-tracker__row"
                    data-status={status}
                    data-code-session-id={row.id}
                    aria-current={row.id === selected?.id || undefined}
                    title={title(row)}
                    onClick={() => onSelect(row.id)}
                  >
                    <Icon name={icons[status] || "ph:circle"} width={12} />
                    <strong>
                      <HiddenUnicodeText text={title(row)} />
                    </strong>
                    <small title={codeSessionBranch(row) || undefined}>
                      <HiddenUnicodeText text={codeSessionBranch(row) || ""} />
                    </small>
                    {row.familiarId ? (
                      // Named here, so the row reads its familiar whether the
                      // avatar is an image or a glyph.
                      <span
                        className="code-tracker__familiar"
                        role="img"
                        aria-label={labelFor("familiar", row.familiarId)}
                        title={labelFor("familiar", row.familiarId)}
                      >
                        <FamiliarAvatar familiar={avatarFor(row.familiarId)} size="md" />
                      </span>
                    ) : null}
                  </Button>
                ))}
            </section>
          ))}
        </div>
      </div>
      {selected && (
        <SessionDetails
          key={selected.id}
          row={selected}
          familiar={familiar}
          onClose={close}
          onOpen={onOpen}
          onChat={onChat}
        />
      )}
    </div>
  );
}
