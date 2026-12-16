/**
 * project-form-validation.ts
 *
 * Field rules for the Projects page's forms: the New project dialog, a
 * project's Settings tab and the task composer. Name and repository rules
 * are the shared ones from project-setup-validation, so every project form
 * accepts and refuses the same input with the same words.
 */

import { normalizeProjectRoot } from "../cave-projects-types.ts";
import { validateProjectName, validateRepoDraft, type FieldError } from "../project-setup-validation.ts";

export { validateProjectName, validateRepoDraft };
export type { FieldError };

/** Fewest characters a task description needs before a familiar can act on it. */
export const TASK_TITLE_MIN = 8;

/** True for `/abs/path`, `~/path`, `~` and `C:\path`. */
export function isAbsoluteFolder(value: string): boolean {
  const trimmed = value.trim().replace(/\\/g, "/");
  return trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("/") || /^[A-Za-z]:\//.test(trimmed);
}

/**
 * Two spellings of one folder compare equal: trailing slashes and
 * backslashes are normalized, and a leading `~` matches any home folder.
 */
export function folderKey(value: string): string {
  const normalized = normalizeProjectRoot(value);
  return normalized.replace(/^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

export function validateProjectFolder(
  value: string,
  registered: readonly { name: string; root: string }[],
): FieldError {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "Choose a folder or type its path.";
  if (!isAbsoluteFolder(trimmed)) return "Use an absolute path, like /Users/you/code/app or ~/code/app.";
  const key = folderKey(trimmed);
  const existing = registered.find((project) => folderKey(project.root) === key);
  if (existing) return `Already registered as ${existing.name}.`;
  return null;
}

/** The last path segment, for a project name the person has not typed yet. */
export function folderLeaf(value: string): string {
  const parts = value.trim().replace(/\\/g, "/").split("/").filter((part) => part && part !== "~");
  return parts.at(-1) ?? "";
}

export type NewProjectDraft = { folder: string; name: string; repo: string };
export type NewProjectErrors = { folder: FieldError; name: FieldError; repo: FieldError };

export function validateNewProject(
  draft: NewProjectDraft,
  registered: readonly { name: string; root: string }[],
): NewProjectErrors {
  return {
    folder: validateProjectFolder(draft.folder, registered),
    name: validateProjectName(draft.name),
    repo: validateRepoDraft(draft.repo),
  };
}

export function hasFieldErrors(errors: Record<string, FieldError>): boolean {
  return Object.values(errors).some(Boolean);
}

export function validateTaskTitle(value: string): FieldError {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "Describe the task first.";
  if (trimmed.length < TASK_TITLE_MIN) return "A few more words, so a familiar knows what to do.";
  return null;
}
