/**
 * Staging, unstaging and committing for the chat's git chip (#7104 part 6),
 * behind /api/changes. The desk's own commit stages everything reviewed,
 * signs it, and makes a branch when it's on the default one. This one is
 * plain git: it commits what is staged, on the branch you are on, with your
 * hooks and your signing setting, and nothing leaves the computer.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { scrubSidecarInternalEnv } from "@/lib/child-spawn-env";
import { ENV_FILE_DIFF_PLACEHOLDER, isEnvFileName, PATCH_DIFF_ARGS } from "@/lib/server/checkpoint-restore";
import { createPrivateIndex, deskCommitLanded, gitWithHooks, type CommitStart, type GitRunError } from "@/lib/server/commit-rollback";
import { gitOperationInProgress } from "@/lib/server/git-operation-in-progress";
import { withRepositoryMutation } from "@/lib/server/keyed-transaction-lock";
import { chatGitScope } from "@/lib/server/project-permission-requests";
import { ProjectAccessDeniedError } from "@/lib/project-permissions";
import { parseStagedFiles, type StagedErrorCode, type StagedFile, type StagedOperation, type StagedView } from "@/lib/staged-changes";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 30_000;
const MAX_GIT_BUFFER = 64 * 1024 * 1024;
const DIFF_CAP_CHARS = 200 * 1024;
/** How many changed files one view lists, staged ones first. */
const MAX_LISTED = 2000;
const MAX_PATHS = 5000;
const MAX_MESSAGE_CHARS = 64 * 1024;

export const STAGED_ACTIONS = ["stage", "unstage", "commit-staged", "name-branch"] as const;
export type StagedAction = (typeof STAGED_ACTIONS)[number];

export function isStagedAction(action: unknown): action is StagedAction {
  return (STAGED_ACTIONS as readonly unknown[]).includes(action);
}

type Answer = { status: number; body: Record<string, unknown> };
type Contained = (relPath: string) => boolean;
type Where = {
  repoRoot: string;
  /** The folder the chat asked about, which may sit inside the repository. */
  projectRoot: string;
  familiarId: string | null;
  contained: Contained;
};

const ok = (body: Record<string, unknown> = {}): Answer => ({ status: 200, body: { ok: true, ...body } });
const refuse = (status: number, code: StagedErrorCode, error: string, more: Record<string, unknown> = {}): Answer => ({
  status,
  body: { ok: false, code, error, ...more },
});

/** git with an argument array, no shell, and without Cave's own secrets:
 *  a filter or hook the repository sets up runs under it. */
function git(repoRoot: string, args: string[], options: { env?: Record<string, string>; input?: string } = {}) {
  const pending = execFileAsync("git", args, {
    windowsHide: true,
    cwd: repoRoot,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_GIT_BUFFER,
    env: { ...scrubSidecarInternalEnv({ ...process.env }), ...options.env },
  });
  // git can quit before it reads this. Its own exit says why; the failed
  // write would otherwise be an unhandled error that stops the server.
  pending.child.stdin?.on("error", () => {});
  pending.child.stdin?.end(options.input ?? "");
  return pending;
}

const line = (repoRoot: string, args: string[]) => git(repoRoot, args).then(({ stdout }) => stdout.replace(/\n$/, ""), () => null);
const pathsOnStdin = ["--pathspec-from-file=-", "--pathspec-file-nul"];

/** Reads leave the index alone: a refresh takes the lock an agent's
 *  `git add` needs. */
function gitDiff(repoRoot: string, args: string[], env?: Record<string, string>) {
  return git(repoRoot, ["--no-optional-locks", "-c", "diff.autoRefreshIndex=false", "--literal-pathspecs", "diff", ...args], { env });
}

async function changedFiles(repoRoot: string): Promise<StagedFile[]> {
  const { stdout } = await git(repoRoot, [
    "--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=dirty",
  ]);
  return parseStagedFiles(stdout);
}

