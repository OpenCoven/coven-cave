"use client";

import "@/styles/project-settings-modal.css";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Icon } from "@/lib/icon";
import { normalizeProjectRoot, type CaveProject } from "@/lib/cave-projects-types";
import { gitHubRepoSlug, normalizeGitHubRepoUrl } from "@/lib/github-repo-link";
import { generateProjectIcon } from "@/lib/project-icon-actions";
import { validateProjectName, validateRepoDraft } from "@/lib/project-setup-validation";
import { detectRemote } from "@/lib/projects/detect-remote";
import {
  clearProjectImage,
  setProjectImage,
  useProjectImages,
} from "@/lib/cave-project-images";
import { ProjectAvatar } from "@/components/project-avatar";
import { ProjectFolderStatus } from "@/components/project-folder-status";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { TextInput } from "@/components/ui/text-input";
import { useAnnouncer } from "@/components/ui/live-region";
import type { ConfirmProjectRootResult } from "@/lib/use-projects";

const SAVE_FORM_ID = "project-settings-form";

/**
 * Per-project settings sheet — the registry-management surface behind both the
 * Familiar → Projects rows and the Settings → Familiars → Projects tab. Renames the
 * project, ties it to a GitHub repository (any spelling normalizeGitHubRepoUrl
 * understands; the canonical https link persists via updateRepoUrl), and removes
 * it from the registry (with a two-step confirm; the DELETE cascade revokes the
 * project's grants server-side). The folder row checks where the folder is and
 * offers to confirm it only when that changed (#7130); Chat refuses to start
 * outside the confirmed folder (#6215).
 * All writes go through PUT/DELETE /api/projects/[id] via the caller's
 * useProjects handlers.
 *
 * Order follows what people come here for: what the project is (icon, name,
 * repository), then where it runs, then removal. A folder that still needs
 * confirming jumps to the top, because nothing else works until it is.
 */
