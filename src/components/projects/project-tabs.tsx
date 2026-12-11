"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Field } from "@/components/ui/field";
import { StandardSelect } from "@/components/ui/select";
import { TextInput } from "@/components/ui/text-input";
import { Icon } from "@/lib/icon";
import type { Card } from "@/lib/cave-board-types";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { ConsoleAccessGroup } from "@/lib/permissions-console";
import type { AccessState } from "@/lib/projects/access-page";
import { grantChips } from "@/lib/projects/access-views";
import {
  accessCellAriaLabel,
  accessSourcePhrase,
  type AccessCell,
} from "@/lib/projects/project-access-matrix";
import { TASK_BUCKET_PRESENTATION, taskBucket, type TaskBucket } from "@/lib/projects/project-stats";
import {
  validateProjectName,
  validateRepoDraft,
  validateTaskTitle,
} from "@/lib/projects/project-form-validation";
import type { ConfirmProjectRootResult } from "@/lib/use-projects";

import { MoreButton, SectionHeader, TaskStatusChip, TitleButton } from "./project-bits";

export type TaskTransition = "approve" | "retry";

type FamiliarLookup = ReadonlyMap<string, ResolvedFamiliar>;

/** Approve a task in review, or retry a failed one. Nothing for any other state. */
export function TaskAction({
  card,
  onTransition,
}: {
  card: Card;
  onTransition: (card: Card, transition: TaskTransition) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const transition: TaskTransition | null =
    card.lifecycle === "review" ? "approve" : card.lifecycle === "failed" ? "retry" : null;
  if (!transition) return null;
  const run = async () => {
    setBusy(true);
    await onTransition(card, transition);
    setBusy(false);
  };
  return (
    <Button
      variant="secondary"
      size="xs"
      loading={busy}
      aria-label={transition === "approve" ? `Approve “${card.title}” and mark it completed` : `Retry “${card.title}”`}
      title={transition === "approve" ? "Mark this task completed" : "Queue this task again"}
      onClick={() => void run()}
    >
      {transition === "approve" ? "Approve" : "Retry"}
    </Button>
  );
}

const UNASSIGNED = "__unassigned";

export function ProjectTasksTab({
  tasks,
  stateFilter,
  onClearFilter,
  openTasks,
  completed,
  unavailable,
  assignable,
  familiarById,
  flashTaskId,
  focusNonce,
  onCreate,
  onTransition,
  onOpenTask,
  onOpenTasksPage,
  onRetry,
}: {
  tasks: readonly Card[];
  /** A state picked on the Overview's status strip; null lists every open task. */
  stateFilter: TaskBucket | null;
  onClearFilter: () => void;
  openTasks: readonly Card[];
  completed: number;
  unavailable: boolean;
  /** Familiars that can reach this project, so a task is never handed to one that can't. */
  assignable: readonly ResolvedFamiliar[];
  familiarById: FamiliarLookup;
  flashTaskId: string | null;
  /** Bumped by the header's New task button to pull focus into the composer. */
  focusNonce: number;
  onCreate: (title: string, familiarId: string | null) => Promise<string | null>;
  onTransition: (card: Card, transition: TaskTransition) => Promise<boolean>;
  onOpenTask: (cardId: string) => void;
  onOpenTasksPage: () => void;
  onRetry: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState<string>(UNASSIGNED);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (focusNonce > 0) inputRef.current?.focus();
  }, [focusNonce]);

  // A familiar that lost access can no longer be picked.
  const assigneeValid = assignee === UNASSIGNED || assignable.some((familiar) => familiar.id === assignee);
  const effectiveAssignee = assigneeValid ? assignee : UNASSIGNED;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const invalid = validateTaskTitle(title);
    if (invalid) {
      setError(invalid);
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const failure = await onCreate(title.trim(), effectiveAssignee === UNASSIGNED ? null : effectiveAssignee);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    setTitle("");
    inputRef.current?.focus();
  };

  const filterLabel = stateFilter ? TASK_BUCKET_PRESENTATION[stateFilter].label : null;
  const listed = stateFilter
    ? tasks
        .filter((card) => taskBucket(card.lifecycle) === stateFilter)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    : openTasks;

  if (unavailable) {
    return (
      <ErrorState
        headline="Couldn’t load tasks"
        subtitle="The desktop didn’t answer. Your tasks are untouched."
        actions={<Button variant="secondary" size="sm" leadingIcon="ph:arrows-clockwise" onClick={onRetry}>Retry</Button>}
      />
    );
  }

  return (
    <div className="cave-projects__narrow">
      <form className="cave-projects__composer" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="New task" error={error} className="cave-projects__composer-field">
          <TextInput
            ref={inputRef}
            value={title}
            placeholder="Describe a task for a familiar…"
            autoComplete="off"
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError(null);
            }}
          />
        </Field>
        <StandardSelect
          label="Assign to"
          className="cave-projects__composer-assignee"
          value={effectiveAssignee}
          onChange={setAssignee}
          options={[
            { value: UNASSIGNED, label: "Unassigned" },
            ...assignable.map((familiar) => ({ value: familiar.id, label: familiar.display_name })),
          ]}
        />
        <Button type="submit" variant="primary" size="sm" loading={busy}>
          Add task
        </Button>
      </form>

      {filterLabel ? (
        <p className="cave-projects__filter-note" role="status">
          Showing {filterLabel.toLowerCase()} tasks.{" "}
          <button type="button" className="cave-projects__inline-action focus-ring" onClick={onClearFilter}>
            Show all open tasks
          </button>
        </p>
      ) : null}

      {listed.length === 0 ? (
        <EmptyState
          compact
          icon="ph:kanban"
          headline={filterLabel ? `No ${filterLabel.toLowerCase()} tasks` : "No open tasks"}
          subtitle="Add one above, and a familiar with access here can pick it up."
        />
      ) : (
        <ul className="cave-projects__task-list" aria-label={filterLabel ? `${filterLabel} tasks` : "Open tasks"}>
          {listed.map((card) => (
            <li key={card.id} className="cave-projects__task-row" data-flash={flashTaskId === card.id || undefined}>
              <TaskStatusChip lifecycle={card.lifecycle} />
              <span className="cave-projects__task-main">
                <TitleButton onClick={() => onOpenTask(card.id)}>{card.title}</TitleButton>
                <span className="cave-projects__task-id">{card.id.slice(0, 8)}</span>
              </span>
              <span className="cave-projects__secondary cave-projects__task-familiar">
                {(card.familiarId && familiarById.get(card.familiarId)?.display_name) || "Unassigned"}
              </span>
              <TaskAction card={card} onTransition={onTransition} />
            </li>
          ))}
        </ul>
      )}

      <footer className="cave-projects__task-foot">
        <span className="cave-projects__muted">
          {completed} completed task{completed === 1 ? "" : "s"}
        </span>
        <MoreButton onClick={onOpenTasksPage}>Open Tasks</MoreButton>
      </footer>
    </div>
  );
}