/** Each staged path's exact new entry (mode, blob, kind), against `base`. */
async function stagedEntries(repoRoot: string, base: string | null, env?: Record<string, string>): Promise<Map<string, string>> {
  const { stdout } = await gitDiff(repoRoot, [
    "--cached", "--raw", "--no-renames", "--no-abbrev", "--no-ext-diff", "--ignore-submodules=none", "-z", ...(base ? [base] : []), "--",
  ], env);
  const tokens = stdout.split("\0");
  const entries = new Map<string, string>();
  for (let i = 0; i + 1 < tokens.length; i += 2) entries.set(tokens[i + 1], tokens[i]);
  return entries;
}

const headOid = (repoRoot: string) => line(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
/** The branch's name, or null with HEAD detached. Set before a first commit too. */
const headBranch = (repoRoot: string) => line(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]);

function tokenFor(entries: Map<string, string>, oid: string | null): string {
  const hash = createHash("sha256");
  for (const [file, entry] of entries) hash.update(`${entry}\0${file}\0`);
  return `${hash.digest("hex")}.${oid ?? "none"}`;
}

/** Whether git has a name and email of yours. Without them it makes one up
 *  from the computer's name, which no one means to publish. */
async function hasIdentity(repoRoot: string): Promise<boolean> {
  for (const ident of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
    if ((await line(repoRoot, ["-c", "user.useConfigOnly=true", "var", ident])) === null) return false;
  }
  return true;
}

