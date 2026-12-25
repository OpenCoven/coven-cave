/**
 * What the chat's commit sheet and /api/changes agree on (#7104 part 6):
 * each changed file's staged and unstaged side, and why a commit can't go
 * ahead. Pure, so both sides can share it.
 */

import { statusOf, type FileStatus } from "./git-changes.ts";

export type StagedFile = {
  path: string;
  renamedFrom?: string;
  /** What the next commit does to it, or null when nothing of it is staged. */
  staged: FileStatus | null;
  /** What is changed but not staged, or null. */
  unstaged: FileStatus | null;
  conflicted?: true;
  /** In the repository, but not in the chat's project folder. */
  outside?: true;
};

export type StagedOperation = { name: string; finish: string; stop: string };

export type StagedView = {
  repoRoot: string;
  branch: string | null;
  detached: boolean;
  onDefaultBranch: boolean;
  /** False when git has no name and email to commit as. */
  identity: boolean;
  operation: StagedOperation | null;
  files: StagedFile[];
  /** More files changed than `files` lists. */
  truncated: boolean;
  /** Names exactly what is staged, and on which commit. */
  token: string;
};

export type StagedErrorCode =
  | "access" | "outside" | "changed" | "conflict" | "nested-repo" | "locked"
  | "message" | "nothing-staged" | "operation" | "detached" | "identity"
  | "hook" | "signing" | "timeout" | "failed"
  | "branch-name" | "branch-exists" | "not-detached";

/** Parse `git status --porcelain=v1 -z`, keeping the two sides apart. A file
 *  staged as deleted and back on disk comes as two entries: one row here. */
export function parseStagedFiles(out: string): StagedFile[] {
  const tokens = out.split("\0");
  const files = new Map<string, StagedFile>();
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < 4 || entry[2] !== " ") continue;
    const x = entry[0];
    const y = entry[1];
    const path = entry.slice(3);
    const renamed = x === "R" || x === "C" || y === "R" || y === "C" ? tokens[++i] : undefined;
    const file = files.get(path) ?? { path, staged: null, unstaged: null };
    files.set(path, file);
    if (renamed && x !== "C") file.renamedFrom = renamed;
    if (statusOf(x, y) === "conflicted") {
      file.conflicted = true;
      file.unstaged = "conflicted";
      continue;
    }
    if (x === "?") {
      file.unstaged = "untracked";
      continue;
    }
    if (x !== " ") file.staged = statusOf(x, " ");
    if (y !== " ") file.unstaged = statusOf(" ", y);
  }
  return [...files.values()];
}

const VERB: Partial<Record<FileStatus, string>> = { added: "Add", untracked: "Add", deleted: "Delete", renamed: "Rename" };

/** A plain first line for the staged files, offered rather than filled in. */
export function suggestCommitMessage(files: readonly StagedFile[]): string {
  const staged = files.filter((file) => file.staged);
  if (staged.length === 0) return "";
  const name = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;
  const verbs = new Set(staged.map((file) => VERB[file.staged!] ?? "Update"));
  const verb = verbs.size === 1 ? [...verbs][0] : "Update";
  if (staged.length === 1) {
    const [file] = staged;
    return verb === "Rename" && file.renamedFrom && name(file.renamedFrom) !== name(file.path)
      ? `Rename ${name(file.renamedFrom)} to ${name(file.path)}`
      : `${verb === "Rename" ? "Move" : verb} ${name(file.path)}`;
  }
  if (staged.length === 2) return `${verb} ${name(staged[0].path)} and ${name(staged[1].path)}`;
  // The deepest folder they share.
  const folders = staged.map((file) => file.path.split("/").slice(0, -1));
  let depth = 0;
  while (folders[0][depth] !== undefined && folders.every((parts) => parts[depth] === folders[0][depth])) depth += 1;
  return `${verb} ${staged.length} files${depth > 0 ? ` in ${folders[0].slice(0, depth).join("/")}` : ""}`;
}
