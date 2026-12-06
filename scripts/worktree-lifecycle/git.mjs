import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";

const UNSAFE_ENV = new Set([
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_GRAFT_FILE", "GIT_SHALLOW_FILE", "GIT_REPLACE_REF_BASE",
  "GIT_NAMESPACE", "GIT_QUARANTINE_PATH", "GIT_EXEC_PATH", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_PROXY_COMMAND",
  "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
]);

export function proofGitOptions() {
  for (const key of UNSAFE_ENV) if (Object.hasOwn(process.env, key)) refuse("unsafe-git-environment", `Unsafe Git environment entry: ${key}.`);
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" };
  for (const key of Object.keys(env)) if (key === "GIT_CONFIG" || key.startsWith("GIT_CONFIG_")) delete env[key];
  return { env, failOnStderr: true };
}

export class LifecycleRefusal extends Error {
  constructor(code, message, nextAction) {
    super(message);
    this.code = code;
    this.nextAction = nextAction;
  }
}

export function refuse(code, message, nextAction = "Inspect the named blocker and retry after it is resolved.") {
  throw new LifecycleRefusal(code, message, nextAction);
}

export function git(root, args, options = {}) {
  const safe = proofGitOptions();
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeout ?? 30_000,
    env: { ...safe.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  if (result.status !== 0 || result.error) {
    if (options.optional && !result.error && result.status === 1) return null;
    // Git stderr can contain remote URLs or credential-helper diagnostics.
    refuse("git-probe-failed", `Git ${args[0]} failed${result.error?.code ? ` (${result.error.code})` : ""}.`, "Run the scoped Git probe in this checkout and resolve its failure before retrying.");
  }
  if (options.failOnStderr && result.stderr) refuse("git-probe-warning", "Git returned warnings during a required proof; preserve the candidate.");
  return result.stdout;
}

export function oneLine(output) {
  if (typeof output !== "string" || !output.endsWith("\n")) refuse("malformed-git-output", "Git did not return a complete record.");
  return output.slice(0, -1);
}

export function ownershipTerms(scope, candidate) {
  const terms = [candidate.branch, candidate.path];
  if (scope.primary) {
    const relative = path.relative(scope.primary, candidate.path);
    if (relative && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) terms.push(relative.split(path.sep).join("/"));
  }
  return [...new Set(terms)];
}

export function repository(root, options = {}) {
  root = realpathSync(root);
  if (oneLine(git(root, ["rev-parse", "--is-bare-repository"], options)) !== "false") refuse("bare-repository", "A working checkout is required.");
  const commonDir = realpathSync(oneLine(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], options)));
  const current = realpathSync(oneLine(git(root, ["rev-parse", "--show-toplevel"], options)));
  return { current, commonDir };
}

export function inventory(root, options = {}) {
  const repo = repository(root, options);
  const raw = git(root, ["worktree", "list", "--porcelain", "-z"], options);
  if (!raw.endsWith("\0\0")) refuse("incomplete-worktrees", "Git worktree inventory is incomplete.");
  const worktrees = raw.slice(0, -2).split("\0\0").map((record, index) => {
    const fields = record.split("\0");
    if (!fields[0].startsWith("worktree ")) refuse("malformed-worktree", "Git worktree path is missing.");
    const item = { path: fields[0].slice(9), primary: index === 0, detached: false, locked: null, prunable: null };
    for (const field of fields.slice(1)) {
      if (field.startsWith("HEAD ")) item.head = field.slice(5);
      else if (field.startsWith("branch ")) item.branch = field.slice(7);
      else if (field === "detached") item.detached = true;
      else if (field === "locked" || field.startsWith("locked ")) item.locked = field.slice(7);
      else if (field === "prunable" || field.startsWith("prunable ")) item.prunable = field.slice(9);
      else if (field !== "bare") refuse("unknown-worktree-field", "Git returned an unsupported worktree field.");
    }
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(item.head ?? "")) refuse("malformed-worktree-head", "Git worktree HEAD is invalid.");
    return item;
  });
  const refs = git(root, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", "refs/heads"], options)
    .split("\n").filter(Boolean).map(record => {
      const [ref, head, symbolicTarget] = record.split("\0");
      return { ref, head, symbolicTarget: symbolicTarget || null };
    });
  return { ...repo, primary: worktrees[0].path, worktrees, refs };
}
