"use client";

import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { ProjectAvatar } from "@/components/project-avatar";
import { RelativeTime } from "@/components/ui/relative-time";
import { Button } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { Sparkline } from "@/components/ui/sparkline";
import { Icon } from "@/lib/icon";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import {
  accessCellAriaLabel,
  accessCellLabel,
  accessCellSentence,
  accessCellViewLabel,
  accessTotals,
  accessTotalsLabel,
  moveGridFocus,
  rowIsUniform,
  type AccessCell,
  type GridPosition,
} from "@/lib/projects/project-access-matrix";
import { chatActivitySummary, chatBucketLabels } from "@/lib/projects/project-stats";
import {
  PINNED_SECTION_KEY,
  sectionNamePeek,
  taskSummary,
  type IndexSection,
  type IndexSort,
  type IndexSortKey,
  type ProjectIndexRow,
} from "@/lib/projects/projects-index";

import {
  FamiliarStack,
  HeatStrip,
  OpenProjectButton,
  PinButton,
  ProjectStatusLabel,
  TaskBar,
  type FamiliarAccess,
} from "./project-bits";

export type IndexRow = ProjectIndexRow<CaveProject>;

type SharedViewProps = {
  /** Familiars that can reach each project, by project id. */
  accessByProject: ReadonlyMap<string, FamiliarAccess[]>;
  /** True when Board cards could not be read, so task counts are unknown. */
  tasksUnavailable: boolean;
  flashId: string | null;
  onOpen: (projectId: string) => void;
  onTogglePin: (projectId: string) => void;
};

const NO_ACCESS: FamiliarAccess[] = [];

function sortState(sort: IndexSort, key: IndexSortKey): "ascending" | "descending" | "none" {
  if (sort.key !== key) return "none";
  return sort.dir === 1 ? "ascending" : "descending";
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: IndexSortKey;
  sort: IndexSort;
  onSort: (key: IndexSortKey) => void;
  className?: string;
}) {
  const state = sortState(sort, sortKey);
  return (
    <span role="columnheader" aria-sort={state} className={className}>
      <button
        type="button"
        className="cave-projects__sort focus-ring"
        data-active={state !== "none" || undefined}
        onClick={() => onSort(sortKey)}
      >
        {label}
        {state !== "none" ? <span aria-hidden>{state === "ascending" ? " ↑" : " ↓"}</span> : null}
      </button>
    </span>
  );
}

