"use client";

import { Suspense, lazy, useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";

import { ProjectRootWorkspaceNotice } from "@/components/project-root-workspace-notice";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { useFocusTrap } from "@/lib/use-focus-trap";
import type { CaveProject } from "@/lib/cave-projects-types";
import { addChatProject, type CreateProjectOptions } from "@/lib/chat-add-project";
import { projectErrorCode } from "@/lib/project-errors";
import { PROJECT_ROOT_WORKSPACE_HELP } from "@/lib/project-root-guidance";
import {
  canPersistPendingFirstProjectAccessSnapshot,
  clearPendingFirstProjectAccessSnapshot,
  writePendingFirstProjectAccessSnapshot,
  type PendingFirstProjectAccessSnapshot,
} from "@/lib/first-project-gate-retry";
import { isTauri } from "@/lib/tauri-platform";

function pathBasename(p: string): string {
  return p.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean).pop() ?? "";
}

function isAbsolutePath(p: string): boolean {
  const trimmed = p.trim();
  return trimmed.startsWith("/") || trimmed.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(trimmed);
}

// The folder browser opens only when someone chooses Browse, so the gate
// fetches it then instead of carrying it in Home's first load (#6813).
const DirectoryPickerModal = lazy(() =>
  import("@/components/directory-picker-modal").then((module) => ({ default: module.DirectoryPickerModal })),
);

type FirstProjectGateProps = {
  open: boolean;
  familiarId: string | null;
  pendingGrant: PendingFirstProjectAccessSnapshot | null;
  onPendingGrantChange: (snapshot: PendingFirstProjectAccessSnapshot | null) => void;
  loadingProjects: boolean;
  projectsError: string | null;
  /** The operator-visible registry. Existing entries are grantable without a duplicate create. */
  registeredProjects: CaveProject[];
  createProjectOrThrow: (
    name: string,
    root: string,
    options?: CreateProjectOptions,
  ) => Promise<CaveProject>;
  reloadProjects: () => void;
  /** Leaves Home/Chat for Tasks, which closes the gate. Keyboard focus stays
   *  inside the gate, so this is the keyboard route out that mouse users get
   *  from the nav (#5528). */
  onOpenTasks?: () => void;
};

const STORAGE_REQUIRED_ERROR =
  "Session storage is disabled or blocked in this browser. Enable session storage, keep this page open, then retry before creating the project.";
const STORAGE_RETRY_ERROR =
  "Project created, but this browser could not save the retry checkpoint needed before access can be granted. Keep this page open, enable session storage, then click Retry access.";