export function ProjectSettingsModal({
  project,
  onClose,
  onSaveRepoUrl,
  onRename,
  onConfirmRoot,
  onDelete,
}: {
  /** The project being edited, or null when the modal is closed. */
  project: CaveProject | null;
  onClose: () => void;
  /** From useProjects().updateRepoUrl — null unlinks. Resolves false on failure. */
  onSaveRepoUrl: (id: string, repoUrl: string | null) => Promise<boolean>;
  /** From useProjects().renameProject. Omit to hide the name field. */
  onRename?: (id: string, name: string) => Promise<boolean>;
  /** From useProjects().confirmRoot. Omit to hide the folder confirmation. */
  onConfirmRoot?: (id: string) => Promise<ConfirmProjectRootResult>;
  /** From useProjects().deleteProject. Omit to hide the remove action. */
  onDelete?: (id: string) => Promise<boolean>;
}) {
  const [nameDraft, setNameDraft] = useState("");
  const [repoDraft, setRepoDraft] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [detectedRepo, setDetectedRepo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [generatingIcon, setGeneratingIcon] = useState(false);
  const [removingIcon, setRemovingIcon] = useState(false);
  const [iconError, setIconError] = useState<string | null>(null);
  const [confirmingRoot, setConfirmingRoot] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const repoRef = useRef<HTMLInputElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingDelete = useRef(false);

  const projectImages = useProjectImages();
  const { announce } = useAnnouncer();

  // Re-seed the fields whenever a (different) project opens the sheet. Keyed on
  // the id alone: saving a new name updates the project while the sheet is
  // open, and re-seeding then would throw away a repository not saved yet.
  const projectId = project?.id ?? null;
  const projectName = project?.name ?? "";
  const projectRepoUrl = project?.repoUrl ?? "";
  useEffect(() => {
    setNameDraft(projectName);
    setRepoDraft(projectRepoUrl);
    setShowErrors(false);
    setError(null);
    setSaving(false);
    setConfirmingDelete(false);
    setDeleting(false);
    setDeleteError(null);
    setGeneratingIcon(false);
    setRemovingIcon(false);
    setIconError(null);
    setConfirmingRoot(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // An unlinked project whose folder already has a GitHub remote is offered it.
  const projectRoot = project?.root ?? "";
  useEffect(() => {
    setDetectedRepo(null);
    if (!projectId || projectRepoUrl) return;
    const controller = new AbortController();
    void detectRemote(projectRoot, controller.signal).then((remote) => {
      if (!controller.signal.aborted) setDetectedRepo(remote);
    });
    return () => controller.abort();
  }, [projectId, projectRoot, projectRepoUrl]);

  // Arming the removal hands focus to the safe choice; backing out returns it.
  useEffect(() => {
    if (confirmingDelete) keepRef.current?.focus();
    else if (wasConfirmingDelete.current) removeRef.current?.focus();
    wasConfirmingDelete.current = confirmingDelete;
  }, [confirmingDelete]);

  if (!project) return null;

  const trimmedRepo = repoDraft.trim();
  const normalizedRepo = trimmedRepo ? normalizeGitHubRepoUrl(trimmedRepo) : null;
  const linkedSlug = project.repoUrl ? gitHubRepoSlug(project.repoUrl) : null;
  const trimmedName = nameDraft.trim();
  const nameError = onRename ? validateProjectName(nameDraft) : null;
  const repoError = validateRepoDraft(repoDraft);
  const nameChanged = Boolean(onRename) && trimmedName !== project.name;
  const repoChanged = repoError ? true : normalizedRepo !== (project.repoUrl ?? null);
  const dirty = nameChanged || repoChanged;
  const iconBusy = generatingIcon || removingIcon;
  const busy = saving || deleting || iconBusy || confirmingRoot;
  const folderPin = project.rootRealpath?.trim() || null;

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || !dirty) return;
    setShowErrors(true);
    setError(null);
    if (nameError) {
      nameRef.current?.focus();
      return;
    }
    if (repoError) {
      repoRef.current?.focus();
      return;
    }
    setSaving(true);
    let renamed = false;
    try {
      if (onRename && nameChanged) {
        if (!(await onRename(project.id, trimmedName))) {
          setError("Couldn’t rename the project. Is the desktop reachable?");
          return;
        }
        renamed = true;
      }
      if (repoChanged && !(await onSaveRepoUrl(project.id, normalizedRepo))) {
        setError(`${renamed ? "The new name is saved. " : ""}Couldn’t save the repository link. Is the desktop reachable?`);
        return;
      }
      onClose();
    } catch {
      setError(`${renamed ? "The new name is saved. Couldn’t save the repository link." : "Couldn’t save your changes."} Is the desktop reachable?`);
    } finally {
      setSaving(false);
    }
  };

  const hasIcon = Boolean(projectImages[normalizeProjectRoot(project.root)]);
  // The icon depicts the name, so a name typed but not saved yet already counts.
  const iconName = nameError ? project.name : trimmedName || project.name;

  /**
   * Ask the icon endpoint for an image and persist it. `variant` is seeded
   * from the clock so each press yields a fresh composition; the subject comes
   * from the name and the hue from the root, so neither moves between presses.
   */
  const generateIcon = async () => {
    if (busy) return;
    setGeneratingIcon(true);
    setIconError(null);
    const result = await generateProjectIcon(
      { name: iconName, root: project.root, variant: Date.now() },
      { saveImage: setProjectImage },
    );
    setGeneratingIcon(false);
    if (!result.ok) {
      setIconError(result.message);
      announce(result.message, "assertive");
      return;
    }
    announce(hasIcon ? "Project icon regenerated." : "Project icon generated.");
  };

  const removeIcon = async () => {
    if (busy) return;
    setRemovingIcon(true);
    setIconError(null);
    const result = await clearProjectImage(project.root);
    setRemovingIcon(false);
    if (!result.ok) {
      setIconError(result.reason);
      announce(result.reason, "assertive");
      return;
    }
    announce("Project icon removed.");
  };

  // The window stays put while the Touch ID prompt is open.
  const confirmRoot = onConfirmRoot
    ? async (id: string) => {
        setConfirmingRoot(true);
        try {
          return await onConfirmRoot(id);
        } finally {
          setConfirmingRoot(false);
        }
      }
    : undefined;

  const remove = async () => {
    if (busy || !onDelete) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      setDeleteError(null);
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    const ok = await onDelete(project.id).catch(() => false);
    setDeleting(false);
    if (ok) onClose();
    else {
      setConfirmingDelete(false);
      setDeleteError("Couldn’t remove the project. Is the desktop reachable?");
    }
  };

  const folderSection = (
    <ProjectFolderStatus
      key={project.id}
      project={project}
      onConfirm={confirmRoot}
      disabled={saving || deleting || iconBusy}
    />
  );
  const repoHint = repoChanged && !trimmedRepo
    ? "Saving unlinks the repository."
    : repoChanged && normalizedRepo
      ? `Saving links ${gitHubRepoSlug(normalizedRepo)}.`
      : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      breadcrumb={["Projects", project.name]}
      // Unsaved typing survives a stray click outside; Cancel, Close and
      // Escape still leave on purpose.
      dismissOnBackdrop={!busy && !dirty}
      dismissOnEscape={!busy}
      footerPills={
        <span className="project-settings__status" role="status">{dirty ? "Unsaved changes" : ""}</span>
      }
      footerActions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {dirty ? "Cancel" : "Close"}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={SAVE_FORM_ID}
            loading={saving}
            disabled={!dirty || deleting || iconBusy || confirmingRoot}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="project-settings">
        {folderPin ? null : folderSection}

        <form id={SAVE_FORM_ID} className="project-settings__form" onSubmit={(event) => void save(event)} noValidate>
          <section className="project-settings__identity" aria-label="Project icon">
            <span className="project-settings__avatar" data-busy={generatingIcon || undefined} aria-busy={generatingIcon || undefined}>
              <ProjectAvatar name={project.name} root={project.root} size="xl" expandable />
            </span>
            <div className="project-settings__who">
              {onRename ? (
                <Field label="Name" error={showErrors ? nameError : null}>
                  <TextInput
                    ref={nameRef}
                    value={nameDraft}
                    autoComplete="off"
                    onChange={(event) => {
                      setNameDraft(event.target.value);
                      setError(null);
                    }}
                  />
                </Field>
              ) : (
                <span className="project-settings__name">{project.name}</span>
              )}
              <div className="project-settings__actions">
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon="ph:sparkle"
                  title={`Draws “${iconName}”. Icons save right away.`}
                  loading={generatingIcon}
                  disabled={saving || deleting || removingIcon || confirmingRoot}
                  onClick={() => void generateIcon()}
                >
                  {hasIcon ? "Regenerate icon" : "Generate icon"}
                </Button>
                {hasIcon ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void removeIcon()}
                    loading={removingIcon}
                    disabled={saving || deleting || generatingIcon || confirmingRoot}
                  >
                    Remove icon
                  </Button>
                ) : null}
                {generatingIcon ? <span className="project-settings__hint">{`Drawing “${iconName}”…`}</span> : null}
              </div>
              {iconError ? (
                <p className="project-settings__error" role="alert">{iconError}</p>
              ) : null}
            </div>
          </section>

          <Field
            label="GitHub repository"
            optional
            description={repoHint}
            error={showErrors ? repoError : null}
          >
            <TextInput
              ref={repoRef}
              value={repoDraft}
              onChange={(event) => {
                setRepoDraft(event.target.value);
                setError(null);
              }}
              placeholder="owner/repo or https://github.com/owner/repo"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
            />
          </Field>
          {linkedSlug && project.repoUrl && !repoChanged ? (
            <a href={project.repoUrl} target="_blank" rel="noreferrer" className="project-settings__link focus-ring">
              <Icon name="ph:github-logo" width={13} aria-hidden />
              Open {linkedSlug}
              <Icon name="ph:arrow-square-out" width={11} aria-hidden />
            </a>
          ) : detectedRepo && !trimmedRepo ? (
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="ph:github-logo"
              className="project-settings__suggest"
              onClick={() => {
                setRepoDraft(detectedRepo);
                setError(null);
                repoRef.current?.focus();
              }}
            >
              {`Use ${detectedRepo}, found in this folder`}
            </Button>
          ) : null}

          {error ? <p className="project-settings__error" role="alert">{error}</p> : null}
        </form>

        {folderPin ? <div className="project-settings__where">{folderSection}</div> : null}

        {onDelete ? (
          <section
            className="project-settings__danger"
            data-armed={confirmingDelete || undefined}
            aria-label="Remove project"
          >
            {confirmingDelete ? (
              <>
                <div className="project-settings__text">
                  <span className="project-settings__title">{`Remove ${project.name} from Cave?`}</span>
                  <p className="project-settings__hint">
                    Unregisters the project and revokes its access grants. The folder on disk is untouched.
                  </p>
                </div>
                <div className="project-settings__actions">
                  <Button ref={keepRef} variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)} disabled={deleting}>
                    Keep project
                  </Button>
                  <Button variant="danger" size="sm" leadingIcon="ph:trash" loading={deleting} onClick={() => void remove()}>
                    Remove project
                  </Button>
                </div>
              </>
            ) : (
              <Button
                ref={removeRef}
                variant="ghost"
                size="sm"
                leadingIcon="ph:trash"
                className="project-settings__remove"
                onClick={() => void remove()}
                disabled={busy}
              >
                Remove project
              </Button>
            )}
            {deleteError ? <p className="project-settings__error" role="alert">{deleteError}</p> : null}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