/** From local refs alone: opening a sheet asks no network. */
async function isDefaultBranch(repoRoot: string, branch: string | null): Promise<boolean> {
  if (!branch) return false;
  const remote = await line(repoRoot, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  return remote ? remote === `origin/${branch}` : branch === "main" || branch === "master";
}

async function pausedOperation(repoRoot: string): Promise<StagedOperation | null> {
  const operation = await gitOperationInProgress(repoRoot);
  return operation ? { name: operation === "am" ? "patch series" : operation, finish: `git ${operation} --continue`, stop: `git ${operation} --abort` } : null;
}

function few(paths: string[]): string {
  return paths.length > 3 ? `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more` : paths.join(", ");
}

function answerFor(error: unknown): Answer {
  if (error instanceof ProjectAccessDeniedError) {
    return refuse(error.status, "access", "This chat's familiar doesn't have the access to this project that this needs.", { detail: error.message });
  }
  const said = saidBy(error);
  return /index\.lock|unable to lock|cannot lock ref/i.test(said)
    ? refuse(409, "locked", "Another git command is using this repository. Nothing was changed.", { detail: said })
    : refuse(500, "failed", "Git couldn't do that.", { detail: said });
}

/** What git or a hook said, never the command line, which holds the message. */
function saidBy(error: unknown): string {
  const { stderr, stdout, cmd, code, message } = error as Partial<GitRunError>;
  return String(stderr || stdout || "").trim() || (cmd ? `git exited with status ${String(code)}` : String(message ?? error));
}

// ── Reading ─────────────────────────────────────────────────────────────────

export async function readStaged(where: Where, one: { path: string; side: string | null } | null): Promise<Answer> {
  try {
    const outside = await chatGitScope({ ...where, surface: "file-read" });
    if (one) return await readSide(where, one.path, one.side === "staged");
    const { repoRoot } = where;
    const oid = await headOid(repoRoot);
    const [files, entries, branch, identity, operation] = await Promise.all([
      changedFiles(repoRoot), stagedEntries(repoRoot, null), headBranch(repoRoot), hasIdentity(repoRoot), pausedOperation(repoRoot),
    ]);
    for (const file of files) if (await outside(file.path)) file.outside = true;
    // Every staged file is part of the commit, so a cut list keeps them first.
    const listed = [...files.filter((file) => file.staged), ...files.filter((file) => !file.staged)].slice(0, MAX_LISTED);
    const view: StagedView = {
      repoRoot,
      branch,
      detached: branch === null,
      onDefaultBranch: await isDefaultBranch(repoRoot, branch),
      identity,
      operation,
      files: listed,
      truncated: listed.length < files.length,
      token: tokenFor(entries, oid),
    };
    return ok(view);
  } catch (error) {
    return answerFor(error);
  }
}

async function readSide({ repoRoot, contained }: Where, relPath: string, staged: boolean): Promise<Answer> {
  const entry = contained(relPath) ? (await changedFiles(repoRoot)).find((file) => file.path === relPath) : null;
  if (!entry) return refuse(403, "outside", "That file isn't one of this repository's changes.");
  const names = entry.renamedFrom ? [entry.renamedFrom, relPath] : [relPath];
  if (names.some(isEnvFileName)) return ok({ diff: `${ENV_FILE_DIFF_PLACEHOLDER}\n`, truncated: false });
  let diff: string;
  if (staged) {
    ({ stdout: diff } = await gitDiff(repoRoot, [...PATCH_DIFF_ARGS, "--cached", "-M", "--", ...names]));
  } else if (entry.unstaged !== "untracked") {
    ({ stdout: diff } = await gitDiff(repoRoot, [...PATCH_DIFF_ARGS, "-M", "--", ...names]));
  } else {
    // --no-index exits 1 when the files differ.
    diff = await gitDiff(repoRoot, [...PATCH_DIFF_ARGS, "--no-index", "--", os.devNull, relPath]).then(
      ({ stdout }) => stdout,
      (error: { code?: number; stdout?: string }) => {
        if (error.code === 1 && typeof error.stdout === "string") return error.stdout;
        throw error;
      },
    );
  }
  return ok({ diff: diff.slice(0, DIFF_CAP_CHARS), truncated: diff.length > DIFF_CAP_CHARS });
}

// ── Writing ─────────────────────────────────────────────────────────────────

export async function changeStaged(where: Where, action: StagedAction, body: Record<string, unknown>): Promise<Answer> {
  return withRepositoryMutation(where.repoRoot, async () => {
    try {
      const outside = await chatGitScope({ ...where, surface: "file-write" });
      if (action === "commit-staged") return await commitStaged(where.repoRoot, outside, body);
      if (action === "name-branch") return await nameBranch(where.repoRoot, body);
      return await moveFiles(where, outside, action === "stage", body.paths);
    } catch (error) {
      return answerFor(error);
    }
  });
}

async function moveFiles(
  { repoRoot, contained }: Where,
  outside: (relPath: string) => Promise<boolean>,
  staging: boolean,
  raw: unknown,
): Promise<Answer> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PATHS || raw.some((entry) => typeof entry !== "string")) {
    return refuse(400, "failed", `Name between 1 and ${MAX_PATHS} files.`);
  }
  const wanted = [...new Set(raw as string[])];
  if (!wanted.every(contained)) return refuse(403, "outside", "That path is outside this repository.");
  const byPath = new Map((await changedFiles(repoRoot)).map((file) => [file.path, file]));
  const paths: string[] = [];
  for (const wantedPath of wanted) {
    const file = byPath.get(wantedPath);
    if (!file || !(staging ? file.unstaged : file.staged)) {
      return refuse(409, "changed", `${wantedPath} has changed since the list was read, so nothing was ${staging ? "staged" : "unstaged"}.`, { stale: true });
    }
    if (staging && file.conflicted) {
      return refuse(409, "conflict", `${wantedPath} still has a conflict. Resolve it, then mark it resolved with git add in a terminal.`);
    }
    if (staging && wantedPath.endsWith("/")) {
      return refuse(409, "nested-repo", `${wantedPath} is a repository of its own. Commit its files from there.`);
    }
    if (staging && (await outside(wantedPath))) {
      return refuse(403, "outside", `${wantedPath} is outside this chat's project folder.`);
    }
    // A rename is both its names, whichever side it's on.
    paths.push(wantedPath, ...(file.renamedFrom && (staging ? !file.staged || file.staged === "renamed" : true) ? [file.renamedFrom] : []));
  }
  const args = staging ? ["add", "-A"] : ["reset", "-q"];
  await git(repoRoot, ["--literal-pathspecs", ...args, ...pathsOnStdin], { input: paths.join("\0") });
  return ok();
}

