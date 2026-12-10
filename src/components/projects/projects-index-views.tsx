"use client";

import { useMemo, useState, type CSSProperties, type RefObject } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { ProjectAvatar } from "@/components/project-avatar";
import { RelativeTime } from "@/components/ui/relative-time";
import { Sparkline } from "@/components/ui/sparkline";
import { Icon } from "@/lib/icon";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import {
  accessCellAriaLabel,
  accessCellLabel,
  accessCellSentence,
  accessTally,
  type AccessCell,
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

/** Every project against every familiar: the whole coven's access at once. */
export function ProjectsAccessView({
  rows,
  familiars,
  cellFor,
  pendingKeys,
  privateStateIds,
  onOpen,
  onCycle,
}: {
  rows: readonly IndexRow[];
  familiars: readonly ResolvedFamiliar[];
  cellFor: (projectId: string, familiarId: string) => AccessCell;
  /** `familiarId:projectId` keys with a change in flight. */
  pendingKeys: ReadonlySet<string>;
  privateStateIds: ReadonlySet<string>;
  onOpen: (projectId: string) => void;
  onCycle: (cell: AccessCell) => void;
}) {
  const [hint, setHint] = useState<string | null>(null);
  const style = columns(familiars.length);
  return (
    <div className="cave-projects__matrix">
      <div className="cave-projects__matrix-scroll">
        <table className="cave-projects__matrix-table" style={style}>
          <caption className="sr-only">
            Project access by familiar. Activate a cell to cycle that familiar&apos;s own grant: none, read, full.
          </caption>
          <thead>
            <tr>
              <th scope="col" className="cave-projects__matrix-corner">
                <span className="cave-projects__matrix-help">Click a cell to cycle none → read → full.</span>
              </th>
              {familiars.map((familiar) => (
                <th key={familiar.id} scope="col" className="cave-projects__matrix-col">
                  <FamiliarAvatar familiar={familiar} size="md" />
                  <span className="cave-projects__matrix-name">{familiar.display_name}</span>
                  <span className="cave-projects__matrix-tally">
                    {accessTally(rows.map((row) => cellFor(row.project.id, familiar.id).state))}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { project } = row;
              const locked = privateStateIds.has(project.id);
              return (
                <tr key={project.id}>
                  <th scope="row" className="cave-projects__matrix-row">
                    <ProjectAvatar name={project.name} root={project.root} color={project.color} size="md" />
                    <button type="button" className="cave-projects__matrix-open focus-ring" onClick={() => onOpen(project.id)}>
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
                  {familiars.map((familiar) => {
                    const cell = cellFor(project.id, familiar.id);
                    const names = { familiar: familiar.display_name, project: project.name };
                    const sentence = accessCellSentence(cell, names);
                    return (
                      <td key={familiar.id}>
                        <button
                          type="button"
                          className="cave-projects__cell"
                          data-state={cell.state}
                          data-inherited={cell.inherited || undefined}
                          aria-label={accessCellAriaLabel(cell, names)}
                          aria-busy={pendingKeys.has(`${familiar.id}:${project.id}`) || undefined}
                          onClick={() => onCycle(cell)}
                          onMouseEnter={() => setHint(sentence)}
                          onMouseLeave={() => setHint(null)}
                          onFocus={() => setHint(sentence)}
                          onBlur={() => setHint(null)}
                        >
                          {accessCellLabel(cell)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* Each cell's accessible name already carries this sentence, so the
          line is for sighted pointer and keyboard users only. */}
      <footer className="cave-projects__matrix-foot" aria-hidden>
        <span className="cave-projects__matrix-hint">
          {hint ?? "Hover or focus a cell to see where a familiar’s access comes from."}
        </span>
        <span className="cave-projects__matrix-legend">
          <span className="cave-projects__matrix-swatch" />
          inherited from a group
        </span>
      </footer>
    </div>
  );
}