const SET_ALL: ReadonlyArray<{ target: AccessState; label: string }> = [
  { target: "write", label: "Full" },
  { target: "read", label: "Read" },
  { target: "none", label: "None" },
];

function pillLabel(cell: AccessCell): string {
  return cell.state === "write" ? "Full" : cell.state === "read" ? "Read" : "No access";
}

export function ProjectAccessTab({
  projectId,
  projectName,
  familiars,
  cells,
  groups,
  pendingKeys,
  busy,
  unavailable,
  writeBlocked,
  onCycle,
  onSetAll,
  onOpenFamiliarAccess,
  onRetry,
}: {
  projectId: string;
  projectName: string;
  familiars: readonly ResolvedFamiliar[];
  cells: readonly AccessCell[];
  groups: readonly ConsoleAccessGroup[];
  pendingKeys: ReadonlySet<string>;
  busy: boolean;
  unavailable: boolean;
  writeBlocked: boolean;
  onCycle: (cell: AccessCell) => void;
  onSetAll: (target: AccessState) => void;
  onOpenFamiliarAccess: () => void;
  onRetry: () => void;
}) {
  if (unavailable) {
    return (
      <ErrorState
        headline="Couldn’t load access"
        subtitle="The desktop didn’t answer. Your grants are untouched."
        actions={<Button variant="secondary" size="sm" leadingIcon="ph:arrows-clockwise" onClick={onRetry}>Retry</Button>}
      />
    );
  }
  const cellByFamiliar = new Map(cells.map((cell) => [cell.familiarId, cell]));
  const granting = groups.flatMap((group) => {
    const grant = group.projectGrants.find((entry) => entry.projectId === projectId);
    return grant ? [{ name: group.name, level: grant.access === "write" ? "Full" : "Read" }] : [];
  });
  const reach = cells.filter((cell) => cell.state !== "none").length;

  return (
    <div className="cave-projects__access">
      <div className="cave-projects__access-intro">
        <p className="cave-projects__secondary">
          {reach === 0
            ? "No familiar can see this project yet."
            : `${reach} of ${familiars.length} familiar${familiars.length === 1 ? "" : "s"} can work in ${projectName}.`}
        </p>
        <div className="cave-projects__set-all" role="group" aria-label="Set every familiar’s own grant">
          <span className="cave-projects__muted">Set all:</span>
          {SET_ALL.map((option) => (
            <Button key={option.target} variant="ghost" size="xs" disabled={busy} onClick={() => onSetAll(option.target)}>
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      {writeBlocked ? (
        <p className="cave-projects__lock-note">
          <Icon name="ph:lock-simple" width={14} aria-hidden />
          This folder holds Cave’s private state. Familiars can read it, never write.
        </p>
      ) : null}

      <div className="cave-projects__panel cave-projects__panel--flush">
        <ul className="cave-projects__access-list">
          {familiars.map((familiar) => {
            const cell = cellByFamiliar.get(familiar.id);
            if (!cell) return null;
            const names = { familiar: familiar.display_name, project: projectName };
            return (
              <li key={familiar.id} className="cave-projects__access-row">
                <FamiliarAvatar familiar={familiar} size="lg" />
                <span className="cave-projects__access-who">
                  <span className="cave-projects__here-name">{familiar.display_name}</span>
                  <span className="cave-projects__here-doing">{familiar.role}</span>
                </span>
                <ul className="cave-projects__chips" aria-label={`What ${familiar.display_name} can do here`}>
                  {grantChips(cell.state).map((chip) => (
                    <li key={chip.label} className="cave-projects__chip" data-on={chip.on || undefined}>
                      {chip.on ? null : <span className="sr-only">cannot </span>}
                      {chip.label}
                    </li>
                  ))}
                </ul>
                <span className="cave-projects__muted cave-projects__access-source">
                  {cell.groups.length > 0 ? accessSourcePhrase(cell) : ""}
                </span>
                <button
                  type="button"
                  className="cave-projects__cell cave-projects__cell--pill"
                  data-state={cell.state}
                  data-inherited={cell.inherited || undefined}
                  aria-label={accessCellAriaLabel(cell, names)}
                  aria-busy={pendingKeys.has(`${familiar.id}:${projectId}`) || undefined}
                  onClick={() => onCycle(cell)}
                >
                  {pillLabel(cell)}
                </button>
              </li>
            );
          })}
        </ul>
        <footer className="cave-projects__access-foot">
          <Icon name="ph:users-three" width={14} aria-hidden />
          <span>
            {granting.length > 0
              ? `${granting.map((entry) => `${entry.name} grants ${entry.level}`).join(" · ")}. `
              : ""}
            A familiar’s access is the most permissive of its own grant and its groups’.
          </span>
          <MoreButton onClick={onOpenFamiliarAccess}>Per-familiar access</MoreButton>
        </footer>
      </div>
    </div>
  );
}

export function ProjectSettingsTab({
  project,
  onRename,
  onSaveRepoUrl,
  onConfirmRoot,
  onRemove,
}: {
  project: CaveProject;
  onRename: (name: string) => Promise<boolean>;
  onSaveRepoUrl: (repoUrl: string | null) => Promise<boolean>;
  onConfirmRoot: () => Promise<ConfirmProjectRootResult>;
  onRemove: () => Promise<boolean>;
}) {
  const savedRepo = project.repoUrl ?? "";
  const [name, setName] = useState(project.name);
  const [repo, setRepo] = useState(savedRepo);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [removeArmed, setRemoveArmed] = useState(false);
  const [removing, setRemoving] = useState(false);
  const cancelRemoveRef = useRef<HTMLButtonElement>(null);

  const nameError = validateProjectName(name);
  const repoError = validateRepoDraft(repo);
  const dirty = name.trim() !== project.name || repo.trim() !== savedRepo;

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2200);
    return () => window.clearTimeout(timer);
  }, [saved]);

  useEffect(() => {
    if (removeArmed) cancelRemoveRef.current?.focus();
  }, [removeArmed]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (nameError || repoError || !dirty) return;
    setSaving(true);
    setError(null);
    let failure: string | null = null;
    if (name.trim() !== project.name && !(await onRename(name.trim()))) {
      failure = "Couldn’t rename the project. Is the desktop reachable?";
    }
    if (!failure && repo.trim() !== savedRepo && !(await onSaveRepoUrl(repo.trim() || null))) {
      failure = "Couldn’t save the repository link. Is the desktop reachable?";
    }
    setSaving(false);
    if (failure) {
      setError(failure);
      return;
    }
    setTouched(false);
    setSaved(true);
  };

  const confirm = async () => {
    setConfirming(true);
    setConfirmError(null);
    const result = await onConfirmRoot();
    setConfirming(false);
    if (!result.ok) {
      setConfirmError(
        result.error === "root does not exist"
          ? "Couldn’t confirm the folder: it no longer exists."
          : `Couldn’t confirm the folder: ${result.error}`,
      );
    }
  };

  const remove = async () => {
    setRemoving(true);
    setError(null);
    const ok = await onRemove();
    // On success the page leaves this project, and this tab unmounts.
    if (!ok) {
      setRemoving(false);
      setError("Couldn’t remove the project. Is the desktop reachable?");
    }
  };

  const confirmed = Boolean(project.rootRealpath);

  return (
    <div className="cave-projects__settings">
      <section className="cave-projects__panel cave-projects__folder" aria-label="Project folder">
        <span className="cave-projects__folder-icon" data-confirmed={confirmed || undefined}>
          <Icon name={confirmed ? "ph:seal-check" : "ph:warning-circle"} width={18} aria-hidden />
        </span>
        <div className="cave-projects__banner-text">
          <strong>{confirmed ? "Folder confirmed" : "Folder not confirmed"}</strong>
          <span>
            {confirmed ? "Chats start only inside " : "Chats can’t start until you confirm "}
            <code className="cave-projects__root">{project.root}</code>
            {confirmed ? ". If you moved this folder on purpose, confirm it again with Touch ID." : " with Touch ID."}
          </span>
          {confirmError ? <span role="alert">{confirmError}</span> : null}
        </div>
        <Button
          variant={confirmed ? "ghost" : "secondary"}
          size="sm"
          loading={confirming}
          onClick={() => void confirm()}
        >
          {confirmed ? "Confirm again" : "Confirm folder"}
        </Button>
      </section>

      <form className="cave-projects__form" onSubmit={(event) => void save(event)} noValidate>
        <Field label="Name" error={touched ? nameError : null}>
          <TextInput value={name} autoComplete="off" onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field
          label="GitHub repository"
          optional
          description="Ties this project to a repository. Leave empty to unlink."
          error={touched ? repoError : null}
        >
          <TextInput
            value={repo}
            autoComplete="off"
            spellCheck={false}
            placeholder="owner/repo or https://github.com/owner/repo"
            onChange={(event) => setRepo(event.target.value)}
          />
        </Field>
        <div className="cave-projects__form-actions">
          <Button type="submit" variant="primary" size="sm" disabled={!dirty} loading={saving}>
            Save changes
          </Button>
          <span className="cave-projects__secondary" role="status">{saved ? "Saved." : ""}</span>
        </div>
        {error ? <p className="cave-projects__form-error" role="alert">{error}</p> : null}
      </form>

      <section className="cave-projects__danger" aria-labelledby="cave-projects-remove-title">
        <div className="cave-projects__banner-text">
          <SectionHeader as="span" id="cave-projects-remove-title" label="Remove from registry" />
          <span>Unregisters the project and revokes its access grants. The folder on disk is untouched.</span>
        </div>
        {removeArmed ? (
          <div className="cave-projects__danger-actions">
            <Button ref={cancelRemoveRef} variant="ghost" size="sm" disabled={removing} onClick={() => setRemoveArmed(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" leadingIcon="ph:trash" loading={removing} onClick={() => void remove()}>
              Remove
            </Button>
          </div>
        ) : (
          <Button variant="danger" size="sm" onClick={() => setRemoveArmed(true)}>
            Remove project
          </Button>
        )}
      </section>
    </div>
  );
}
