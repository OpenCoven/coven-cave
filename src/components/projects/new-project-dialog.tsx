"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { DirectoryPickerModal } from "@/components/directory-picker-modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/settings-controls";
import { TextInput } from "@/components/ui/text-input";
import type { AccessState } from "@/lib/projects/access-page";
import { detectRemote } from "@/lib/projects/detect-remote";
import {
  folderLeaf,
  hasFieldErrors,
  isAbsoluteFolder,
  validateNewProject,
  type NewProjectDraft,
} from "@/lib/projects/project-form-validation";
import { isTauri } from "@/lib/tauri-platform";

export type NewProjectInput = { root: string; name: string; repoUrl: string | null; access: AccessState };

const ACCESS_OPTIONS: AccessState[] = ["none", "read", "write"];
const ACCESS_LABELS: Record<AccessState, string> = { none: "None", read: "Read", write: "Full" };

/** What each choice means, in plain words (issue 7164). */
function accessLine(access: AccessState, familiarName: string): string {
  if (access === "write") return `${familiarName} can read and edit files here. You can add others later.`;
  if (access === "read") return `${familiarName} can read files here but not change them. You can add others later.`;
  return "No one can work here yet. You can choose later.";
}

const EMPTY: NewProjectDraft = { folder: "", name: "", repo: "" };

type Touched = { folder: boolean; name: boolean; repo: boolean };
const UNTOUCHED: Touched = { folder: false, name: false, repo: false };

/**
 * Register a folder as a project: infer, then ask (#6845). Choosing a folder
 * fills the name from its last segment and the GitHub repository from its git
 * remote, both still editable and marked as detected. The repository waits
 * under More options unless one was found. The active familiar's access is
 * set in the same step, so a new project is never registered with nobody
 * able to reach it by accident.
 *
 * Validation is polite: a field speaks up once you leave it or try to add,
 * never while you type, and Add project waits for a valid folder.
 */
