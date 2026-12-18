"use client";

import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { Textarea as CovenTextarea } from "@opencoven/ui/components/ui/textarea";
import { Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Familiar, SessionRow } from "@/lib/types";
import { useProjects } from "@/lib/use-projects";
import { useProjectFamiliars } from "@/lib/use-project-familiars";
import { isProjectPickerReady } from "@/lib/project-scope";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { StandardSelect } from "@/components/ui/select";
import {
  STATUSES,
  PRIORITIES,
  type CardPriority,
  type CardStatus,
} from "@/lib/cave-board-types";
import { useIsCoarsePointer } from "@/lib/use-viewport";

export type NewCardDraft = {
  title: string;
  notes: string;
  status: CardStatus;
  priority: CardPriority;
  familiarId: string | null;
  sessionId: string | null;
  projectId: string | null;
  cwd: string | null;
  links: string[];
  labels: string[];
  startDate: string | null;
  endDate: string | null;
  template: null;
};

type Props = {
  open: boolean;
  onClose: () => void;
  familiars: Familiar[];
  sessions: SessionRow[];
  defaultStatus?: CardStatus;
  defaultFamiliarId?: string | null;
  defaultTitle?: string;
  defaultLinks?: string[];
  defaultNotes?: string;
  defaultLabels?: string[];
  onCreate: (draft: NewCardDraft) => Promise<void> | void;
};