export function FirstProjectGate({
  open,
  familiarId,
  pendingGrant,
  onPendingGrantChange,
  loadingProjects,
  projectsError,
  registeredProjects: availableProjects,
  createProjectOrThrow,
  reloadProjects,
  onOpenTasks,
}: FirstProjectGateProps) {
  const { announce } = useAnnouncer();
  const [nameDraft, setNameDraft] = useState("");
  const [rootDraft, setRootDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The server code behind submitError when the failure carried one, so the
  // gate can render the actionable out-of-workspace containment error inline
  // instead of a generic failure (cave-cu0x).
  const [submitErrorCode, setSubmitErrorCode] = useState<string | null>(null);
  const clearSubmitError = useCallback(() => {
    setSubmitError(null);
    setSubmitErrorCode(null);
  }, []);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Mounted from its first opening onward, as it was when it was always
  // mounted, so a reopened browser keeps its place.
  const [pickerMounted, setPickerMounted] = useState(false);
  if (pickerOpen && !pickerMounted) setPickerMounted(true);
  const [selectedExistingProjectId, setSelectedExistingProjectId] = useState("");
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  // Set when the gate is left through "Open Tasks": the destination takes
  // focus, so the trap must not hand it back to whatever held it before the
  // gate opened (usually <body>).
  const leavingForTasksRef = useRef(false);
  // Tab cycles inside the gate (#5528); the surface behind it is already inert.
  // No Escape: the gate has nothing to dismiss to. Initial focus stays with the
  // effect below, which picks the field or the locked project's action.
  useFocusTrap(open, dialogRef, {
    focusFirst: false,
    restoreFocus: () => !leavingForTasksRef.current,
  });
  const wasVisibleRef = useRef(false);
  // An empty select value is the explicit "Add a different project…" path,
  // not an uninitialized choice. Only apply the convenient default once.
  const existingProjectSelectionInitializedRef = useRef(false);
  const titleId = useId();
  const copyId = useId();
  const rootHintId = useId();
  const registeredProject = pendingGrant?.project ?? null;
  const selectedExistingProject = availableProjects.find(
    (project) => project.id === selectedExistingProjectId,
  ) ?? null;
  const submitFamiliarId = pendingGrant?.familiarId ?? familiarId;
  const lockedProject = registeredProject ?? selectedExistingProject;
  const submitName = lockedProject?.name ?? nameDraft.trim();
  const submitRoot = lockedProject?.root ?? rootDraft.trim();
  const canSubmit = lockedProject ? true : Boolean(nameDraft.trim() && rootDraft.trim() && isAbsolutePath(rootDraft));

  useEffect(() => {
    if (registeredProject || availableProjects.length === 0 || existingProjectSelectionInitializedRef.current) return;
    existingProjectSelectionInitializedRef.current = true;
    setSelectedExistingProjectId(availableProjects[0]!.id);
  }, [availableProjects, registeredProject]);

  useEffect(() => {
    if (!open) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) return;

    const initialFocusTarget = lockedProject ? submitButtonRef.current : nameInputRef.current;
    // Mark the gate as focused only once focus really lands. Marking it before
    // the frame meant a cleanup that cancelled the frame (a lockedProject
    // change, or StrictMode's mount/unmount/mount) left focus on <body> for
    // good, because the re-run saw the gate as already handled (#5528).
    const frame = window.requestAnimationFrame(() => {
      wasVisibleRef.current = true;
      initialFocusTarget?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, lockedProject]);

  const applyPickedRoot = useCallback((dir: string) => {
    const trimmed = dir.trim();
    if (!trimmed) return;
    setRootDraft(trimmed);
    setNameDraft((current) => (current.trim() ? current : pathBasename(trimmed)));
    clearSubmitError();
  }, [clearSubmitError]);

  const createProjectWithRegistration = useCallback(async (
    name: string,
    root: string,
    options?: CreateProjectOptions,
  ) => {
    // Forward options so addChatProject's { emitMutation: false } reaches
    // useProjects — creation stays silent and the registry fans out once,
    // after the bundled grant resolves.
    const project = await createProjectOrThrow(name, root, options);
    if (familiarId) {
      const snapshot: PendingFirstProjectAccessSnapshot = {
        familiarId,
        project: { id: project.id, name: project.name, root: project.root },
      };
      onPendingGrantChange(snapshot);
      if (!writePendingFirstProjectAccessSnapshot(snapshot)) {
        throw new Error(STORAGE_RETRY_ERROR);
      }
    }
    return project;
  }, [createProjectOrThrow, familiarId, onPendingGrantChange]);

  const handleBrowse = useCallback(() => {
    if (isTauri()) {
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          const picked = await invoke<string | null>("shell_pick_directory");
          if (picked) applyPickedRoot(picked);
        } catch {
          setPickerOpen(true);
        }
      })();
      return;
    }
    setPickerOpen(true);
  }, [applyPickedRoot]);

  const handleSubmit = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || loadingProjects || Boolean(projectsError)) return;
    if (!lockedProject && !submitName) {
      clearSubmitError();
      setSubmitError("Enter a project name.");
      return;
    }
    if (!lockedProject && !submitRoot) {
      clearSubmitError();
      setSubmitError("Enter an absolute project root.");
      return;
    }
    if (!lockedProject && !isAbsolutePath(submitRoot)) {
      clearSubmitError();
      setSubmitError("Project root must be an absolute path.");
      return;
    }
    if (submitFamiliarId && !pendingGrant && !lockedProject && !canPersistPendingFirstProjectAccessSnapshot()) {
      clearSubmitError();
      setSubmitError(STORAGE_REQUIRED_ERROR);
      return;
    }
    if (submitFamiliarId && pendingGrant && !writePendingFirstProjectAccessSnapshot(pendingGrant)) {
      clearSubmitError();
      setSubmitError(STORAGE_RETRY_ERROR);
      return;
    }

    setSubmitting(true);
    clearSubmitError();
    try {
      const result = await addChatProject({
        root: submitRoot,
        familiarId: submitFamiliarId,
        createProject: createProjectWithRegistration,
        existingProjectId: lockedProject?.id,
        name: submitName,
      });
      if (result.ok) {
        const createdProjectName = lockedProject?.name ?? submitName;
        clearPendingFirstProjectAccessSnapshot();
        onPendingGrantChange(null);
        clearSubmitError();
        announce(`${lockedProject ? "Granted" : "Created"} project ${createdProjectName}. Chat is ready.`);
      } else {
        setSubmitError(result.error);
        setSubmitErrorCode(result.code ?? null);
      }
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Could not create that project.");
      setSubmitErrorCode(projectErrorCode(error) ?? null);
    } finally {
      setSubmitting(false);
    }
  }, [announce, clearSubmitError, createProjectWithRegistration, loadingProjects, pendingGrant, projectsError, submitFamiliarId, submitName, submitRoot, submitting, lockedProject, onPendingGrantChange]);

  if (!open) return null;

  return (
    <>
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={copyId}
        className="absolute inset-0 z-[20] overflow-auto [background:var(--backdrop-scrim)] p-4"
      >
        <div className="flex min-h-full items-center justify-center">
          <div className="w-full max-w-2xl overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-panel)] shadow-xl">
            <div aria-hidden={pickerOpen || undefined} inert={pickerOpen || undefined}>
              <div className="border-b border-[var(--border-hairline)] px-6 py-5">
                <p className="text-[length:var(--text-xs)] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                  Project required
                </p>
                <h2 id={titleId} className="mt-2 text-[length:var(--text-display)] font-semibold leading-tight text-[var(--text-primary)]">
                  {lockedProject ? "Give this familiar project access" : "Create your first project"}
                </h2>
                <p id={copyId} className="mt-2 max-w-2xl text-[length:var(--text-md)] leading-6 text-[var(--text-secondary)]">
                  {registeredProject ? (
                    <>
                      Project <span className="font-medium text-[var(--text-primary)]">{registeredProject.name}</span> was
                      created. Retry access so the required familiar can use
                      {" "}
                      <span className="font-mono text-[var(--text-primary)]">{registeredProject.root}</span>
                      {" "}
                      in chat.
                    </>
                  ) : selectedExistingProject ? (
                    <>
                      Project <span className="font-medium text-[var(--text-primary)]">{selectedExistingProject.name}</span> is
                      already registered. Grant access so this familiar can use it in chat.
                    </>
                  ) : (
                    "This action requires a project. Add the absolute path to the folder you want this familiar to use."
                  )}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
                {projectsError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--color-danger)]/40 bg-[var(--color-danger)]/10 px-3 py-2 text-[length:var(--text-sm)] text-[var(--color-danger)]"
                  >
                    <span className="min-w-0 flex-1">
                      Couldn&apos;t verify your existing projects: {projectsError}. Retry before creating a project so chat doesn&apos;t duplicate a project that may already be registered.
                    </span>
                    <Button
                      variant="danger-ghost"
                      size="xs"
                      onClick={reloadProjects}
                      className="shrink-0 rounded-[var(--radius-control)] border border-[var(--color-danger)]/40 px-2 py-0.5 text-[length:var(--text-xs)] hover:bg-[var(--color-danger)]/15"
                    >
                      Retry
                    </Button>
                  </div>
                ) : null}

                {submitError ? (
                  <ProjectRootWorkspaceNotice
                    className="rounded-[var(--radius-control)] border border-[var(--color-danger)]/40 bg-[var(--color-danger)]/10 px-3 py-2 text-[length:var(--text-sm)] text-[var(--color-danger)]"
                    code={submitErrorCode}
                    error={submitError}
                  />
                ) : null}

                {loadingProjects ? (
                  <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
                    Checking your project registry before creation…
                  </p>
                ) : null}

                {!registeredProject && availableProjects.length > 0 ? (
                  <div className="space-y-2">
                    <label
                      htmlFor="first-project-gate-existing"
                      className="block text-[length:var(--text-xs)] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]"
                    >
                      Registered project
                    </label>
                    <select
                      id="first-project-gate-existing"
                      value={selectedExistingProjectId}
                      onChange={(event) => {
                        setSelectedExistingProjectId(event.target.value);
                        clearSubmitError();
                      }}
                      disabled={submitting}
                      className="focus-ring h-10 w-full rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-base)] px-3 text-[length:var(--text-md)] text-[var(--text-primary)]"
                    >
                      <option value="">Add a different project…</option>
                      {availableProjects.map((project) => (
                        <option key={project.id} value={project.id}>{project.name}</option>
                      ))}
                    </select>
                    <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
                      Choose an existing project to grant access, or add a different project folder.
                    </p>
                  </div>
                ) : null}

                {!lockedProject ? <div className="space-y-2">
                  <label
                    htmlFor="first-project-gate-name"
                    className="block text-[length:var(--text-xs)] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]"
                  >
                    Project name
                  </label>
                  <input
                    id="first-project-gate-name"
                    ref={nameInputRef}
                    value={registeredProject?.name ?? nameDraft}
                    onChange={(event) => {
                      setNameDraft(event.target.value);
                      clearSubmitError();
                    }}
                    placeholder="Project name"
                    disabled={Boolean(registeredProject) || submitting}
                    className="focus-ring h-10 w-full rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-base)] px-3 text-[length:var(--text-md)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </div> : null}

                {!lockedProject ? <div className="space-y-2">
                  <label
                    htmlFor="first-project-gate-root"
                    className="block text-[length:var(--text-xs)] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]"
                  >
                    Absolute root
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="first-project-gate-root"
                      value={registeredProject?.root ?? rootDraft}
                      onChange={(event) => {
                        setRootDraft(event.target.value);
                        clearSubmitError();
                      }}
                      placeholder="/absolute/path/to/project"
                      aria-describedby={rootHintId}
                      aria-invalid={rootDraft.trim() ? !isAbsolutePath(rootDraft) : undefined}
                      disabled={Boolean(registeredProject) || submitting}
                      className="focus-ring h-10 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-base)] px-3 font-mono text-[length:var(--text-base)] text-[var(--text-secondary)] placeholder:text-[var(--text-muted)]"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleBrowse()}
                      disabled={Boolean(registeredProject) || submitting}
                      className="!h-10 shrink-0 rounded-[var(--radius-control)] border border-[var(--border-hairline)] px-3 text-[length:var(--text-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      leadingIcon="ph:folder-open"
                    >
                      Browse
                    </Button>
                  </div>
                  <p id={rootHintId} className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
                    Pick the repository root you want chat to run inside.
                  </p>
                  <p className="first-project-gate-workspace-help text-[length:var(--text-xs)] leading-4 text-[var(--text-muted)]">
                    {PROJECT_ROOT_WORKSPACE_HELP}
                  </p>
                </div> : null}

                <div className={`flex items-center gap-3 ${onOpenTasks ? "justify-between" : "justify-end"}`}>
                  {onOpenTasks ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        leavingForTasksRef.current = true;
                        onOpenTasks();
                      }}
                      disabled={submitting}
                      className="!h-10"
                    >
                      Open Tasks
                    </Button>
                  ) : null}
                  <Button
                    ref={submitButtonRef}
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={submitting}
                    disabled={submitting || loadingProjects || Boolean(projectsError) || !canSubmit}
                    className="!h-10 rounded-[var(--radius-control)] px-4 text-[length:var(--text-sm)] font-medium disabled:opacity-50"
                  >
                    {registeredProject ? "Retry access" : lockedProject ? "Grant access" : "Create"}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </section>

      {pickerMounted ? (
        <Suspense fallback={null}>
          <DirectoryPickerModal
            open={pickerOpen}
            onClose={() => setPickerOpen(false)}
            onSelect={(dir) => {
              setPickerOpen(false);
              applyPickedRoot(dir);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