export function NewProjectDialog({
  open,
  registered,
  familiarName,
  onClose,
  onSubmit,
}: {
  open: boolean;
  /** Projects already in the registry, to refuse a duplicate folder early. */
  registered: readonly { name: string; root: string }[];
  /** The active familiar, or null when there is none to grant. */
  familiarName: string | null;
  onClose: () => void;
  /** Resolves with an error sentence, or null once the project is registered. */
  onSubmit: (input: NewProjectInput) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<NewProjectDraft>(EMPTY);
  const [nameEdited, setNameEdited] = useState(false);
  const [repoEdited, setRepoEdited] = useState(false);
  const [detectedRepo, setDetectedRepo] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [access, setAccess] = useState<AccessState>("write");
  const [touched, setTouched] = useState<Touched>(UNTOUCHED);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const folderRef = useRef<HTMLInputElement>(null);
  const repoRef = useRef<HTMLInputElement>(null);

  // Each opening starts from an empty form.
  useEffect(() => {
    if (!open) return;
    setDraft(EMPTY);
    setNameEdited(false);
    setRepoEdited(false);
    setDetectedRepo(null);
    setMoreOpen(false);
    setAccess("write");
    setTouched(UNTOUCHED);
    setBusy(false);
    setFailure(null);
  }, [open]);

  const errors = validateNewProject(draft, registered);
  const folderReady = !errors.folder;
  const nameDetected = !nameEdited && draft.name.length > 0;
  const repoDetected = !repoEdited && detectedRepo !== null && draft.repo === detectedRepo;
  // Detected, typed, or asked for: the field is in view; otherwise it waits.
  const repoShown = repoDetected || draft.repo.length > 0 || moreOpen;
  // The folder comes first; the rest appears once there is one, and stays
  // once you have typed into it (issue 7164).
  const detailsShown = draft.folder.trim() !== "" || nameEdited || repoEdited;

  // Look for a GitHub origin once the folder path settles.
  const folder = draft.folder.trim();
  useEffect(() => {
    if (!open || !isAbsoluteFolder(folder)) {
      setDetectedRepo(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void detectRemote(folder, controller.signal).then((remote) => {
        if (controller.signal.aborted) return;
        setDetectedRepo(remote);
        setDraft((current) => (repoEditedRef.current ? current : { ...current, repo: remote ?? "" }));
      });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, folder]);
  const repoEditedRef = useRef(false);
  repoEditedRef.current = repoEdited;

  // More options swaps itself for the field it hid: focus follows into it.
  useEffect(() => {
    if (moreOpen) repoRef.current?.focus();
  }, [moreOpen]);

  const fieldError = (field: keyof Touched) => (touched[field] ? errors[field] : null);

  const setFolder = (folder: string) => {
    setDraft((current) => ({ ...current, folder, name: nameEdited ? current.name : folderLeaf(folder) }));
    setFailure(null);
  };

  const chooseFolder = () => {
    if (!isTauri()) {
      setPickerOpen(true);
      return;
    }
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const picked = await invoke<string | null>("shell_pick_directory");
        if (picked) setFolder(picked);
      } catch {
        // No native dialog on this build: browse in the web picker instead.
        setPickerOpen(true);
      }
    })();
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    setTouched({ folder: true, name: true, repo: true });
    if (hasFieldErrors(errors)) {
      if (errors.folder) folderRef.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    const result = await onSubmit({
      root: draft.folder.trim(),
      name: draft.name.trim(),
      repoUrl: draft.repo.trim() || null,
      access: familiarName ? access : "none",
    });
    setBusy(false);
    if (result) setFailure(result);
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="New project"
        dismissOnEscape={!busy}
        dismissOnBackdrop={!busy}
        initialFocusRef={folderRef}
        footerActions={
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              leadingIcon="ph:plus-bold"
              loading={busy}
              disabled={!folderReady}
              title={folderReady ? undefined : "Choose a folder first."}
              onClick={() => void submit()}
            >
              Add project
            </Button>
          </>
        }
      >
        <form className="cave-projects__dialog" onSubmit={(event) => void submit(event)} noValidate>
          <Field label="Folder" error={fieldError("folder")}>
            <div className="cave-projects__dialog-folder">
              <TextInput
                ref={folderRef}
                value={draft.folder}
                autoComplete="off"
                spellCheck={false}
                placeholder="/Users/you/code/app or ~/code/app"
                onChange={(event) => setFolder(event.target.value)}
                onBlur={() => draft.folder && setTouched((current) => ({ ...current, folder: true }))}
              />
              <Button variant="secondary" leadingIcon="ph:folder-open" onClick={chooseFolder}>
                Choose folder…
              </Button>
            </div>
          </Field>
          {detailsShown ? (
            <>
              <Field
                label="Name"
                description={nameDetected ? "Detected from the folder name. Shown in the session rail and on tasks." : "Shown in the session rail and on tasks."}
                error={fieldError("name")}
              >
                <TextInput
                  value={draft.name}
                  autoComplete="off"
                  onChange={(event) => {
                    setNameEdited(true);
                    setDraft((current) => ({ ...current, name: event.target.value }));
                  }}
                  onBlur={() => setTouched((current) => ({ ...current, name: true }))}
                />
              </Field>
              {repoShown ? (
                <Field
                  label="GitHub repository"
                  optional
                  description={repoDetected ? "Detected from the folder’s git remote." : undefined}
                  error={fieldError("repo")}
                >
                  <TextInput
                    value={draft.repo}
                    autoComplete="off"
                    spellCheck={false}
                    ref={repoRef}
                    placeholder="owner/repo or https://github.com/owner/repo"
                    onChange={(event) => {
                      setRepoEdited(true);
                      setDraft((current) => ({ ...current, repo: event.target.value }));
                    }}
                    onBlur={() => setTouched((current) => ({ ...current, repo: true }))}
                  />
                </Field>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon="ph:caret-right"
                  aria-expanded={false}
                  className="cave-projects__dialog-more"
                  onClick={() => setMoreOpen(true)}
                >
                  More options
                </Button>
              )}
              {familiarName ? (
                <div className="cave-projects__dialog-access">
                  <span className="cave-projects__dialog-label">Who can work here?</span>
                  <div className="cave-projects__dialog-who-row">
                    <span className="cave-projects__dialog-who">{familiarName}</span>
                    <Segmented
                      ariaLabel={`${familiarName}’s access`}
                      options={ACCESS_OPTIONS}
                      value={access}
                      onChange={setAccess}
                      getLabel={(option) => ACCESS_LABELS[option]}
                    />
                  </div>
                  <p className="cave-projects__muted">{accessLine(access, familiarName)}</p>
                </div>
              ) : null}
            </>
          ) : null}
          {failure ? <p className="cave-projects__form-error" role="alert">{failure}</p> : null}
          {/* Enter in a field submits; the visible button lives in the footer. */}
          <button type="submit" hidden tabIndex={-1} aria-hidden />
        </form>
      </Modal>
      <DirectoryPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(dir) => {
          setPickerOpen(false);
          setFolder(dir);
        }}
      />
    </>
  );
}