export function NewCardModal({
  open,
  onClose,
  familiars,
  sessions,
  defaultStatus = "inbox",
  defaultFamiliarId = null,
  defaultTitle,
  defaultLinks,
  defaultNotes,
  defaultLabels,
  onCreate,
}: Props) {
  const formId = useId();
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<CardStatus>(defaultStatus);
  const [priority, setPriority] = useState<CardPriority>("medium");
  const [familiarId, setFamiliarId] = useState<string | null>(defaultFamiliarId);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [links, setLinks] = useState("");
  const [labels, setLabels] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasOpenRef = useRef(false);
  const opening = open && !wasOpenRef.current;
  const coarse = useIsCoarsePointer();

  // When the modal opens with a familiar already selected (such as from a
  // familiar swimlane), only offer projects that familiar can launch work in.
  // Project-first selection remains supported when no familiar is set.
  const {
    projects,
    loading: projectsLoading,
    loadedSuccessfully: projectsLoaded,
  } = useProjects({ familiarId, enabled: open });
  const {
    familiars: eligibleFamiliars,
    loading: eligibleFamiliarsLoading,
    loadedSuccessfully: eligibleFamiliarsLoaded,
  } = useProjectFamiliars({ projectId, enabled: open });

  // This is deliberately a layout effect: on close/reopen the component stays
  // mounted, so its prior familiar state exists for one render. Apply the new
  // defaults before the browser can paint that stale familiar's projects.
  useLayoutEffect(() => {
    wasOpenRef.current = open;
    // Defaults can refresh with the roster while the operator is typing.
    if (!opening) return;
    setTitle(defaultTitle ?? "");
    setNotes(defaultNotes ?? "");
    setStatus(defaultStatus);
    setPriority("medium");
    setFamiliarId(defaultFamiliarId);
    setSessionId(null);
    setProjectId(null);
    setLinks(defaultLinks ? defaultLinks.join("\n") : "");
    setLabels(defaultLabels ? defaultLabels.join(", ") : "");
    setStartDate("");
    setEndDate("");
    setError(null);
  }, [open, opening, defaultStatus, defaultFamiliarId, defaultTitle, defaultLinks, defaultNotes, defaultLabels]);

  useEffect(() => {
    if (!projectId || !familiarId || !eligibleFamiliarsLoaded) return;
    if (!eligibleFamiliars.some((familiar) => familiar.id === familiarId)) {
      setFamiliarId(null);
      setSessionId(null);
    }
  }, [eligibleFamiliars, eligibleFamiliarsLoaded, familiarId, projectId]);

  const eligibleSessions = familiarId
    ? sessions.filter((s) => s.familiarId === familiarId)
    : sessions;

  // The selected project drives the card's working directory — there is no
  // free-form cwd field, so drafts never carry machine-specific paths.
  const selectedProject = projects.find((p) => p.id === projectId) ?? null;
  // A familiar-scoped project result must belong to the familiar currently
  // selected in this modal. While a familiar changes, fail closed rather than
  // briefly offering the prior familiar's retained project list.
  const projectPickerReady = isProjectPickerReady({
    opening,
    loadedSuccessfully: projectsLoaded,
    loading: projectsLoading,
  });
  const projectOptions = !projectPickerReady
    ? [{
        value: "",
        label: opening || projectsLoading
          ? familiarId ? "Loading accessible projects…" : "Loading projects…"
          : familiarId ? "Could not load accessible projects" : "Could not load projects",
        disabled: true,
      }]
    : [
        { value: "", label: "No project" },
        ...projects.map((project) => ({ value: project.id, label: project.name })),
      ];
  // A familiar change can leave a previously selected projectId in local form
  // state while the newly scoped list settles. Never create a card with that
  // unverified id and a null/stale cwd.
  const projectSelectionValid = !projectId || (projectPickerReady && selectedProject !== null);
  const familiarPickerReady = !projectId || (eligibleFamiliarsLoaded && !eligibleFamiliarsLoading);
  const familiarOptions = !projectId
    ? [
        { value: "", label: "Unassigned" },
        ...familiars.map((familiar) => ({
          value: familiar.id,
          label: `${familiar.display_name} · ${familiar.harness ?? "?"}`,
        })),
      ]
    : eligibleFamiliarsLoading
      ? [{ value: "", label: "Loading authorized familiars…", disabled: true }]
      : !eligibleFamiliarsLoaded
        ? [{ value: "", label: "Could not load authorized familiars", disabled: true }]
        : [
            { value: "", label: "Unassigned" },
            ...eligibleFamiliars.map((familiar) => ({
              value: familiar.id,
              label: `${familiar.display_name} · ${familiar.harness ?? "?"}`,
            })),
          ];

  const create = async () => {
    if (!title.trim() || busy || !projectSelectionValid) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        title: title.trim(),
        notes: notes.trim(),
        status,
        priority,
        familiarId,
        sessionId,
        projectId,
        cwd: selectedProject?.root ?? null,
        links: parseDelimited(links),
        labels: parseDelimited(labels),
        startDate: startDate || null,
        endDate: endDate || null,
        template: null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "create failed");
    } finally {
      setBusy(false);
    }
  };

  const metadataCount = [sessionId, startDate, endDate, links.trim(), labels.trim()].filter(Boolean).length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New task"
      footerActions={
        <>
          <Button
            variant="secondary"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={!title.trim() || busy || !projectSelectionValid}
          >
            {busy ? "Creating…" : "Create task"}
          </Button>
        </>
      }
    >
      <form id={formId} className="grid gap-5" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <div className="grid gap-3">
          <Field label="Title">
            <CovenInput
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs to be done?"
              required
              autoFocus={!coarse}
            />
          </Field>

          <Field label="Notes">
            <CovenTextarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add context or acceptance criteria"
              className="resize-y"
              rows={3}
            />
          </Field>
        </div>

        <fieldset className="min-w-0 border-0 border-t border-border pt-3">
          <legend className="pr-2 text-sm font-medium text-foreground">Task properties</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-3">
            <Field label="Status">
              <Select
                label="Status"
                value={status}
                onChange={(v) => setStatus(v as CardStatus)}
                options={STATUSES.map((s) => ({ value: s, label: cap(s) }))}
              />
            </Field>
            <Field label="Priority">
              <Select
                label="Priority"
                value={priority}
                onChange={(v) => setPriority(v as CardPriority)}
                options={PRIORITIES.map((p) => ({ value: p, label: cap(p) }))}
              />
            </Field>

            <Field label="Project">
              <Select
                label="Project"
                value={projectPickerReady ? projectId ?? "" : ""}
                onChange={(v) => {
                  // With a familiar already selected, this list is server-scoped
                  // to its session-launch access, so the familiar remains valid.
                  // The linked session can still belong to another project.
                  setProjectId(v || null);
                  setSessionId(null);
                }}
                options={projectOptions}
                disabled={!projectPickerReady}
              />
            </Field>

            <Field label="Familiar">
              <Select
                label="Familiar"
                value={familiarPickerReady ? familiarId ?? "" : ""}
                onChange={(v) => {
                  setFamiliarId(v || null);
                  setSessionId(null);
                }}
                options={familiarOptions}
                disabled={!familiarPickerReady}
              />
            </Field>
          </div>
        </fieldset>

        {/* Optional metadata lives behind a disclosure so the default modal
            stays a short title/notes/pickers form. Open it when a caller
            prefilled links or labels so they aren't hidden. */}
        <Disclosure
          defaultOpen={Boolean(defaultLinks?.length || defaultLabels?.length)}
          summary="More options"
          preview={metadataCount ? `${metadataCount} of 5 set` : "Session, dates, links, labels"}
        >
          <DisclosureSection>
            <Field label="Session (optional)">
              <Select
                label="Session"
                value={sessionId ?? ""}
                onChange={(v) => setSessionId(v || null)}
                options={[
                  { value: "", label: "No linked session" },
                  ...eligibleSessions.slice(0, 30).map((s) => ({
                    value: s.id,
                    label: `${s.title || "(untitled)"} · ${s.harness}`,
                  })),
                ]}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Start date">
                <CovenInput
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </Field>
              <Field label="End date">
                <CovenInput
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </Field>
            </div>

            <Field label="Links">
              <CovenTextarea
                value={links}
                onChange={(e) => setLinks(e.target.value)}
                placeholder="One link per line"
                rows={2}
              />
            </Field>

            <Field label="Labels">
              <CovenInput
                value={labels}
                onChange={(e) => setLabels(e.target.value)}
                placeholder="ui, docs"
              />
            </Field>
          </DisclosureSection>
        </Disclosure>

        {error ? (
          <div role="alert" className="text-sm text-destructive">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  disabled?: boolean;
}) {
  return (
    <StandardSelect
      label={`${label}: ${options.find((option) => option.value === value)?.label ?? value}`}
      value={value}
      onChange={onChange}
      options={options}
      disabled={disabled}
      className="min-h-9 w-full rounded-[var(--radius-control)] border border-input bg-background px-3 text-sm text-foreground hover:bg-muted pointer-coarse:min-h-11"
    />
  );
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function parseDelimited(value: string): string[] {
  return [...new Set(value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];
}
