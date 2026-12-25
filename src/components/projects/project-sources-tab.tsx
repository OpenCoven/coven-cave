"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Field } from "@/components/ui/field";
import { useAnnouncer } from "@/components/ui/live-region";
import { RelativeTime } from "@/components/ui/relative-time";
import { StandardSelect } from "@/components/ui/select";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TextArea } from "@/components/ui/text-area";
import { TextInput } from "@/components/ui/text-input";
import { Icon } from "@/lib/icon";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { AccessCell } from "@/lib/projects/project-access-matrix";
import {
  PROJECT_SOURCE_LIMITS,
  canUseProjectSources,
  validateProjectSourceDraft,
  type ProjectSource,
  type ProjectSourceKind,
} from "@/lib/project-sources";

import { MoreButton } from "./project-bits";
import "@/styles/project-sources.css";

type Draft = { kind: ProjectSourceKind; title: string; url: string; body: string };

const EMPTY_DRAFT: Draft = { kind: "note", title: "", url: "", body: "" };

const KIND_OPTIONS: { value: ProjectSourceKind; label: string; detail: string }[] = [
  { value: "note", label: "Note", detail: "Text you write here" },
  { value: "link", label: "Link", detail: "A page familiars should know about" },
];

type LoadState =
  | { status: "loading" }
  | { status: "error"; message?: string }
  | { status: "ready"; sources: ProjectSource[] };

function sourcesUrl(projectId: string, query = ""): string {
  return `/api/projects/${encodeURIComponent(projectId)}/sources${query}`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === "string" && body.error ? body.error : fallback;
  } catch {
    return fallback;
  }
}

/** "Nova", "Nova and Sage", "Nova, Sage and 2 others". */
export function writerSummary(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  const rest = names.length - 2;
  return `${names[0]}, ${names[1]} and ${rest} other${rest === 1 ? "" : "s"}`;
}

function SourceForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  onSubmit: (draft: Draft) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const checked = validateProjectSourceDraft({ ...draft, enabled: true });
  const fieldError = (field: "title" | "url" | "body") =>
    touched && !checked.ok && checked.field === field ? checked.error : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!checked.ok) return;
    setBusy(true);
    setError(null);
    const failure = await onSubmit(draft);
    setBusy(false);
    if (failure) setError(failure);
  };

  return (
    <form
      className="cave-projects__panel project-sources__form"
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
      noValidate
    >
      <div className="project-sources__form-row">
        <Field label="Type" className="project-sources__kind">
          <StandardSelect
            label="Type"
            value={draft.kind}
            onChange={(kind) => setDraft((current) => ({ ...current, kind }))}
            options={KIND_OPTIONS}
          />
        </Field>
        <Field label="Title" error={fieldError("title")} className="project-sources__title-field">
          <TextInput
            ref={titleRef}
            value={draft.title}
            required
            maxLength={PROJECT_SOURCE_LIMITS.title}
            autoComplete="off"
            placeholder={draft.kind === "link" ? "e.g., API style guide" : "e.g., Release checklist"}
            onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
          />
        </Field>
      </div>
      {draft.kind === "link" ? (
        <Field label="Link" error={fieldError("url")}>
          <TextInput
            type="url"
            value={draft.url}
            required
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g., https://example.com/guide"
            onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))}
          />
        </Field>
      ) : null}
      <Field
        label={draft.kind === "link" ? "What familiars should know" : "Text"}
        optional={draft.kind === "link"}
        description={`Markdown works. Up to ${PROJECT_SOURCE_LIMITS.body.toLocaleString("en-US")} characters.`}
        error={fieldError("body")}
      >
        <TextArea
          value={draft.body}
          rows={6}
          required={draft.kind === "note"}
          maxLength={PROJECT_SOURCE_LIMITS.body}
          placeholder={draft.kind === "link" ? "Add a note…" : "Write what familiars should know…"}
          onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))}
        />
      </Field>
      <div className="cave-projects__form-actions">
        <Button type="submit" variant="primary" size="sm" loading={busy}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {error ? <p className="cave-projects__form-error" role="alert">{error}</p> : null}
    </form>
  );
}