/** Dense rows: one project per line, with sortable columns. */
export function ProjectsRowsView({
  rows,
  total,
  sort,
  now,
  onSort,
  rowRefs,
  accessByProject,
  tasksUnavailable,
  flashId,
  onOpen,
  onTogglePin,
}: SharedViewProps & {
  rows: readonly IndexRow[];
  total: number;
  sort: IndexSort;
  now: number;
  onSort: (key: IndexSortKey) => void;
  /** The open button of each row, in order, for arrow-key movement. */
  rowRefs: RefObject<Array<HTMLButtonElement | null>>;
}) {
  const labels = useMemo(() => chatBucketLabels(now), [now]);
  return (
    <div className="cave-projects__rows">
      <div className="cave-projects__table" role="table" aria-label="Projects" aria-rowcount={rows.length + 1}>
        <div role="rowgroup">
          <div className="cave-projects__row cave-projects__row--head" role="row">
            <SortHeader label="Project" sortKey="name" sort={sort} onSort={onSort} />
            <span role="columnheader" className="cave-projects__col-wide">Familiars</span>
            <SortHeader label="Tasks" sortKey="tasks" sort={sort} onSort={onSort} className="cave-projects__col-wide" />
            <span role="columnheader" className="cave-projects__col-wide">Chats · 14d</span>
            <span role="columnheader">Status</span>
            <SortHeader label="Last active" sortKey="recent" sort={sort} onSort={onSort} className="cave-projects__col-wide" />
            <span role="columnheader"><span className="sr-only">Pin</span></span>
          </div>
        </div>
        <div role="rowgroup" className="cave-projects__row-list">
          {rows.map((row, index) => {
            const { project, stats } = row;
            const points = stats.chatBuckets.map((value, bucket) => ({ label: labels[bucket] ?? "", value }));
            return (
              <div
                key={project.id}
                className="cave-projects__row"
                role="row"
                data-flash={flashId === project.id || undefined}
              >
                <span role="cell" className="cave-projects__cell-project">
                  <ProjectAvatar name={project.name} root={project.root} color={project.color} size="lg" />
                  <span className="cave-projects__name-block">
                    <OpenProjectButton
                      ref={(element) => {
                        rowRefs.current[index] = element;
                      }}
                      name={project.name}
                      onOpen={() => onOpen(project.id)}
                    />
                    <span className="cave-projects__root" title={project.root}>{row.displayRoot}</span>
                  </span>
                </span>
                <span role="cell" className="cave-projects__col-wide">
                  <FamiliarStack entries={accessByProject.get(project.id) ?? NO_ACCESS} />
                </span>
                <span role="cell" className="cave-projects__col-wide cave-projects__cell-tasks">
                  {tasksUnavailable ? (
                    <span className="cave-projects__muted">Tasks unavailable</span>
                  ) : (
                    <>
                      <span className="cave-projects__task-summary">{taskSummary(stats)}</span>
                      <TaskBar tasks={stats.tasks} />
                    </>
                  )}
                </span>
                <span role="cell" className="cave-projects__col-wide">
                  <span className="cave-projects__spark" role="img" aria-label={chatActivitySummary(stats)}>
                    <Sparkline points={points} color="var(--accent-presence)" height={24} />
                  </span>
                </span>
                <span role="cell">
                  <ProjectStatusLabel status={row.status} />
                </span>
                <span role="cell" className="cave-projects__col-wide cave-projects__last">
                  <RelativeTime iso={stats.lastActiveAt} now={now} fallback="Never" />
                </span>
                <span role="cell" className="cave-projects__cell-pin">
                  <PinButton name={project.name} pinned={row.pinned} onToggle={() => onTogglePin(project.id)} />
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <footer className="cave-projects__footer">
        <span className="cave-projects__keys" aria-hidden>
          <kbd>/</kbd> filter · <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>↵</kbd> open · <kbd>N</kbd> new project · <kbd>esc</kbd> clear
        </span>
        <span className="cave-projects__count">
          {rows.length} of {total} project{total === 1 ? "" : "s"}
        </span>
      </footer>
    </div>
  );
}

/** Cards grouped by organization, with a Pinned section first. */
export function ProjectsGridView({
  sections,
  searching,
  onToggleSection,
  accessByProject,
  tasksUnavailable,
  flashId,
  onOpen,
  onTogglePin,
}: SharedViewProps & {
  sections: readonly IndexSection<IndexRow>[];
  searching: boolean;
  onToggleSection: (key: string) => void;
}) {
  return (
    <div className="cave-projects__grid-scroll">
      {sections.map((section) => {
        const headingId = `cave-projects-section-${section.key}`;
        return (
          <section key={section.key} className="cave-projects__section" aria-labelledby={headingId}>
            <h3 className="cave-projects__section-head" id={headingId}>
              <button
                type="button"
                className="cave-projects__section-toggle focus-ring"
                aria-expanded={!section.collapsed}
                // A search keeps every section open so no match is hidden.
                disabled={searching}
                onClick={() => onToggleSection(section.key)}
              >
                <Icon name={section.collapsed ? "ph:caret-right" : "ph:caret-down"} width={11} aria-hidden />
                <span className="cave-projects__section-label">{section.label}</span>
                <span className="cave-projects__section-count">{section.rows.length}</span>
              </button>
              {section.collapsed ? (
                <span className="cave-projects__section-peek">
                  {sectionNamePeek(section.rows.map((row) => row.project.name))}
                </span>
              ) : null}
              <span className="cave-projects__section-rule" aria-hidden />
            </h3>
            {section.collapsed ? null : (
              <ul className="cave-projects__cards">
                {section.rows.map((row) => {
                  const { project, stats } = row;
                  const chats = `${stats.chats} chat${stats.chats === 1 ? "" : "s"}`;
                  return (
                    <li
                      key={`${section.key === PINNED_SECTION_KEY ? "pin-" : ""}${project.id}`}
                      className="cave-projects__card"
                      data-flash={flashId === project.id || undefined}
                    >
                      <div className="cave-projects__card-head">
                        <ProjectAvatar name={project.name} root={project.root} color={project.color} size="lg" />
                        <span className="cave-projects__name-block">
                          <OpenProjectButton name={project.name} onOpen={() => onOpen(project.id)} />
                          <span className="cave-projects__root" title={project.root}>{row.displayRoot}</span>
                        </span>
                        <PinButton
                          name={project.name}
                          pinned={row.pinned}
                          size="sm"
                          onToggle={() => onTogglePin(project.id)}
                        />
                      </div>
                      <HeatStrip stats={stats} />
                      <div className="cave-projects__card-foot">
                        <FamiliarStack entries={accessByProject.get(project.id) ?? NO_ACCESS} size="md" />
                        <span className="cave-projects__card-meta">
                          {tasksUnavailable ? chats : `${stats.open} open · ${chats}`}
                        </span>
                        <ProjectStatusLabel status={row.status} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function columns(count: number): CSSProperties {
  return { ["--cave-projects-cols" as string]: String(count) };
}

/** The legend and how editing works, on demand instead of always on screen. */
function AccessLegend() {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={anchorRef}
        variant="ghost"
        size="sm"
        leadingIcon="ph:info"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        Legend
      </Button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        placement="bottom-end"
        minWidth={280}
        ariaLabel="Access legend"
        className="cave-projects__legend"
      >
        <div className="cave-projects__legend-body">
          <ul className="cave-projects__legend-list">
            <li><span className="cave-projects__mark" data-level="write" aria-hidden />Full: can read and change files</li>
            <li><span className="cave-projects__mark" data-level="read" aria-hidden />Read: can look but not change</li>
            <li><span className="cave-projects__mark" data-level="none" aria-hidden />No access</li>
            <li><span className="cave-projects__mark" data-level="write" data-inherited aria-hidden />Dashed: from a group, not its own grant</li>
          </ul>
          <p className="cave-projects__legend-note">
            Choose Edit access, then click a cell or press Space to cycle none, read, full. Nothing changes until you save.
            Group access is edited on Familiar → Projects.
          </p>
        </div>
      </Popover>
    </>
  );
}

/**
 * Every project against every familiar. View first: quiet marks you can read
 * at a glance. "Edit access" turns the cells into cycling controls whose
 * changes wait for Save (#6844).
 */
export function ProjectsAccessView({
  rows,
  familiars,
  cellFor,
  changedKeys,
  pendingKeys,
  privateStateIds,
  editing,
  differsOnly,
  onToggleDiffers,
  onEdit,
  onDiscard,
  onSave,
  onOpen,
  onCycle,
}: {
  rows: readonly IndexRow[];
  familiars: readonly ResolvedFamiliar[];
  /** The cell as shown, draft edits included. */
  cellFor: (projectId: string, familiarId: string) => AccessCell;
  /** `familiarId:projectId` keys with an unsaved edit. */
  changedKeys: ReadonlySet<string>;
  /** `familiarId:projectId` keys with a change in flight. */
  pendingKeys: ReadonlySet<string>;
  privateStateIds: ReadonlySet<string>;
  editing: boolean;
  differsOnly: boolean;
  onToggleDiffers: () => void;
  onEdit: () => void;
  onDiscard: () => void;
  onSave: () => void;
  onOpen: (projectId: string) => void;
  onCycle: (cell: AccessCell) => void;
}) {
  const shown = useMemo(
    () =>
      differsOnly
        ? rows.filter((row) => !rowIsUniform(familiars.map((familiar) => cellFor(row.project.id, familiar.id).state)))
        : rows,
    [rows, familiars, cellFor, differsOnly],
  );
  // One tab stop for the whole grid; arrows move within it.
  const [active, setActive] = useState<GridPosition>({ row: 0, col: 0 });
  const cellRefs = useRef(new Map<string, HTMLElement>());
  const size = { rows: shown.length, cols: familiars.length + 1 };
  const at = { row: Math.min(active.row, Math.max(0, size.rows - 1)), col: Math.min(active.col, size.cols - 1) };
  const isActive = (row: number, col: number) => at.row === row && at.col === col;
  const register = (row: number, col: number) => (node: HTMLElement | null) => {
    if (node) cellRefs.current.set(`${row}:${col}`, node);
    else cellRefs.current.delete(`${row}:${col}`);
  };
  const focusAt = (next: GridPosition) => {
    setActive(next);
    cellRefs.current.get(`${next.row}:${next.col}`)?.focus();
  };
  const onGridKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-row][data-col]");
    if (!target) return;
    const from = { row: Number(target.dataset.row), col: Number(target.dataset.col) };
    const next = moveGridFocus(from, event.key, size);
    if (!next) return;
    event.preventDefault();
    focusAt(next);
  };
  const pending = changedKeys.size;

  return (
    <section className="cave-projects__matrix" aria-labelledby="cave-projects-matrix-title">
      <header className="cave-projects__matrix-head">
        <div className="cave-projects__matrix-intro">
          <h3 id="cave-projects-matrix-title" className="cave-projects__matrix-title">Access matrix</h3>
          <p className="cave-projects__matrix-explain">
            Which familiars can open each project. {editing ? "Edits wait for Save." : "Choose Edit access to change it."}
          </p>
        </div>
        <div className="cave-projects__matrix-tools">
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="ph:sliders-horizontal"
            aria-pressed={differsOnly}
            data-pressed={differsOnly || undefined}
            className="cave-projects__matrix-differs"
            onClick={onToggleDiffers}
          >
            Differs from default
          </Button>
          <AccessLegend />
          {editing ? (
            <>
              <span className="cave-projects__matrix-pending" role="status">
                {pending === 0 ? "No changes yet" : `${pending} change${pending === 1 ? "" : "s"}`}
              </span>
              <Button variant="ghost" size="sm" onClick={onDiscard}>
                Discard
              </Button>
              <Button variant="primary" size="sm" disabled={pending === 0} onClick={onSave}>
                Save
              </Button>
            </>
          ) : (
            <Button variant="secondary" size="sm" leadingIcon="ph:pencil-simple" onClick={onEdit}>
              Edit access
            </Button>
          )}
        </div>
      </header>
      {shown.length === 0 ? (
        <p className="cave-projects__matrix-none">Every familiar has the same access to each of these projects.</p>
      ) : (
        <div className="cave-projects__matrix-scroll">
          <table
            className="cave-projects__matrix-table"
            style={columns(familiars.length)}
            role="grid"
            aria-labelledby="cave-projects-matrix-title"
            aria-readonly={!editing}
            data-editing={editing || undefined}
            onKeyDown={onGridKeyDown}
          >
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader" className="cave-projects__matrix-corner">
                  <span className="sr-only">Project</span>
                </th>
                {familiars.map((familiar) => {
                  const totals = accessTotals(shown.map((row) => cellFor(row.project.id, familiar.id).state));
                  return (
                    <th key={familiar.id} scope="col" role="columnheader" className="cave-projects__matrix-col">
                      <FamiliarAvatar familiar={familiar} size="md" />
                      <span className="cave-projects__matrix-name">{familiar.display_name}</span>
                      <span className="cave-projects__matrix-tally" aria-hidden>
                        <span data-level="write">{totals.full}</span>
                        <span data-level="read">{totals.read}</span>
                      </span>
                      <span className="sr-only">: {accessTotalsLabel(totals)}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {shown.map((row, rowIndex) => {
                const { project } = row;
                const locked = privateStateIds.has(project.id);
                return (
                  <tr key={project.id} role="row">
                    <th scope="row" role="rowheader" className="cave-projects__matrix-row">
                      <ProjectAvatar name={project.name} root={project.root} color={project.color} size="md" />
                      <button
                        ref={register(rowIndex, 0)}
                        type="button"
                        className="cave-projects__matrix-open focus-ring"
                        data-row={rowIndex}
                        data-col={0}
                        tabIndex={isActive(rowIndex, 0) ? 0 : -1}
                        onFocus={() => setActive({ row: rowIndex, col: 0 })}
                        onClick={() => onOpen(project.id)}
                      >
                        {project.name}
                      </button>
                      {locked ? (
                        <span
                          className="cave-projects__matrix-lock"
                          role="img"
                          aria-label="Holds Cave’s private state: Read at most"
                          title="Holds Cave’s private state: Read at most"
                        >
                          <Icon name="ph:lock-simple" width={12} aria-hidden />
                        </span>
                      ) : null}
                    </th>
                    {familiars.map((familiar, familiarIndex) => {
                      const col = familiarIndex + 1;
                      const cell = cellFor(project.id, familiar.id);
                      const key = `${familiar.id}:${project.id}`;
                      const names = { familiar: familiar.display_name, project: project.name };
                      const changed = changedKeys.has(key);
                      const busy = pendingKeys.has(key);
                      const label = editing
                        ? `${accessCellAriaLabel(cell, names)}${changed ? " Unsaved." : ""}`
                        : accessCellViewLabel(cell, names);
                      return (
                        <td
                          key={familiar.id}
                          ref={register(rowIndex, col)}
                          role="gridcell"
                          className="cave-projects__matrix-cell focus-ring"
                          data-row={rowIndex}
                          data-col={col}
                          data-state={cell.state}
                          data-inherited={cell.inherited || undefined}
                          data-changed={changed || undefined}
                          tabIndex={isActive(rowIndex, col) ? 0 : -1}
                          aria-label={label}
                          aria-busy={busy || undefined}
                          title={editing ? accessCellSentence(cell, names) : accessCellViewLabel(cell, names)}
                          onFocus={() => setActive({ row: rowIndex, col })}
                          onClick={() => {
                            setActive({ row: rowIndex, col });
                            if (editing && !busy) onCycle(cell);
                          }}
                          onKeyDown={(event) => {
                            if (!editing || busy || (event.key !== " " && event.key !== "Enter")) return;
                            event.preventDefault();
                            onCycle(cell);
                          }}
                        >
                          <span className="cave-projects__mark" data-level={cell.state} data-inherited={cell.inherited || undefined} aria-hidden />
                          {editing ? <span className="cave-projects__matrix-cell-word" aria-hidden>{accessCellLabel(cell)}</span> : null}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