/** A branch for a detached HEAD, right where it is: nothing in the index or
 *  the folder moves. */
async function nameBranch(repoRoot: string, body: Record<string, unknown>): Promise<Answer> {
  const name = typeof body.branch === "string" ? body.branch.trim() : "";
  // `@{-1}` and the like expand to another name, so only an unchanged echo passes.
  if (!name || name.startsWith("-") || (await line(repoRoot, ["check-ref-format", "--branch", name])) !== name) {
    return refuse(400, "branch-name", "Git doesn't accept that as a branch name. Use letters, numbers, dashes and slashes, without spaces.");
  }
  if (await headBranch(repoRoot)) return refuse(409, "not-detached", "You're on a branch already.", { stale: true });
  if (await line(repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])) {
    return refuse(409, "branch-exists", `There is already a branch called ${name}. Choose another name.`);
  }
  await git(repoRoot, ["switch", "-q", "-c", name]);
  return ok({ branch: name });
}

function commitTimeoutMs(): number {
  return Number(process.env.COVEN_CAVE_GIT_LONG_TIMEOUT_MS) || 120_000;
}

async function commitStaged(
  repoRoot: string,
  outside: (relPath: string) => Promise<boolean>,
  body: Record<string, unknown>,
): Promise<Answer> {
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_CHARS) {
    return refuse(400, "message", message ? "That message is too long." : "Write a message for the commit.");
  }
  // Always against what was confirmed, never "whatever is staged now".
  const { token, expectedBranch } = body;
  if (typeof token !== "string" || (typeof expectedBranch !== "string" && expectedBranch !== null)) {
    return refuse(400, "failed", "This commit didn't say what was reviewed. Check again, then commit.");
  }

  const operation = await pausedOperation(repoRoot);
  if (operation) {
    return refuse(409, "operation", `A ${operation.name} is part-way through here. Finish it or stop it in a terminal, then commit.`, { operation });
  }
  const files = await changedFiles(repoRoot);
  const conflicts = files.filter((file) => file.conflicted).map((file) => file.path);
  if (conflicts.length > 0) {
    return refuse(409, "conflict", `${few(conflicts)} still ${conflicts.length === 1 ? "has a conflict" : "have conflicts"}. Resolve ${conflicts.length === 1 ? "it" : "them"} first.`);
  }
  const branch = await headBranch(repoRoot);
  if (branch !== expectedBranch) {
    return refuse(409, "changed", `You're now on ${branch ?? "no branch"}, not ${expectedBranch ?? "no branch"}, so nothing was committed.`, { stale: true });
  }
  if (!branch) return refuse(409, "detached", "You aren't on a branch, so a commit here would be easy to lose. Name a branch for it first.");

  // From a private copy of the index: what another process stages while the
  // hooks run can't join, and what is checked here is what is committed.
  const index = await createPrivateIndex(repoRoot);
  try {
    const oid = await headOid(repoRoot);
    const confirmed = await stagedEntries(repoRoot, null, index.env);
    if (tokenFor(confirmed, oid) !== token) {
      return refuse(409, "changed", token.endsWith(`.${oid ?? "none"}`)
        ? "The staged files changed since you opened this, so nothing was committed."
        : `Another commit landed on ${branch} since you opened this, so nothing was committed.`, { stale: true });
    }
    if (confirmed.size === 0) return refuse(409, "nothing-staged", "Nothing is staged, so there is nothing to commit.");
    const strays: string[] = [];
    for (const file of confirmed.keys()) if (await outside(file)) strays.push(file);
    if (strays.length > 0) {
      return refuse(403, "outside", `${few(strays)} ${strays.length === 1 ? "is" : "are"} outside this chat's project folder. Unstage ${strays.length === 1 ? "it" : "them"} to commit the rest.`);
    }
    if (!(await hasIdentity(repoRoot))) {
      return refuse(409, "identity", "Git doesn't know who is committing. Set your name and email once, then commit.");
    }

    const start: CommitStart = { branch, oid, index: null };
    let warning: string | undefined;
    try {
      await gitWithHooks(repoRoot, ["commit", "-m", message], {
        env: { ...scrubSidecarInternalEnv({ ...process.env }), ...index.env },
        timeoutMs: commitTimeoutMs(),
        maxBuffer: MAX_GIT_BUFFER,
      });
    } catch (error) {
      const overTime = (error as Partial<GitRunError>).killed === true;
      if (!(await deskCommitLanded(repoRoot, start, { indexEnv: index.env, message }))) {
        return await commitFailure(repoRoot, error, overTime);
      }
      warning = overTime ? "It was committed, but a hook that runs afterwards didn't finish in time." : `It was committed, but git also said: ${saidBy(error)}`;
    }

    const { stdout: named } = await git(repoRoot, ["diff-tree", "--root", "--no-commit-id", "--no-renames", "--name-only", "-r", "-z", "HEAD"]);
    const committed = named.split("\0").filter(Boolean);
    await settleIndex(repoRoot, oid, confirmed, committed).catch(() => {});
    const added = committed.filter((file) => !confirmed.has(file));
    if (added.length > 0) warning = [warning, `A commit hook also committed ${few(added)}.`].filter(Boolean).join(" ");
    return ok({
      branch,
      sha: await line(repoRoot, ["rev-parse", "--short", "HEAD"]),
      headOid: await headOid(repoRoot),
      files: committed,
      ...(warning ? { warning } : {}),
    });
  } finally {
    index.dispose();
  }
}