function SourceRow({
  source,
  author,
  now,
  editing,
  onEdit,
  onCancelEdit,
  onSave,
  onToggle,
  onRemove,
}: {
  source: ProjectSource;
  author: string;
  now: number;
  editing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: (draft: Draft) => Promise<string | null>;
  /** Both answer with what went wrong, or null. */
  onToggle: () => Promise<string | null>;
  onRemove: () => Promise<string | null>;
}) {
  const [removeArmed, setRemoveArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRemoveRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const wasArmed = useRef(false);
  const wasEditing = useRef(false);
  const titleId = useId();

  // The button that was pressed is gone while its question or form is open, so
  // the keyboard goes back to it once it returns.
  useEffect(() => {
    if (removeArmed) cancelRemoveRef.current?.focus();
    else if (wasArmed.current) removeRef.current?.focus();
    wasArmed.current = removeArmed;
  }, [removeArmed]);

  useEffect(() => {
    if (!editing && wasEditing.current) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (editing) {
    return (
      <li className="project-sources__item project-sources__item--editing">
        <SourceForm
          initial={{ kind: source.kind, title: source.title, url: source.url ?? "", body: source.body }}
          submitLabel="Save changes"
          onSubmit={onSave}
          onCancel={onCancelEdit}
        />
      </li>
    );
  }

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setError(await action());
    setBusy(false);
  };

  return (
    <li className="project-sources__item reveal-scope" data-off={source.enabled ? undefined : true} aria-labelledby={titleId}>
      <span className="project-sources__icon" aria-hidden>
        <Icon name={source.kind === "link" ? "ph:link-simple" : "ph:note"} width={16} />
      </span>
      <div className="project-sources__content">
        <div className="project-sources__heading">
          <strong id={titleId} className="project-sources__title">{source.title}</strong>
          {source.enabled ? null : <span className="project-sources__badge">Off</span>}
        </div>
        {source.url ? (
          <a className="project-sources__url focus-ring" href={source.url} target="_blank" rel="noreferrer">
            {source.url}
          </a>
        ) : null}
        {source.body ? <p className="project-sources__body">{source.body}</p> : null}
        <span className="cave-projects__muted project-sources__meta">
          Added by {author}, updated <RelativeTime iso={source.updatedAt} now={now} fallback="recently" />
        </span>
        {error ? <p className="cave-projects__form-error" role="alert">{error}</p> : null}
      </div>
      {removeArmed ? (
        <div className="project-sources__actions" role="group" aria-label={`Remove “${source.title}”?`}>
          <Button ref={cancelRemoveRef} variant="ghost" size="xs" disabled={busy} onClick={() => setRemoveArmed(false)}>
            Cancel
          </Button>
          <Button variant="danger" size="xs" leadingIcon="ph:trash" loading={busy} onClick={() => void run(onRemove)}>
            Remove
          </Button>
        </div>
      ) : (
        <div className="project-sources__actions reveal-on-hover">
          <Button
            ref={editRef}
            variant="ghost"
            size="xs"
            leadingIcon="ph:pencil-simple"
            aria-label={`Edit “${source.title}”`}
            onClick={() => {
              setError(null);
              onEdit();
            }}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="xs"
            leadingIcon={source.enabled ? "ph:eye-slash" : "ph:eye"}
            aria-label={source.enabled ? `Turn off “${source.title}”` : `Turn on “${source.title}”`}
            loading={busy}
            onClick={() => void run(onToggle)}
          >
            {source.enabled ? "Turn off" : "Turn on"}
          </Button>
          <Button
            ref={removeRef}
            variant="danger-ghost"
            size="xs"
            leadingIcon="ph:trash"
            aria-label={`Remove “${source.title}”`}
            onClick={() => {
              setError(null);
              setRemoveArmed(true);
            }}
          >
            Remove
          </Button>
        </div>
      )}
    </li>
  );
}

export function ProjectSourcesTab({
  projectId,
  projectName,
  familiars,
  cells,
  accessUnavailable,
  writeBlocked,
  now,
  onOpenAccess,
}: {
  projectId: string;
  projectName: string;
  familiars: readonly ResolvedFamiliar[];
  /** One cell per familiar for this project: who holds Full access. */
  cells: readonly AccessCell[];
  accessUnavailable: boolean;
  writeBlocked: boolean;
  now: number;
  onOpenAccess: () => void;
}) {
  const { announce } = useAnnouncer();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // Counted rather than focused at once: the button may not be on screen until
  // the form closes or the empty state shows.
  const [focusAdd, setFocusAdd] = useState(0);
  useEffect(() => {
    if (focusAdd > 0) addButtonRef.current?.focus();
  }, [focusAdd]);

  const familiarById = useMemo(() => new Map(familiars.map((familiar) => [familiar.id, familiar])), [familiars]);
  const writers = useMemo(
    () =>
      cells
        .filter((cell) => canUseProjectSources(cell.state === "none" ? null : cell.state))
        .map((cell) => familiarById.get(cell.familiarId))
        .filter((familiar): familiar is ResolvedFamiliar => Boolean(familiar)),
    [cells, familiarById],
  );

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const res = await fetch(sourcesUrl(projectId), { cache: "no-store" });
      const body = (await res.json()) as { sources?: ProjectSource[]; code?: string; error?: string };
      if (body.code === "project_sources_unreadable") {
        setState({ status: "error", message: body.error });
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setState({ status: "ready", sources: Array.isArray(body.sources) ? body.sources : [] });
    } catch {
      setState({ status: "error" });
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const replaceSource = (source: ProjectSource) =>
    setState((current) =>
      current.status === "ready"
        ? { status: "ready", sources: current.sources.map((entry) => (entry.id === source.id ? source : entry)) }
        : current,
    );

  const create = async (draft: Draft): Promise<string | null> => {
    try {
      const res = await fetch(sourcesUrl(projectId), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...draft, enabled: true }),
      });
      if (!res.ok) return await readError(res, "Couldn’t add the source. Is the desktop reachable?");
      const body = (await res.json()) as { source: ProjectSource };
      setState((current) =>
        current.status === "ready" ? { status: "ready", sources: [body.source, ...current.sources] } : current,
      );
      setAdding(false);
      setFocusAdd((count) => count + 1);
      announce(`“${body.source.title}” added to ${projectName}’s sources.`);
      return null;
    } catch {
      return "Couldn’t add the source. Is the desktop reachable?";
    }
  };

  const patch = async (source: ProjectSource, fields: Record<string, unknown>): Promise<string | null> => {
    try {
      const res = await fetch(sourcesUrl(projectId), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceId: source.id, ...fields }),
      });
      if (!res.ok) return await readError(res, "Couldn’t save the source. Is the desktop reachable?");
      const body = (await res.json()) as { source: ProjectSource };
      replaceSource(body.source);
      return null;
    } catch {
      return "Couldn’t save the source. Is the desktop reachable?";
    }
  };

  const save = async (source: ProjectSource, draft: Draft) => {
    const failure = await patch(source, draft);
    if (!failure) {
      setEditingId(null);
      announce(`“${draft.title.trim()}” saved.`);
    }
    return failure;
  };

  const toggle = async (source: ProjectSource) => {
    const failure = await patch(source, { enabled: !source.enabled });
    if (!failure) announce(source.enabled ? `“${source.title}” turned off.` : `“${source.title}” turned on.`);
    return failure;
  };

  const remove = async (source: ProjectSource): Promise<string | null> => {
    try {
      const res = await fetch(sourcesUrl(projectId, `?sourceId=${encodeURIComponent(source.id)}`), { method: "DELETE" });
      if (!res.ok) return await readError(res, "Couldn’t remove the source. Is the desktop reachable?");
      setState((current) =>
        current.status === "ready"
          ? { status: "ready", sources: current.sources.filter((entry) => entry.id !== source.id) }
          : current,
      );
      announce(`“${source.title}” removed.`);
      setFocusAdd((count) => count + 1);
      return null;
    } catch {
      return "Couldn’t remove the source. Is the desktop reachable?";
    }
  };

  const authorName = (source: ProjectSource) =>
    source.addedBy.kind === "familiar"
      ? familiarById.get(source.addedBy.familiarId)?.display_name ?? source.addedBy.familiarId
      : "you";

  const atLimit = state.status === "ready" && state.sources.length >= PROJECT_SOURCE_LIMITS.perProject;

  return (
    <div className="project-sources">
      <section className="cave-projects__panel project-sources__intro" aria-labelledby={`${projectId}-sources-reach`}>
        <div className="project-sources__intro-text">
          <span className="project-sources__intro-icon" aria-hidden>
            <Icon name="ph:books" width={18} />
          </span>
          <div className="cave-projects__banner-text">
            <strong id={`${projectId}-sources-reach`}>Shared with familiars that have Full access</strong>
            <span>
              {accessUnavailable
                ? "Project access couldn’t be loaded, so who can see these sources is unknown."
                : writers.length === 0
                  ? `No familiar has Full access to ${projectName}, so these sources reach no one yet.`
                  : `${writerSummary(writers.map((familiar) => familiar.display_name))} can read and add to these sources in chats about ${projectName}. Familiars with Read access can’t see them.`}
            </span>
          </div>
        </div>
        {writers.length > 0 ? (
          <ul className="project-sources__writers" aria-label="Familiars that can use these sources">
            {writers.map((familiar) => (
              <li key={familiar.id} title={familiar.display_name}>
                <FamiliarAvatar familiar={familiar} size="sm" />
              </li>
            ))}
          </ul>
        ) : null}
        <MoreButton onClick={onOpenAccess}>Manage access</MoreButton>
      </section>

      {writeBlocked ? (
        <p className="cave-projects__lock-note">
          <Icon name="ph:lock-simple" width={14} aria-hidden />
          This folder holds Cave’s private state, so no familiar can have Full access and these sources stay private to you.
        </p>
      ) : null}

      {state.status === "loading" ? (
        <div aria-busy="true" aria-label="Loading sources…">
          <SkeletonRows count={3} />
        </div>
      ) : state.status === "error" ? (
        <ErrorState
          headline="Couldn’t load sources"
          subtitle={state.message ?? "The desktop didn’t answer. Your sources are untouched."}
          actions={<Button variant="secondary" size="sm" leadingIcon="ph:arrows-clockwise" onClick={() => void load()}>Retry</Button>}
        />
      ) : (
        <>
          {adding ? (
            <SourceForm
              initial={EMPTY_DRAFT}
              submitLabel="Add source"
              onSubmit={create}
              onCancel={() => {
                setAdding(false);
                setFocusAdd((count) => count + 1);
              }}
            />
          ) : state.sources.length > 0 ? (
            <div className="project-sources__toolbar">
              <span className="cave-projects__secondary">
                {state.sources.length} source{state.sources.length === 1 ? "" : "s"}
              </span>
              <Button
                ref={addButtonRef}
                variant="primary"
                size="sm"
                leadingIcon="ph:plus-bold"
                disabled={atLimit}
                title={atLimit ? `A project can hold up to ${PROJECT_SOURCE_LIMITS.perProject} sources.` : undefined}
                onClick={() => setAdding(true)}
              >
                Add source
              </Button>
            </div>
          ) : null}

          {state.sources.length === 0 && !adding ? (
            <EmptyState
              icon="ph:books"
              headline="No sources yet"
              subtitle="Add notes or links that familiars with Full access should know when they work in this project."
              actions={
                <Button ref={addButtonRef} variant="primary" size="sm" leadingIcon="ph:plus-bold" onClick={() => setAdding(true)}>
                  Add source
                </Button>
              }
            />
          ) : state.sources.length > 0 ? (
            <ul className="cave-projects__panel cave-projects__panel--flush project-sources__list" aria-label={`${projectName} sources`}>
              {state.sources.map((source) => (
                <SourceRow
                  key={source.id}
                  source={source}
                  author={authorName(source)}
                  now={now}
                  editing={editingId === source.id}
                  onEdit={() => setEditingId(source.id)}
                  onCancelEdit={() => setEditingId(null)}
                  onSave={(draft) => save(source, draft)}
                  onToggle={() => toggle(source)}
                  onRemove={() => remove(source)}
                />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
