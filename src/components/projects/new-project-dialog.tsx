"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { DirectoryPickerModal } from "@/components/directory-picker-modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/settings-controls";
import { TextInput } from "@/components/ui/text-input";
import type { AccessState } from "@/lib/projects/access-page";
import {
  folderLeaf,
  hasFieldErrors,
  validateNewProject,
  type NewProjectDraft,
} from "@/lib/projects/project-form-validation";
import { isTauri } from "@/lib/tauri-platform";

export type NewProjectInput = { root: string; name: string; repoUrl: string | null; access: AccessState };

const ACCESS_OPTIONS: AccessState[] = ["none", "read", "write"];
const ACCESS_LABELS: Record<AccessState, string> = { none: "None", read: "Read", write: "Full" };

const EMPTY: NewProjectDraft = { folder: "", name: "", repo: "" };

/**
 * Register a folder as a project. The name follows the folder's last segment
 * until someone types their own; the active familiar's access is set in the
 * same step so a new project is never registered with nobody able to reach it
 * by accident.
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
  const [access, setAccess] = useState<AccessState>("write");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const folderRef = useRef<HTMLInputElement>(null);

  // Each opening starts from an empty form.
  useEffect(() => {
    if (!open) return;
    setDraft(EMPTY);
    setNameEdited(false);
    setAccess("write");
    setTouched(false);
    setBusy(false);
    setFailure(null);
  }, [open]);

  const errors = validateNewProject(draft, registered);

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
    setTouched(true);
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
        breadcrumb={["Projects", "New project"]}
        dismissOnEscape={!busy}
        dismissOnBackdrop={!busy}
        initialFocusRef={folderRef}
        footerActions={
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" leadingIcon="ph:plus-bold" loading={busy} onClick={() => void submit()}>
              Add project
            </Button>
          </>
        }
      >
        <form className="cave-projects__dialog" onSubmit={(event) => void submit(event)} noValidate>
          <Field label="Folder" error={touched ? errors.folder : null}>
            <div className="cave-projects__dialog-folder">
              <TextInput
                ref={folderRef}
                value={draft.folder}
                autoComplete="off"
                spellCheck={false}
                placeholder="/Users/you/code/app or ~/code/app"
                onChange={(event) => setFolder(event.target.value)}
              />
              <Button variant="secondary" size="sm" leadingIcon="ph:folder-open" onClick={chooseFolder}>
                Choose folder…
              </Button>
            </div>
          </Field>
          <Field label="Name" description="Shown in the session rail and on tasks." error={touched ? errors.name : null}>
            <TextInput
              value={draft.name}
              autoComplete="off"
              onChange={(event) => {
                setNameEdited(true);
                setDraft((current) => ({ ...current, name: event.target.value }));
              }}
            />
          </Field>
          <Field label="GitHub repository" optional error={touched ? errors.repo : null}>
            <TextInput
              value={draft.repo}
              autoComplete="off"
              spellCheck={false}
              placeholder="owner/repo or https://github.com/owner/repo"
              onChange={(event) => setDraft((current) => ({ ...current, repo: event.target.value }))}
            />
          </Field>
          {familiarName ? (
            <div className="cave-projects__dialog-access">
              <span className="cave-projects__dialog-label">{familiarName}’s access</span>
              <Segmented
                ariaLabel={`${familiarName}’s access`}
                options={ACCESS_OPTIONS}
                value={access}
                onChange={setAccess}
                getLabel={(option) => ACCESS_LABELS[option]}
              />
              <p className="cave-projects__muted">
                Grant the others from the project’s Access tab. A folder that holds Cave’s private state gets Read at most.
              </p>
            </div>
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