/** The real index takes on what a hook restaged. A file someone else staged
 *  differently while the hooks ran keeps their version. */
async function settleIndex(repoRoot: string, oid: string | null, confirmed: Map<string, string>, committed: string[]): Promise<void> {
  const base = oid ?? (await git(repoRoot, ["hash-object", "-t", "tree", "--stdin"])).stdout.trim();
  const now = await stagedEntries(repoRoot, base);
  const ours = committed.filter((file) => now.get(file) === confirmed.get(file));
  if (ours.length > 0) await git(repoRoot, ["--literal-pathspecs", "reset", "-q", ...pathsOnStdin], { input: ours.join("\0") });
}

const COMMIT_HOOKS = ["pre-commit", "prepare-commit-msg", "commit-msg"];

async function commitFailure(repoRoot: string, error: unknown, overTime: boolean): Promise<Answer> {
  const kept = "Nothing was committed, and your files are still staged.";
  const detail = saidBy(error);
  if (overTime) {
    return refuse(504, "timeout", `The commit didn't finish within ${commitTimeoutMs() / 1000} seconds; a commit hook may be slow. ${kept}`, { detail });
  }
  if (/failed to write commit object|gpg failed to sign/i.test(detail)) {
    return refuse(422, "signing", `Git couldn't sign the commit. ${kept}`, { detail });
  }
  if (/cannot lock ref|index\.lock/i.test(detail)) return answerFor(error);
  const hooks = await line(repoRoot, ["rev-parse", "--git-path", "hooks"]);
  const ran = hooks !== null && COMMIT_HOOKS.some((name) => {
    try {
      fs.accessSync(path.resolve(/* turbopackIgnore: true */ repoRoot, hooks, name), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  return ran
    ? refuse(422, "hook", `A commit hook in this repository refused it. ${kept}`, { detail })
    : refuse(500, "failed", `Git refused the commit. ${kept}`, { detail });
}
