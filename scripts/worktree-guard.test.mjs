// Tests for the destructive-op PreToolUse hook (scripts/worktree-guard.mjs).
// The hook must BLOCK (exit 2) destruction of dirty/unpushed worktrees, deletion
// of branches whose tip exists on no remote, and remote-branch deletion while a
// PR is still open — and pass EVERYTHING else silently (exit 0), including husk
// GC, clean+pushed cleanup, paths inside a worktree, the bypass token, and any
// garbage input. A guard bug must never brick Bash.

import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import {
  STRICT_GIT_LOCAL_TIMEOUT_MS,
  STRICT_GIT_NETWORK_TIMEOUT_MS,
  STRICT_RETENTION_TIMEOUT_MS,
  createStrictRetentionDeadline,
  strictGitTimeoutMs,
  strictTimeoutWithinDeadline,
} from "./worktree-guard-timeouts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "worktree-guard.mjs");
const isWin = process.platform === "win32";
// `which` does not exist on native Windows; `where` is its equivalent
// (cave-1wus5). Take only the first match so multiple `where` hits cannot
// smuggle a newline into the git path.
const realGit = execFileSync(isWin ? "where" : "which", ["git"], { encoding: "utf8" })
  .trim()
  .split(/\r?\n/, 1)[0];
const BYPASS = "WT_GUARD_BYPASS=1";
const STRICT_GIT_ENV_KEYS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_GRAFT_FILE",
  "GIT_SHALLOW_FILE",
  "GIT_REPLACE_REF_BASE",
  "GIT_NAMESPACE",
  "GIT_QUARANTINE_PATH",
  "GIT_EXEC_PATH",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_PAGER",
  "GIT_LITERAL_PATHSPECS",
  "GIT_GLOB_PATHSPECS",
  "GIT_NOGLOB_PATHSPECS",
  "GIT_ICASE_PATHSPECS",
];

await test("the POSIX-only live-cwd probe fails closed on Windows (cave-1wus5)", () => {
  const source = readFileSync(script, "utf8");
  assert.match(
    source,
    /process\.platform === "win32" && testLsof === "lsof"/,
    "a Windows run without a test-mode probe must refuse before spawning lsof",
  );
  assert.match(
    source,
    /live-worktree detection needs lsof, which Windows does not provide/,
    "the refusal names the missing tool instead of degrading silently",
  );
  const suite = readFileSync(new URL("./worktree-guard.test.mjs", import.meta.url), "utf8");
  assert.match(
    suite,
    /isWin \? "where" : "which"/,
    "the suite resolves git with where on Windows and which on POSIX",
  );
});

await test("strict Git network probes have release-safe bounded timeouts", () => {
  assert.equal(STRICT_GIT_LOCAL_TIMEOUT_MS, 10_000);
  assert.equal(STRICT_GIT_NETWORK_TIMEOUT_MS, 60_000);
  assert.equal(STRICT_RETENTION_TIMEOUT_MS, 60_000);
  assert.equal(strictGitTimeoutMs(["status", "--porcelain"]), STRICT_GIT_LOCAL_TIMEOUT_MS);
  assert.equal(
    strictGitTimeoutMs(["-C", "/tmp/example", "fetch", "--quiet", "origin"]),
    STRICT_GIT_NETWORK_TIMEOUT_MS,
  );
  assert.equal(
    strictGitTimeoutMs(["-C", "/tmp/example", "ls-remote", "origin", "HEAD"]),
    STRICT_GIT_NETWORK_TIMEOUT_MS,
  );
  assert.equal(
    strictGitTimeoutMs(["-c", "core.fileMode=true", "-C", "/tmp/example", "fetch", "origin"]),
    STRICT_GIT_NETWORK_TIMEOUT_MS,
  );
  assert.equal(
    strictGitTimeoutMs(["-c", "status.showUntrackedFiles=all", "status", "--porcelain"]),
    STRICT_GIT_LOCAL_TIMEOUT_MS,
  );
  assert.throws(() => strictGitTimeoutMs(["-C"]), /requires a directory/);
  assert.throws(() => strictGitTimeoutMs(["-c"]), /requires key=value/);
  assert.throws(() => strictGitTimeoutMs(["-c", "core.fileMode"]), /requires key=value/);
  assert.throws(() => strictGitTimeoutMs(["-c", "core.fileMode=true"]), /command is required/);

  let now = 1_000;
  const deadline = createStrictRetentionDeadline({ timeoutMs: 250, now: () => now });
  assert.equal(strictGitTimeoutMs(["ls-remote", "origin"], deadline), 250);
  now = 1_249.2;
  assert.equal(strictTimeoutWithinDeadline(10_000, deadline), 1);
  now = 1_250;
  assert.throws(
    () => strictGitTimeoutMs(["fetch", "origin"], deadline),
    /aggregate deadline exhausted/,
  );
});

function runHook(command, cwd, extraEnv = {}) {
  const payload = JSON.stringify({ session_id: "test", cwd, tool_name: "Bash", tool_input: { command } });
  return spawnSync("node", [script], {
    input: payload,
    cwd,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, ...extraEnv },
  });
}

function runStrict(args, cwd, extraEnv = {}) {
  const env = { ...process.env };
  delete env.WT_GUARD_TEST_MODE;
  delete env.WT_GUARD_TEST_LSOF_BIN;
  for (const key of STRICT_GIT_ENV_KEYS) delete env[key];
  for (const key of Object.keys(env)) {
    if (/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key)) delete env[key];
  }
  return spawnSync("node", [script, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...env, ...extraEnv },
  });
}

function lsofStub(output = "p4242\ncidle\nfcwd\nn/\n", status = 0, errorOutput = "", name = "lsof-stub") {
  const bin = mkdtempSync(path.join(tmpdir(), "wt-guard-lsof-"));
  const executable = path.join(bin, name);
  if (!isWin) {
    // A shell starts several times faster than Node, and every strict run needs one.
    writeFileSync(path.join(bin, "stdout"), output);
    writeFileSync(path.join(bin, "stderr"), errorOutput);
    writeFileSync(executable, `#!/bin/sh\n/bin/cat '${bin}/stdout'\n/bin/cat '${bin}/stderr' >&2\nexit ${status}\n`);
    chmodSync(executable, 0o755);
    return executable;
  }
  writeFileSync(
    executable,
    `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(output)});\nprocess.stderr.write(${JSON.stringify(errorOutput)});\nprocess.exit(${status});\n`,
  );
  chmodSync(executable, 0o755);
  return executable;
}

function strictArgs(wt, head) {
  return ["--strict-worktree-remove", wt, "--expected-head", head];
}

function strictGithubPrArgs(wt, head, number = "4214") {
  return [
    ...strictArgs(wt, head),
    "--retained-by-github-pr",
    "origin",
    "OpenCoven/coven-cave",
    number,
    "--expected-base",
    "main",
  ];
}

function strictRemoteBranchArgs(wt, head, ref, oid) {
  return [
    ...strictArgs(wt, head),
    "--retained-by-remote-branch",
    "origin",
    ref,
    "--expected-remote-oid",
    oid,
  ];
}

function strictRemoteTagArgs(wt, head, ref, oid) {
  return [
    ...strictArgs(wt, head),
    "--retained-by-remote-tag", "origin", ref, "--expected-remote-oid", oid,
  ];
}

function strictEnv(executable = lsofStub()) {
  return { WT_GUARD_TEST_MODE: "1", WT_GUARD_TEST_LSOF_BIN: executable };
}

function gitWrapper(options = {}) {
  const bin = mkdtempSync(path.join(tmpdir(), "wt-guard-git-"));
  const executable = path.join(bin, "git");
  const stateFile = path.join(bin, "state");
  // Only these subcommands are ever changed or logged, unless every call is
  // logged. The rest go straight to Git, without starting Node in between.
  const passThrough = !isWin && !options.callLog;
  const wrapper = passThrough ? path.join(bin, "wrapper.cjs") : executable;
  if (passThrough) {
    writeFileSync(executable, `#!/bin/sh
for arg in "$@"; do
  case "$arg" in ls-remote|fetch|get-url|merge-base) exec node '${wrapper}' "$@" ;; esac
done
exec '${realGit}' "$@"
`);
    chmodSync(executable, 0o755);
  }
  writeFileSync(
    wrapper,
    `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const options = ${JSON.stringify(options)};
const args = process.argv.slice(2);
const isLsRemote = args.includes("ls-remote");
const isFetch = args.includes("fetch");
if (options.callLog) {
  appendFileSync(options.callLog, JSON.stringify(args) + "\\n");
}
if (isFetch && options.fetchLog) {
  appendFileSync(options.fetchLog, JSON.stringify(args) + "\\n");
}
if (isFetch && options.interruptFetch) {
  const { join } = require("node:path");
  const objects = process.env.GIT_OBJECT_DIRECTORY || options.sharedObjects;
  const partial = join(objects, "pack", "tmp_pack_probe");
  require("node:fs").mkdirSync(join(objects, "pack"), { recursive: true });
  writeFileSync(partial, "partial pack");
  writeFileSync(options.interruptFetch, partial);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  process.exit(1);
}
if (options.remoteUrl && args.includes("remote") && args.includes("get-url")) {
  process.stdout.write(options.remoteUrl + "\\n");
  process.exit(0);
}
if (isLsRemote && options.lsRemoteOutput !== undefined) {
  process.stdout.write(options.lsRemoteOutput);
  process.exit(0);
}
if (args.includes("merge-base") && args.includes("--is-ancestor") && options.mergeBaseStatus !== undefined) {
  process.exit(options.mergeBaseStatus);
}
const result = spawnSync(${JSON.stringify(realGit)}, args, { encoding: "utf8", env: process.env });
if (result.error) throw result.error;
if (isLsRemote && options.driftRef) {
  const count = existsSync(${JSON.stringify(stateFile)}) ? Number(readFileSync(${JSON.stringify(stateFile)}, "utf8")) : 0;
  writeFileSync(${JSON.stringify(stateFile)}, String(count + 1));
  if (count >= 1) {
    const lines = result.stdout.split("\\n").map((line) =>
      line.endsWith("\\t" + options.driftRef) ? options.driftOid + "\\t" + options.driftRef : line
    );
    result.stdout = lines.join("\\n");
  }
}
process.stdout.write(result.stdout || "");
process.stderr.write(result.stderr || "");
process.exit(Number.isInteger(result.status) ? result.status : 127);
`,
  );
  chmodSync(wrapper, 0o755);
  return `${bin}${path.delimiter}${process.env.PATH}`;
}

// The advisory gh 2.106+ prints to stderr when it detects an agent (#6584).
const GH_AGENT_MARKERS = [
  "CLAUDECODE",
  "AI_AGENT",
  "CODEX_CI",
  "CODEX_THREAD_ID",
  "ANTIGRAVITY_AGENT",
  "GEMINI_CLI",
  "CURSOR_AGENT",
  "OPENCODE",
  "AUGMENT_AGENT",
  "COPILOT_CLI",
];
const GH_AGENT_HINT =
  "hint: if you need to wait for this pull request to be reviewed, merged, or closed before continuing, use this instead of polling:\n" +
  "    gh event listen --resource https://github.com/OpenCoven/coven-cave/pull/4214 --event com.github.pull_request.state.changed.v1\n";

function ghWrapper(payload, { status = 0, stderr = "", agentHint = false, tailPath = process.env.PATH } = {}) {
  const bin = mkdtempSync(path.join(tmpdir(), "wt-guard-gh-"));
  const executable = path.join(bin, "gh");
  writeFileSync(path.join(bin, "fixture.json"), JSON.stringify({
    payloads: Array.isArray(payload) ? payload : [payload],
    status,
    stderr,
    agentHint,
    agentMarkers: GH_AGENT_MARKERS,
    hint: GH_AGENT_HINT,
  }));
  writeFileSync(
    executable,
    `#!/usr/bin/env node\nconst { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { payloads, status, stderr, agentHint, agentMarkers, hint } = JSON.parse(readFileSync(join(__dirname, "fixture.json"), "utf8"));
const stateFile = join(__dirname, "state");
const count = existsSync(stateFile) ? Number(readFileSync(stateFile, "utf8")) : 0;
writeFileSync(stateFile, String(count + 1));
process.stdout.write(payloads[Math.min(count, payloads.length - 1)]);
process.stderr.write(stderr);
if (agentHint && agentMarkers.some((key) => process.env[key])) process.stderr.write(hint);
process.exit(status);
`,
  );
  chmodSync(executable, 0o755);
  return `${bin}${path.delimiter}${tailPath}`;
}

function mergedPrPayload(head, overrides = {}) {
  return JSON.stringify({
    number: 4214,
    state: "closed",
    merged: true,
    merged_at: "2026-08-02T04:40:45Z",
    merge_commit_sha: "a".repeat(head.length),
    head: { sha: head },
    base: { ref: "main", repo: { full_name: "OpenCoven/coven-cave" } },
    ...overrides,
  });
}

function fetchCalls(fetchLog) {
  const contents = readFileSync(fetchLog, "utf8");
  return contents ? contents.trimEnd().split("\n").map((line) => JSON.parse(line)) : [];
}

function sh(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const repoTemplates = new Map();

/** Git writes real paths, and Windows Git writes them with forward slashes. */
function pathSpellings(dir) {
  return [realpathSync(dir), dir].flatMap((spelling) => [
    spelling.replaceAll("\\", "\\\\"),
    spelling.replaceAll("\\", "/"),
    spelling,
  ]);
}

/** Copy `source` into a new temp directory, keeping file times so Git's index stays fresh. */
function copyToTemp(source, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cpSync(source, dir, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  return dir;
}

/**
 * A fresh copy of a repo that is built once. Building takes over a dozen Git
 * processes; a copy takes none. The copy shares nothing with the original:
 * the worktree links and the origin address are pointed at the copy.
 */
function repoWithWorktree({ push = false, dirty = false } = {}) {
  let template = repoTemplates.get(push);
  if (!template) repoTemplates.set(push, (template = buildRepoWithWorktree({ push })));
  const dir = copyToTemp(template.dir, "wt-guard-");
  const bare = copyToTemp(template.bare, "wt-guard-origin-");
  const wt = path.join(dir, ".worktrees", "feature-x");
  const moves = [[template.bare, bare], [template.dir, dir]].flatMap(([from, to]) => {
    const targets = pathSpellings(to);
    return pathSpellings(from).map((spelling, index) => [spelling, targets[index]]);
  });
  for (const file of [
    path.join(dir, ".git", "config"),
    path.join(dir, ".git", "worktrees", "feature-x", "gitdir"),
    path.join(wt, ".git"),
  ]) {
    const before = readFileSync(file, "utf8");
    const after = moves.reduce((text, [from, to]) => text.replaceAll(from, to), before);
    assert.notEqual(after, before, `fixture sanity: ${file} named the template`);
    writeFileSync(file, after);
  }
  if (dirty) writeFileSync(path.join(wt, "c.txt"), "uncommitted\n");
  return { dir, wt, bare };
}

/** A real repo with an initial commit, a bare "origin", and one worktree. */
function buildRepoWithWorktree({ push }) {
  const dir = mkdtempSync(path.join(tmpdir(), "wt-guard-"));
  sh("git", ["init", "-q", "-b", "main"], dir);
  sh("git", ["config", "user.email", "t@t"], dir);
  sh("git", ["config", "user.name", "t"], dir);
  sh("git", ["config", "commit.gpgsign", "false"], dir);
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  sh("git", ["add", "."], dir);
  sh("git", ["commit", "-q", "-m", "init"], dir);
  const bare = mkdtempSync(path.join(tmpdir(), "wt-guard-origin-"));
  // `-b main` so the bare origin's HEAD does not follow the host's
  // init.defaultBranch; this fixture pushes `main` and nothing else.
  sh("git", ["init", "-q", "-b", "main", "--bare", bare], bare);
  sh("git", ["remote", "add", "origin", bare], dir);
  sh("git", ["push", "-q", "-u", "origin", "main"], dir);
  const wt = path.join(dir, ".worktrees", "feature-x");
  sh("git", ["worktree", "add", "-q", "-b", "feature-x", wt], dir);
  writeFileSync(path.join(wt, "b.txt"), "b\n");
  sh("git", ["-C", wt, "add", "."], dir);
  sh("git", ["-C", wt, "commit", "-q", "-m", "wt work"], dir);
  if (push) sh("git", ["-C", wt, "push", "-q", "-u", "origin", "feature-x"], dir);
  return { dir, wt, bare };
}

/** Create many refs in one bare repo with a single Git process. */
function createRefs(bare, names, oid) {
  execFileSync("git", ["--git-dir", bare, "update-ref", "--stdin"], {
    input: names.map((name) => `create ${name} ${oid}\n`).join(""),
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/** A clean feature worktree whose HEAD is retained by a later remote main tip. */
function repoWithMergedWorktreeAndAdvancedMain() {
  const fixture = repoWithWorktree({ push: false });
  const initial = sh("git", ["-C", fixture.dir, "rev-parse", "main^{}"], fixture.dir).trim();
  const featureHead = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD^{}"], fixture.dir).trim();

  sh("git", ["-C", fixture.dir, "merge", "-q", "--ff-only", featureHead], fixture.dir);
  sh("git", ["-C", fixture.dir, "push", "-q", "origin", "main"], fixture.dir);
  writeFileSync(path.join(fixture.dir, "after-merge.txt"), "later remote main work\n");
  sh("git", ["-C", fixture.dir, "add", "after-merge.txt"], fixture.dir);
  sh("git", ["-C", fixture.dir, "commit", "-q", "-m", "advance main after feature merge"], fixture.dir);
  sh("git", ["-C", fixture.dir, "push", "-q", "origin", "main"], fixture.dir);
  const remoteMain = sh("git", ["-C", fixture.dir, "ls-remote", "--heads", "origin", "refs/heads/main"], fixture.dir)
    .split("\t", 1)[0];

  assert.equal(
    spawnSync("git", ["-C", fixture.dir, "merge-base", "--is-ancestor", featureHead, remoteMain]).status,
    0,
    "fixture sanity: feature HEAD is an ancestor of freshly advertised remote main",
  );
  assert.equal(
    sh("git", ["-C", fixture.dir, "ls-remote", "--heads", "origin", "refs/heads/feature-x"], fixture.dir),
    "",
    "fixture sanity: no same-named remote feature ref exists",
  );

  // Keep the tracking ref deliberately stale: the strict guard must prove
  // retention from the fresh advertisement without updating local refs.
  sh("git", ["-C", fixture.dir, "update-ref", "refs/remotes/origin/main", initial], fixture.dir);
  const gitCommonDir = path.resolve(
    fixture.dir,
    sh("git", ["-C", fixture.dir, "rev-parse", "--git-common-dir"], fixture.dir).trim(),
  );
  const fetchHeadPath = path.join(gitCommonDir, "FETCH_HEAD");
  writeFileSync(fetchHeadPath, "sentinel FETCH_HEAD content\n");

  return { ...fixture, featureHead, remoteMain, fetchHeadPath };
}

function repoWithTagRetainedWorktree({ annotated }) {
  const fixture = repoWithWorktree({ push: false });
  const featureHead = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD^{}"], fixture.dir).trim();
  writeFileSync(path.join(fixture.wt, "tagged-later.txt"), "later tag retention\n");
  sh("git", ["-C", fixture.wt, "add", "tagged-later.txt"], fixture.dir);
  sh("git", ["-C", fixture.wt, "commit", "-q", "-m", "later tag retention"], fixture.dir);
  const tagName = annotated ? "archive/annotated-later" : "archive/lightweight-later";
  const tagArgs = annotated
    ? ["-C", fixture.wt, "tag", "-a", tagName, "-m", "retained"]
    : ["-C", fixture.wt, "tag", tagName];
  sh("git", tagArgs, fixture.dir);
  sh("git", ["-C", fixture.wt, "push", "-q", "origin", `refs/tags/${tagName}`], fixture.dir);
  sh("git", ["-C", fixture.wt, "reset", "-q", "--hard", featureHead], fixture.dir);
  return { ...fixture, featureHead, tagName };
}

function gitMetadataSnapshot(dir) {
  const commonDir = sh("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], dir).trim();
  const fetchHead = path.join(commonDir, "FETCH_HEAD");
  return {
    refs: sh("git", ["-C", dir, "for-each-ref", "--format=%(refname)%00%(objectname)"], dir),
    fetchHeadExists: existsSync(fetchHead),
    fetchHead: existsSync(fetchHead) ? readFileSync(fetchHead, "utf8") : null,
  };
}

// ── 1. Removing a DIRTY worktree is blocked ────────────────────────────────────
{
  const { dir, wt } = repoWithWorktree({ push: true, dirty: true });
  for (const cmd of [`git worktree remove ${wt}`, `git worktree remove --force ${wt}`, `rm -rf ${wt}`]) {
    const res = runHook(cmd, dir);
    assert.equal(res.status, 2, `blocks: ${cmd}`);
    assert.match(res.stderr, /uncommitted change/, "explains the dirt");
    assert.match(res.stderr, /WT_GUARD_BYPASS=1/, "offers the deliberate-destruction bypass");
  }
}

// ── 2. Removing a clean worktree whose HEAD is unpushed is blocked ─────────────
{
  const { dir, wt } = repoWithWorktree({ push: false });
  const res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(res.status, 2, "blocks removal of an unpushed worktree");
  assert.match(res.stderr, /NO remote ref/, "explains the orphaned commits");
}

// ── 3. Clean + pushed worktree removal passes silently (normal cleanup) ───────
{
  const { dir, wt } = repoWithWorktree({ push: true });
  const res = runHook(`git worktree remove ${wt} && git branch -D feature-x`, dir);
  assert.equal(res.status, 0, "clean+pushed cleanup is frictionless");
  assert.equal(res.stdout.trim(), "", "and silent");
}

// ── 3b. Clean + pushed, but a process is still working IN it → blocked ────────
// The husk case named in the guard's own header: a session driving a worktree by
// absolute path (or running its test suite there) leaves `git status` clean and
// the branch pushed, so every earlier check waves the removal through while the
// work is still live.
if (!isWin) {
  const { dir, wt } = repoWithWorktree({ push: true });
  const child = execFileSync("node", ["-e", `
    const { spawn } = require("node:child_process");
    const p = spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { cwd: ${JSON.stringify(wt)}, detached: true, stdio: "ignore" });
    p.unref(); console.log(p.pid);
  `], { encoding: "utf8" }).trim();
  try {
    // Give the child a moment to land its cwd.
    execFileSync("node", ["-e", "setTimeout(()=>{}, 400)"]);
    const res = runHook(`git worktree remove ${wt}`, dir);
    assert.equal(res.status, 2, "blocks removal while a process is working inside the worktree");
    assert.match(res.stderr, /still working in it/, "names the live processes");
    // The bypass still wins — the guard advises, it does not imprison.
    const forced = runHook(`${BYPASS} git worktree remove ${wt}`, dir);
    assert.equal(forced.status, 0, "explicit bypass overrides the live-process block");
  } finally {
    try { process.kill(Number(child)); } catch { /* already gone */ }
  }
}

// ── 3c. The guard must not see its OWN probe as live work ────────────────────
// Cleaning up a worktree while standing in it is the single most common
// legitimate case. The guard's lsof child inherits that cwd and lsof reports
// itself, so the guard blocked its own caller with "1 process(es) are still
// working in it: pid <n> (lsof)" — every routine cleanup demanded a bypass,
// which is the one habit a destructive-op guard must never teach.
// ownAncestry() cannot cover this: lsof is a DESCENDANT of the guard, and it
// has already exited by the time any ps walk could classify it.
if (!isWin) {
  const { dir, wt } = repoWithWorktree({ push: true });
  const res = runHook(`git worktree remove ${wt}`, wt);
  // Report the guard's own reason on failure: asserting bare status turns any
  // platform difference into an unreadable "2 !== 0".
  const why = `guard said: ${JSON.stringify(res.stderr)}`;
  assert.doesNotMatch(res.stderr, /still working in it/, `the probe is never reported as live work — ${why}`);
  assert.doesNotMatch(res.stderr, /lsof/, `and is never named as an owner — ${why}`);
  assert.equal(res.status, 0, `cleanup from inside the worktree is not blocked — ${why}`);
}

// ── 3d. A tag ON A REMOTE is retention; a LOCAL-ONLY tag is not ──────────────
// Archiving a branch as a signed tag and pushing it preserves the OIDs more
// durably than a branch does — a tag is not auto-deleted on merge. The guard
// only consulted `branch -r --contains`, so on 2026-07-29 a worktree sweep that
// archived seven branches as pushed tags had to bypass the guard six times to
// clean them up. Six bypasses to delete provably-preserved work is how the
// bypass becomes a reflex.
// The local/remote distinction is the whole point: a local tag dies with the
// machine, so it must NOT count.
{
  const { dir, wt } = repoWithWorktree({ push: false });
  const tip = sh("git", ["-C", wt, "rev-parse", "HEAD"], dir).trim();

  // Local-only tag → still blocked.
  sh("git", ["-C", wt, "tag", "-a", "archive/local-only", "-m", "local", tip], dir);
  let res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(res.status, 2, "a LOCAL-only tag is not retention — still blocked");
  assert.match(res.stderr, /NO remote ref/, "and says so");
  res = runHook(`git branch -D feature-x`, wt);
  assert.equal(res.status, 2, "branch -D also blocked by a local-only tag");

  // Push the tag → now retained, both ops pass.
  sh("git", ["-C", wt, "push", "-q", "origin", "archive/local-only"], dir);
  res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(
    res.status,
    0,
    `a tag pushed to a remote IS retention — guard said: ${JSON.stringify(res.stderr)}`,
  );
  res = runHook(`git branch -D feature-x`, wt);
  assert.equal(
    res.status,
    0,
    `branch -D allowed once the tip is on a remote tag — guard said: ${JSON.stringify(res.stderr)}`,
  );
}

// ── 3e. A tag pushed WITHOUT a local tag is still retention (cave-bgxx4) ─────
// 3d creates the tag locally and then pushes it, so a local name always
// existed. `worktree-retention-push.mjs` does not work that way: it pushes
// `<sha>:refs/tags/<tag>` and creates NO local tag. So the retention this
// repository writes automatically was exactly the case the guard could not see
// — `for-each-ref refs/tags` found nothing, the helper returned early, and the
// ls-remote evidence was never consulted.
//
// The cost was a reflex: retiring a merged unit blocked with "exists on NO
// remote ref" while the tag sat on origin at that SHA, three times in one
// session (cave-kmrd3 / #5025, then cave-cgfx2). Each was cleared with
// `git fetch origin --tags`, which quietly reframes a guard defect as an
// operator chore — and a guard that cries wolf is how WT_GUARD_BYPASS becomes
// muscle memory.
{
  const { dir, wt } = repoWithWorktree({ push: false });
  const tip = sh("git", ["-C", wt, "rev-parse", "HEAD"], dir).trim();

  // No local tag anywhere — exactly what the retention hook leaves behind.
  let res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(res.status, 2, "unretained work is still blocked");

  // Push the commit straight to a tag ref, creating nothing locally.
  sh("git", ["-C", wt, "push", "-q", "origin", `${tip}:refs/tags/retention/feature-x-${tip.slice(0, 9)}`], dir);
  assert.equal(
    sh("git", ["-C", wt, "tag", "-l"], dir).trim(),
    "",
    "precondition: the fixture really has no local tag",
  );

  res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(
    res.status,
    0,
    `a tag pushed with no local counterpart IS retention — guard said: ${JSON.stringify(res.stderr)}`,
  );
  res = runHook(`git branch -D feature-x`, wt);
  assert.equal(
    res.status,
    0,
    `branch -D allowed too — guard said: ${JSON.stringify(res.stderr)}`,
  );
}

// ── 3d-ii. Unverifiable retention must read as NO retention ──────────────────
// The tag probe needs the network (git keeps no remote-tracking ref for tags).
// If that lookup fails, the guard must block: "cannot verify" is not "verified",
// and this probe gates deletion rather than a warning.
{
  const { dir, wt } = repoWithWorktree({ push: false });
  const tip = sh("git", ["-C", wt, "rev-parse", "HEAD"], dir).trim();
  sh("git", ["-C", wt, "tag", "-a", "archive/pushed", "-m", "a", tip], dir);
  sh("git", ["-C", wt, "push", "-q", "origin", "archive/pushed"], dir);
  assert.equal(runHook(`git worktree remove ${wt}`, dir).status, 0, "baseline: pushed tag allows removal");
  sh("git", ["-C", dir, "remote", "set-url", "origin", path.join(dir, "does-not-exist.git")], dir);
  const res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(res.status, 2, "an unreachable remote credits no tag — blocks instead of assuming");
  assert.match(res.stderr, /NO remote ref/);
}

// ── 3d-iii. A lightweight tag counts the same as an annotated one ─────────────
{
  const { dir, wt } = repoWithWorktree({ push: false });
  sh("git", ["-C", wt, "tag", "archive/lightweight"], dir);
  sh("git", ["-C", wt, "push", "-q", "origin", "archive/lightweight"], dir);
  const res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(res.status, 0, `lightweight tag is retention too — guard said: ${JSON.stringify(res.stderr)}`);
}

// ── 3d-iv. EVERY remote is probed, not just the first ────────────────────────
// A tag pushed to a second remote is exactly as durable as one on origin, so
// capping the scan would reintroduce the false block this helper removes. The
// scan is ordered with an early return, so the ordinary one-remote case still
// costs a single ls-remote; this pins that the cap is gone.
// Five extra remotes with the tag on the LAST one: this is the case an earlier
// draft got wrong by scanning only the first four, and a 2-remote fixture would
// not have caught it.
if (!isWin) {
  const { dir, wt } = repoWithWorktree({ push: false });
  let last = "";
  for (const n of ["r1", "r2", "r3", "r4", "r5"]) {
    last = mkdtempSync(path.join(tmpdir(), `wt-guard-${n}-`));
    sh("git", ["init", "-q", "-b", "main", "--bare", last], last);
    sh("git", ["-C", dir, "remote", "add", n, last], dir);
  }
  sh("git", ["-C", wt, "tag", "-a", "archive/last-remote", "-m", "a"], dir);
  sh("git", ["-C", wt, "push", "-q", "r5", "archive/last-remote"], dir);
  const res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(
    res.status,
    0,
    `a tag on the 6th remote is retention too — guard said: ${JSON.stringify(res.stderr)}`,
  );
}

// ── 3e. The block message must teach the archive route ───────────────────────
{
  const { dir, wt } = repoWithWorktree({ push: false });
  const res = runHook(`git branch -D feature-x`, wt);
  assert.equal(res.status, 2, "unpushed tip is blocked");
  assert.match(res.stderr, /git tag/, "offers archiving as a tag, not only pushing the branch");
}

// ── 4. Husk dirs (no .git link) and paths INSIDE a worktree pass ───────────────
{
  const { dir } = repoWithWorktree({ push: true });
  const husk = path.join(dir, ".worktrees", "old-husk");
  mkdirSync(husk, { recursive: true });
  writeFileSync(path.join(husk, "tsconfig.tsbuildinfo"), "x");
  assert.equal(runHook(`rm -rf ${husk}`, dir).status, 0, "husk GC is not blocked");
  assert.equal(
    runHook(`rm -rf ${path.join(dir, ".worktrees", "feature-x", "node_modules")}`, dir).status,
    0,
    "deleting inside a worktree is the owner's business",
  );
}

// ── 5. rm -rf of the whole .worktrees container is blocked when work is live ──
{
  const { dir } = repoWithWorktree({ push: true, dirty: true });
  const res = runHook(`rm -rf ${path.join(dir, ".worktrees")}`, dir);
  assert.equal(res.status, 2, "wiping every worktree at once is blocked while one is dirty");
  assert.match(res.stderr, /wipes every worktree/);
}

// ── 6. branch -D with an unpushed tip is blocked; pushed tip passes ────────────
{
  const { dir, wt } = repoWithWorktree({ push: false });
  sh("git", ["worktree", "remove", "--force", wt], dir); // free the branch (bypass not needed: raw git)
  const blocked = runHook("git branch -D feature-x", dir);
  assert.equal(blocked.status, 2, "unpushed branch deletion is blocked");
  assert.match(blocked.stderr, /orphan unpushed commits/);
  sh("git", ["push", "-q", "origin", "feature-x"], dir);
  assert.equal(runHook("git branch -D feature-x", dir).status, 0, "pushed branch deletion passes");
}

// ── 7. Remote-branch deletion is blocked while a PR is still open (stub gh) ────
if (!isWin) {
  const { dir } = repoWithWorktree({ push: true });
  const bin = mkdtempSync(path.join(tmpdir(), "wt-guard-bin-"));
  const mkGh = (json) => {
    writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho '${json}'\n`);
    chmodSync(path.join(bin, "gh"), 0o755);
  };
  mkGh('[{"number":2286}]');
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  for (const cmd of ["git push origin --delete feature-x", "git push origin :feature-x"]) {
    const res = runHook(cmd, dir, env);
    assert.equal(res.status, 2, `blocks: ${cmd}`);
    assert.match(res.stderr, /still-open PR #2286/, "names the PR it would close");
  }
  mkGh("[]");
  assert.equal(runHook("git push origin --delete feature-x", dir, env).status, 0, "no open PR → passes");
}

// ── 8. The bypass token allows deliberate destruction, and is RECORDED ────────
// cave-boor8: a worktree with 3 uncommitted files was destroyed and the
// post-mortem could not tell a deliberate override from a hole in the guard,
// because the bypass path left no trace whatsoever.
{
  const { dir, wt } = repoWithWorktree({ push: false, dirty: true });
  mkdirSync(path.join(dir, ".claude"), { recursive: true });
  const res = runHook(`WT_GUARD_BYPASS=1 git worktree remove --force ${wt}`, dir);
  assert.equal(res.status, 0, "bypass token is honored");

  const log = path.join(dir, ".claude", "worktree-guard-bypass.log");
  assert.ok(existsSync(log), "an honored bypass is recorded");
  const entry = JSON.parse(readFileSync(log, "utf8").trim().split("\n").pop());
  assert.match(entry.command, /worktree remove/, "the record names the command that was let through");
  assert.equal(entry.session, "test", "and the session that ran it");
  assert.equal(entry.verdict, "bypass", "and that it was a deliberate override");
  assert.ok(Date.parse(entry.at) > 0, "and when");

  // A second bypass appends rather than truncating — the log is a history.
  runHook(`WT_GUARD_BYPASS=1 rm -rf ${wt}`, dir);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 2, "bypasses accumulate");
}

// ── 8c. BLOCKS are recorded too — absence of any entry is itself evidence ──────
// cave-boor8's second half: a block entry followed by the worktree's
// disappearance names an actor that retried outside the hook; no entry at all
// means the destruction never routed through Bash. Both readings need blocks
// in the log, not just bypasses.
{
  const { dir, wt } = repoWithWorktree({ push: true, dirty: true });
  mkdirSync(path.join(dir, ".claude"), { recursive: true });
  const res = runHook(`git worktree remove ${wt}`, dir);
  assert.equal(res.status, 2, "still blocks");

  const log = path.join(dir, ".claude", "worktree-guard-bypass.log");
  assert.ok(existsSync(log), "the refusal is recorded");
  const entry = JSON.parse(readFileSync(log, "utf8").trim().split("\n").pop());
  assert.equal(entry.verdict, "block", "as a block, distinct from a bypass");
  assert.match(entry.command, /worktree remove/, "naming the refused command");
  assert.match(entry.reason, /uncommitted change/, "and why it was refused");
}

// ── 8b. A missing .claude dir must not brick the command ──────────────────────
{
  const { dir, wt } = repoWithWorktree({ push: false, dirty: true });
  // no .claude/ here — appendFileSync will throw and must be swallowed
  assert.equal(
    runHook(`WT_GUARD_BYPASS=1 git worktree remove --force ${wt}`, dir).status,
    0,
    "a logging failure never blocks a command",
  );
}

// ── 8c. `cd` and `git -C` no longer hide a removal from the guard ─────────────
// The gap that let cave-boor8 happen: relative targets were resolved against the
// HOOK's cwd, so these forms stat'd a nonexistent path and were waved through.
{
  const { dir } = repoWithWorktree({ push: true, dirty: true });
  const cases = [
    ["cd .worktrees && git worktree remove feature-x", "cd moves the resolution base"],
    [`git -C ${dir} worktree remove .worktrees/feature-x`, "-C moves the resolution base"],
    ["cd .worktrees && rm -rf feature-x", "cd applies to rm too"],
  ];
  for (const [cmd, why] of cases) {
    const res = runHook(cmd, dir);
    assert.equal(res.status, 2, `blocks (${why}): ${cmd}`);
    assert.match(res.stderr, /uncommitted change/, "and says why");
  }
  // A cd that walks somewhere unrelated must not create false positives.
  assert.equal(
    runHook("cd /tmp && rm -rf feature-x", dir).status,
    0,
    "an unrelated path outside .worktrees still passes",
  );
}

// ── 8d. Moving a live worktree strands it just as badly as deleting it ────────
{
  const { dir, wt } = repoWithWorktree({ push: true, dirty: true });
  const res = runHook(`mv ${wt} /tmp/parked-worktree`, dir);
  assert.equal(res.status, 2, "moving a live worktree root is blocked");
  assert.match(res.stderr, /strand a live worktree/, "explains that git still points at the old path");

  // Moving something INSIDE a worktree, or a husk, is nobody else's business.
  assert.equal(
    runHook(`mv ${path.join(wt, "c.txt")} /tmp/c.txt`, dir).status,
    0,
    "moving a file inside a worktree passes",
  );
}

// ── 8e. Moving the whole container must scan every child ─────────────────────
{
  const { dir } = repoWithWorktree({ push: true, dirty: true });
  const res = runHook(`mv ${path.join(dir, ".worktrees")} /tmp/parked-worktrees`, dir);
  assert.equal(res.status, 2, "moving every worktree is blocked while one is dirty");
  assert.match(res.stderr, /wipes every worktree/);
}

// ── 8f. Only a leading bypass assignment is honoured ─────────────────────────
{
  const { dir, wt } = repoWithWorktree({ push: true, dirty: true });
  const res = runHook(`echo ${BYPASS} && rm -rf ${wt}`, dir);
  assert.equal(res.status, 2, "a bypass-looking argument cannot disable a later destructive command");
  assert.match(res.stderr, /uncommitted change/);
}

// ── 9. Non-matching commands and garbage input never block ────────────────────
{
  const { dir } = repoWithWorktree({});
  assert.equal(runHook("ls -la && pnpm test", dir).status, 0, "unrelated commands pass the prefilter");
  for (const input of ["not json", "", "{}", '{"tool_input":{}}']) {
    const res = spawnSync("node", [script], { input, cwd: dir, encoding: "utf8", env: process.env });
    assert.equal(res.status, 0, `exits 0 on input ${JSON.stringify(input)}`);
  }
}

await test("strict fetch timeout discards only the probe pack", () => {
  const fixture = repoWithWorktree({ push: true });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const sharedObjects = path.join(fixture.dir, ".git", "objects");
  const control = path.join(sharedObjects, "pack", "tmp_pack_writer");
  const interruptFetch = path.join(fixture.dir, "interrupted-fetch");
  writeFileSync(control, "other writer");
  const before = gitMetadataSnapshot(fixture.dir);
  const result = runStrict(
    strictRemoteBranchArgs(fixture.wt, head, "refs/heads/feature-x", head),
    fixture.dir,
    {
      ...strictEnv(),
      WT_GUARD_TEST_RETENTION_TIMEOUT_MS: "5000",
      PATH: gitWrapper({ sharedObjects, interruptFetch }),
    },
  );
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /ETIMEDOUT/);
  const partial = readFileSync(interruptFetch, "utf8");
  assert.equal(existsSync(partial), false, "the interrupted fetch left a partial pack");
  assert.equal(existsSync(path.dirname(path.dirname(partial))), false, "probe directory leaked");
  assert.equal(readFileSync(control, "utf8"), "other writer");
  assert.deepEqual(gitMetadataSnapshot(fixture.dir), before);
});

await test("strict exact branch tips fetch only the exact advertised source", () => {
  const exact = repoWithWorktree({ push: true });
  const exactHead = sh("git", ["-C", exact.wt, "rev-parse", "HEAD"], exact.dir).trim();
  const mainHead = sh("git", ["-C", exact.dir, "rev-parse", "main"], exact.dir).trim();
  const fetchLog = path.join(mkdtempSync(path.join(tmpdir(), "wt-guard-fetch-log-")), "fetch.jsonl");
  writeFileSync(fetchLog, "");
  const metadataBefore = gitMetadataSnapshot(exact.dir);
  const result = runStrict(strictArgs(exact.wt, exactHead), exact.dir, {
    ...strictEnv(),
    PATH: gitWrapper({
      fetchLog,
      lsRemoteOutput:
        `${mainHead}\trefs/heads/main\n` +
        `${exactHead}\trefs/heads/feature-x\n`,
    }),
  });
  assert.equal(result.status, 0, `an exact advertised branch tip is retained: ${result.stderr}`);
  const calls = fetchCalls(fetchLog);
  assert.equal(calls.length, 1, "exact retention uses one source-only fetch");
  assert.equal(calls[0].includes("--no-auto-maintenance"), true, "strict fetch cannot create its own live CWD");
  const separator = calls[0].indexOf("--");
  assert.deepEqual(
    calls[0].slice(separator + 2),
    ["refs/heads/feature-x:"],
    "exact retention fetches only the exact HEAD source",
  );
  assert.deepEqual(gitMetadataSnapshot(exact.dir), metadataBefore, "exact-tip proof changes no refs or FETCH_HEAD");
});

await test("strict exact branch tip drift at post-fetch recheck is refused", () => {
  const drift = repoWithWorktree({ push: true });
  const exactHead = sh("git", ["-C", drift.wt, "rev-parse", "HEAD"], drift.dir).trim();
  const driftOid = sh("git", ["-C", drift.dir, "rev-parse", "main"], drift.dir).trim();
  const metadataBefore = gitMetadataSnapshot(drift.dir);
  const result = runStrict(strictArgs(drift.wt, exactHead), drift.dir, {
    ...strictEnv(),
    PATH: gitWrapper({ driftRef: "refs/heads/feature-x", driftOid }),
  });
  assert.equal(result.status, 2, "an exact source that changes after fetch is refused");
  assert.equal(result.stdout, "", "exact-tip drift emits no allow evidence");
  assert.match(result.stderr, /changed refs\/heads\/feature-x/);
  assert.deepEqual(
    gitMetadataSnapshot(drift.dir),
    metadataBefore,
    "exact-tip drift changes no refs or FETCH_HEAD",
  );
});

await test("strict ancestry fetches 17 advertised sources in two bounded batches", () => {
  const batched = repoWithMergedWorktreeAndAdvancedMain();
  const unrelatedHead = sh(
    "git",
    ["-C", batched.dir, "rev-parse", "refs/remotes/origin/main"],
    batched.dir,
  ).trim();
  const advertisedLines = [];
  const refspecs = [];
  for (let index = 0; index < 17; index += 1) {
    const name = `refs/heads/batch-${String(index).padStart(2, "0")}`;
    const oid = index === 16 ? batched.remoteMain : unrelatedHead;
    refspecs.push(`${oid}:${name}`);
    advertisedLines.push(`${oid}\t${name}`);
  }
  sh("git", ["-C", batched.dir, "push", "-q", "origin", ...refspecs], batched.dir);
  const fetchLog = path.join(mkdtempSync(path.join(tmpdir(), "wt-guard-fetch-log-")), "fetch.jsonl");
  writeFileSync(fetchLog, "");
  const metadataBefore = gitMetadataSnapshot(batched.dir);
  const result = runStrict(strictArgs(batched.wt, batched.featureHead), batched.dir, {
    ...strictEnv(),
    PATH: gitWrapper({ fetchLog, lsRemoteOutput: `${advertisedLines.join("\n")}\n` }),
  });
  assert.equal(result.status, 0, `the seventeenth source retains HEAD: ${result.stderr}`);
  const calls = fetchCalls(fetchLog);
  assert.equal(calls.length, 2, "17 sources use exactly two source-only fetch batches");
  const batchSizes = calls.map((args) => {
    const separator = args.indexOf("--");
    return args.slice(separator + 2).length;
  });
  assert.deepEqual(batchSizes, [16, 1], "ancestry batches never exceed 16 sources");
  assert.deepEqual(gitMetadataSnapshot(batched.dir), metadataBefore, "batched ancestry changes no refs or FETCH_HEAD");
});

await test("strict exact branch tips must be fetchable", () => {
  const broken = repoWithWorktree({ push: false });
  const brokenHead = sh("git", ["-C", broken.wt, "rev-parse", "HEAD"], broken.dir).trim();
  writeFileSync(path.join(broken.bare, "refs", "heads", "aaa-broken"), `${brokenHead}\n`);
  const metadataBefore = gitMetadataSnapshot(broken.dir);
  const result = runStrict(strictArgs(broken.wt, brokenHead), broken.dir, strictEnv());
  assert.equal(result.status, 2, "an exact advertised HEAD whose object cannot be fetched is refused");
  assert.equal(result.stdout, "");
  assert.deepEqual(gitMetadataSnapshot(broken.dir), metadataBefore, "failed exact fetch changes no refs or FETCH_HEAD");
});

await test("strict retention has a hard aggregate candidate bound", () => {
  const excessive = repoWithWorktree({ push: false });
  const excessiveHead = sh("git", ["-C", excessive.wt, "rev-parse", "HEAD"], excessive.dir).trim();
  const advertisement = Array.from(
    { length: 257 },
    (_, index) => `${excessiveHead}\trefs/heads/generated-${String(index).padStart(3, "0")}`,
  ).join("\n") + "\n";
  const metadataBefore = gitMetadataSnapshot(excessive.dir);
  const result = runStrict(strictArgs(excessive.wt, excessiveHead), excessive.dir, {
    ...strictEnv(),
    PATH: gitWrapper({ lsRemoteOutput: advertisement }),
  });
  assert.equal(result.status, 2, "more than 256 advertised candidate sources is refused before fetch");
  assert.equal(result.stdout, "");
  assert.deepEqual(gitMetadataSnapshot(excessive.dir), metadataBefore, "candidate overflow changes no refs or FETCH_HEAD");
});

await test("strict exact remote-branch proof avoids a large remote namespace", () => {
  const fixture = repoWithMergedWorktreeAndAdvancedMain();
  const remoteMain = sh("git", ["--git-dir", fixture.bare, "rev-parse", "refs/heads/main"], fixture.dir).trim();
  createRefs(
    fixture.bare,
    Array.from({ length: 257 }, (_, index) => `refs/heads/generated-${String(index).padStart(3, "0")}`),
    remoteMain,
  );

  const logs = mkdtempSync(path.join(tmpdir(), "wt-guard-branch-proof-"));
  const callLog = path.join(logs, "git.jsonl");
  const fetchLog = path.join(logs, "fetch.jsonl");
  writeFileSync(callLog, "");
  writeFileSync(fetchLog, "");
  const metadataBefore = gitMetadataSnapshot(fixture.dir);
  const result = runStrict(
    strictRemoteBranchArgs(fixture.wt, fixture.featureHead, "refs/heads/main", remoteMain),
    fixture.dir,
    {
      ...strictEnv(),
      PATH: gitWrapper({ callLog, fetchLog }),
    },
  );

  assert.equal(result.status, 0, `exact remote branch retention succeeds without scanning 257 refs: ${result.stderr}`);
  const calls = readFileSync(callLog, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  const lsRemoteCalls = calls.filter((args) => args.includes("ls-remote"));
  assert.equal(lsRemoteCalls.length, 2, "the exact remote branch is advertised and rechecked once");
  for (const args of lsRemoteCalls) {
    assert.equal(args.includes("--heads"), false, "exact branch proof never enumerates remote branches");
    assert.equal(args.includes("--tags"), false, "exact branch proof never enumerates remote tags");
    assert.deepEqual(args.slice(-3), ["--", "origin", "refs/heads/main"], "only the exact branch is queried");
  }
  const fetches = fetchCalls(fetchLog);
  assert.equal(fetches.length, 1, "exact branch proof performs one source-only fetch");
  assert.deepEqual(fetches[0].slice(-3), ["--", "origin", "refs/heads/main:"], "only the exact branch is fetched");
  assert.deepEqual(gitMetadataSnapshot(fixture.dir), metadataBefore, "exact branch proof changes no refs or FETCH_HEAD");
});

await test("strict exact remote-branch proof fails closed on OID and ancestry drift", () => {
  const fixture = repoWithWorktree({ push: true });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const remoteMain = sh("git", ["--git-dir", fixture.bare, "rev-parse", "refs/heads/main"], fixture.dir).trim();
  const wrongOid = "a".repeat(head.length);

  let result = runStrict(
    strictRemoteBranchArgs(fixture.wt, head, "refs/heads/main", wrongOid),
    fixture.dir,
    strictEnv(),
  );
  assert.equal(result.status, 2, "an unexpected advertised branch OID is refused");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /does not match expected OID/);

  result = runStrict(
    strictRemoteBranchArgs(fixture.wt, head, "refs/heads/missing", remoteMain),
    fixture.dir,
    strictEnv(),
  );
  assert.equal(result.status, 2, "a missing exact remote branch is refused");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /does not advertise exact branch refs\/heads\/missing/);

  result = runStrict(
    strictRemoteBranchArgs(fixture.wt, head, "refs/heads/main", remoteMain),
    fixture.dir,
    strictEnv(),
  );
  assert.equal(result.status, 2, "a remote branch that does not retain HEAD is refused");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /not retained by the exact remote branch/);
});

await test("strict exact remote-tag proof handles lightweight and annotated tags without scanning", () => {
  const fixture = repoWithMergedWorktreeAndAdvancedMain();
  const tip = sh("git", ["--git-dir", fixture.bare, "rev-parse", "refs/heads/main"], fixture.dir).trim();
  createRefs(fixture.bare, Array.from({ length: 257 }, (_, index) => `refs/tags/unrelated-${index}`), tip);
  for (const annotated of [false, true]) {
    const tag = annotated ? "retention/annotated" : "retention/lightweight";
    const ref = `refs/tags/${tag}`;
    sh("git", ["-c", "tag.gpgsign=false", "tag", ...(annotated ? ["-a", "-m", "retention"] : []), tag, tip], fixture.dir);
    sh("git", ["push", "-q", "origin", ref], fixture.dir);
    const oid = sh("git", ["rev-parse", ref], fixture.dir).trim();
    // Remote evidence must stand alone, including when the local tag is absent.
    sh("git", ["tag", "-d", tag], fixture.dir);
    const logs = mkdtempSync(path.join(tmpdir(), "wt-guard-tag-proof-"));
    const callLog = path.join(logs, "git.jsonl");
    const fetchLog = path.join(logs, "fetch.jsonl");
    writeFileSync(callLog, "");
    writeFileSync(fetchLog, "");
    const before = gitMetadataSnapshot(fixture.dir);
    const result = runStrict(strictRemoteTagArgs(fixture.wt, fixture.featureHead, ref, oid), fixture.dir, {
      ...strictEnv(), PATH: gitWrapper({ callLog, fetchLog }),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      ok: true, mode: "strict-worktree-remove", path: realpathSync(fixture.wt), head: fixture.featureHead,
    });
    const calls = readFileSync(callLog, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
    const advertisements = calls.filter((args) => args.includes("ls-remote"));
    assert.equal(advertisements.length, 2);
    for (const args of advertisements) {
      assert.equal(args.includes("--heads"), false);
      assert.equal(args.includes("--tags"), false);
      assert.deepEqual(args.slice(-4), ["--", "origin", ref, `${ref}^{}`]);
    }
    const fetches = fetchCalls(fetchLog);
    assert.equal(fetches.length, 1);
    assert.deepEqual(fetches[0].slice(-3), ["--", "origin", `${ref}:`]);
    assert.deepEqual(gitMetadataSnapshot(fixture.dir), before, "proof changes no local refs or FETCH_HEAD");
  }
});

await test("strict exact remote-tag proof refuses unretained, missing, malformed and drifting sources", () => {
  const fixture = repoWithWorktree();
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const other = sh("git", ["rev-parse", "main"], fixture.dir).trim();
  const ref = "refs/tags/retention/exact";
  sh("git", ["-c", "tag.gpgsign=false", "tag", "-a", "-m", "retention", "retention/exact", head], fixture.dir);
  sh("git", ["push", "-q", "origin", ref], fixture.dir);
  const oid = sh("git", ["rev-parse", ref], fixture.dir).trim();
  const blob = sh("git", ["rev-parse", "main:a.txt"], fixture.dir).trim();
  sh("git", ["--git-dir", fixture.bare, "update-ref", "refs/tags/blob", blob], fixture.dir);
  sh("git", ["--git-dir", fixture.bare, "update-ref", "refs/tags/unrelated", other], fixture.dir);
  const advertisement = `${oid}\t${ref}\n${head}\t${ref}^{}\n`;
  const cases = [
    ["wrong expected object", ref, other, {}, /does not match expected OID/],
    ["missing", "refs/tags/missing", head, {}, /does not advertise exact tag/],
    ["branch namespace", "refs/heads/main", other, {}, /proof ref is malformed/],
    ["unrelated commit", "refs/tags/unrelated", other, {}, /not retained by the exact remote tag/],
    ["blob", "refs/tags/blob", blob, {}, /non-commit retention source/],
    ["tag object drift", ref, oid, { driftRef: ref, driftOid: other }, /changed .* during retention proof/],
    ["peeled drift", ref, oid, { driftRef: `${ref}^{}`, driftOid: other }, /changed .* during retention proof/],
    ["false peel", ref, oid, { lsRemoteOutput: `${oid}\t${ref}\n${other}\t${ref}^{}\n` }, /false peeled target/],
    ["missing peel", ref, oid, { lsRemoteOutput: `${oid}\t${ref}\n` }, /non-commit retention source/],
    ["orphan peel", ref, oid, { lsRemoteOutput: `${head}\t${ref}^{}\n` }, /peeled tag without its base/],
    ["duplicate", ref, oid, { lsRemoteOutput: advertisement + `${oid}\t${ref}\n` }, /malformed refs/],
    ["unrequested tag", ref, oid, { lsRemoteOutput: `${head}\trefs/tags/different\n` }, /unexpected exact tag refs/],
    ["ancestry error", ref, oid, { mergeBaseStatus: 128 }, /ancestry probe exited/],
  ];
  const before = gitMetadataSnapshot(fixture.dir);
  for (const [label, requestedRef, expectedOid, options, reason] of cases) {
    const result = runStrict(strictRemoteTagArgs(fixture.wt, head, requestedRef, expectedOid), fixture.dir, {
      ...strictEnv(), PATH: gitWrapper(options),
    });
    assert.equal(result.status, 2, `${label}: ${result.stderr}`);
    assert.equal(result.stdout, "", label);
    assert.match(result.stderr, reason, label);
    assert.deepEqual(gitMetadataSnapshot(fixture.dir), before, `${label}: no metadata mutation`);
  }
  const expired = runStrict(strictRemoteTagArgs(fixture.wt, head, ref, oid), fixture.dir, {
    ...strictEnv(), WT_GUARD_TEST_RETENTION_TIMEOUT_MS: "0",
  });
  assert.equal(expired.status, 2);
  assert.equal(expired.stdout, "");
  assert.match(expired.stderr, /aggregate deadline exhausted/);
});

await test("strict retention fails closed when its aggregate deadline is exhausted", () => {
  const expired = repoWithWorktree({ push: true });
  const expiredHead = sh("git", ["-C", expired.wt, "rev-parse", "HEAD"], expired.dir).trim();
  const metadataBefore = gitMetadataSnapshot(expired.dir);
  const result = runStrict(strictArgs(expired.wt, expiredHead), expired.dir, {
    ...strictEnv(),
    WT_GUARD_TEST_RETENTION_TIMEOUT_MS: "0",
  });
  assert.equal(result.status, 2, "an exhausted aggregate retention budget must refuse deletion");
  assert.equal(result.stdout, "", "aggregate deadline exhaustion emits no allow evidence");
  assert.match(result.stderr, /aggregate deadline exhausted/);
  assert.deepEqual(
    gitMetadataSnapshot(expired.dir),
    metadataBefore,
    "aggregate deadline exhaustion changes no refs or FETCH_HEAD",
  );
});

await test("strict merged-PR retention shares the aggregate deadline", () => {
  const expired = repoWithWorktree({ push: false });
  const expiredHead = sh("git", ["-C", expired.wt, "rev-parse", "HEAD"], expired.dir).trim();
  const result = runStrict(strictGithubPrArgs(expired.wt, expiredHead), expired.dir, {
    ...strictEnv(),
    WT_GUARD_TEST_RETENTION_TIMEOUT_MS: "0",
  });
  assert.equal(result.status, 2, "an expired merged-PR proof budget must refuse deletion");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /aggregate deadline exhausted/);
});

await test("strict merged PR proof bypasses no limits and avoids a large remote namespace", () => {
  const fixture = repoWithWorktree({ push: false });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const remoteMain = sh("git", ["-C", fixture.dir, "rev-parse", "main"], fixture.dir).trim();
  createRefs(
    fixture.bare,
    Array.from({ length: 257 }, (_, index) => `refs/heads/generated-${String(index).padStart(3, "0")}`),
    remoteMain,
  );
  sh("git", ["-C", fixture.wt, "push", "-q", "origin", "HEAD:refs/pull/4214/head"], fixture.dir);

  const logs = mkdtempSync(path.join(tmpdir(), "wt-guard-pr-proof-"));
  const callLog = path.join(logs, "git.jsonl");
  const fetchLog = path.join(logs, "fetch.jsonl");
  writeFileSync(callLog, "");
  writeFileSync(fetchLog, "");
  const metadataBefore = gitMetadataSnapshot(fixture.dir);
  const gitPath = gitWrapper({
    callLog,
    fetchLog,
    remoteUrl: "https://github.com/OpenCoven/coven-cave.git",
  });
  const result = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
    ...strictEnv(),
    PATH: ghWrapper(mergedPrPayload(head), { tailPath: gitPath }),
  });

  assert.equal(result.status, 0, `exact merged PR retention succeeds without scanning 257 refs: ${result.stderr}`);
  const calls = readFileSync(callLog, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  const lsRemoteCalls = calls.filter((args) => args.includes("ls-remote"));
  assert.equal(lsRemoteCalls.length, 2, "the exact PR ref is advertised and rechecked once");
  for (const args of lsRemoteCalls) {
    assert.equal(args.includes("--heads"), false, "merged PR proof never enumerates remote branches");
    assert.equal(args.includes("--tags"), false, "merged PR proof never enumerates remote tags");
    assert.deepEqual(args.slice(-3), ["--", "origin", "refs/pull/4214/head"], "only the exact PR head is queried");
  }
  const fetches = fetchCalls(fetchLog);
  assert.equal(fetches.length, 1, "merged PR proof performs one source-only fetch");
  assert.deepEqual(fetches[0].slice(-3), ["--", "origin", "refs/pull/4214/head:"], "only the PR head is fetched");
  assert.deepEqual(gitMetadataSnapshot(fixture.dir), metadataBefore, "merged PR proof changes no refs or FETCH_HEAD");
});

await test("strict merged PR proof refuses state, scope, identity, API, and drift failures", () => {
  const fixture = repoWithWorktree({ push: false });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const other = sh("git", ["-C", fixture.dir, "rev-parse", "main"], fixture.dir).trim();
  sh("git", ["-C", fixture.wt, "push", "-q", "origin", "HEAD:refs/pull/4214/head"], fixture.dir);
  const metadataBefore = gitMetadataSnapshot(fixture.dir);

  const cases = [
    ["open PR", mergedPrPayload(head, { state: "open", merged_at: null }), {}, /not merged/],
    ["head mismatch", mergedPrPayload(other), {}, /head does not match/],
    ["base mismatch", mergedPrPayload(head, { base: { ref: "develop", repo: { full_name: "OpenCoven/coven-cave" } } }), {}, /base does not match/],
    ["repo mismatch", mergedPrPayload(head, { base: { ref: "main", repo: { full_name: "Other/repo" } } }), {}, /repository does not match/],
    ["API failure", "", { status: 1, stderr: "offline" }, /GitHub API/],
  ];
  for (const [label, payload, ghOptions, pattern] of cases) {
    const gitPath = gitWrapper({ remoteUrl: "https://github.com/OpenCoven/coven-cave.git" });
    const result = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
      ...strictEnv(),
      PATH: ghWrapper(payload, { ...ghOptions, tailPath: gitPath }),
    });
    assert.equal(result.status, 2, `${label} is refused`);
    assert.match(result.stderr, pattern, `${label} explains the failed proof`);
  }

  const wrongRemotePath = gitWrapper({ remoteUrl: "https://github.com/Other/repo.git" });
  const wrongRemote = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
    ...strictEnv(),
    PATH: ghWrapper(mergedPrPayload(head), { tailPath: wrongRemotePath }),
  });
  assert.equal(wrongRemote.status, 2, "configured remote/repository mismatch is refused");
  assert.match(wrongRemote.stderr, /remote URL does not match/);

  const driftPath = gitWrapper({
    remoteUrl: "https://github.com/OpenCoven/coven-cave.git",
    driftRef: "refs/pull/4214/head",
    driftOid: other,
  });
  const drift = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
    ...strictEnv(),
    PATH: ghWrapper(mergedPrPayload(head), { tailPath: driftPath }),
  });
  assert.equal(drift.status, 2, "PR head drift after fetch is refused");
  assert.match(drift.stderr, /changed refs\/pull\/4214\/head/);

  const apiDriftPath = gitWrapper({ remoteUrl: "https://github.com/OpenCoven/coven-cave.git" });
  const apiDrift = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
    ...strictEnv(),
    PATH: ghWrapper(
      [
        mergedPrPayload(head),
        mergedPrPayload(head, { merge_commit_sha: "b".repeat(head.length) }),
      ],
      { tailPath: apiDriftPath },
    ),
  });
  assert.equal(apiDrift.status, 2, "PR API drift after fetch is refused");
  assert.match(apiDrift.stderr, /GitHub PR changed during retention proof/);
  assert.deepEqual(gitMetadataSnapshot(fixture.dir), metadataBefore, "all PR proof refusals change no refs or FETCH_HEAD");
});

await test("strict merged PR proof works inside an agent session and still refuses other gh stderr", async (t) => {
  const fixture = repoWithWorktree({ push: false });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  sh("git", ["-C", fixture.wt, "push", "-q", "origin", "HEAD:refs/pull/4214/head"], fixture.dir);
  const inactiveMarkers = Object.fromEntries(GH_AGENT_MARKERS.map((key) => [key, ""]));
  for (const marker of GH_AGENT_MARKERS) {
    await t.test(marker, () => {
      const agent = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
        ...strictEnv(),
        ...inactiveMarkers,
        [marker]: "1",
        PATH: ghWrapper(mergedPrPayload(head), {
          agentHint: true,
          tailPath: gitWrapper({ remoteUrl: "https://github.com/OpenCoven/coven-cave.git" }),
        }),
      });
      assert.equal(agent.status, 0, `Valid merged-PR proof refused with ${marker}: ${agent.stderr}`);
    });
  }

  const noisy = runStrict(strictGithubPrArgs(fixture.wt, head), fixture.dir, {
    ...strictEnv(),
    CODEX_CI: "1",
    PATH: ghWrapper(mergedPrPayload(head), {
      stderr: "warning: something gh wants you to know\n",
      tailPath: gitWrapper({ remoteUrl: "https://github.com/OpenCoven/coven-cave.git" }),
    }),
  });
  assert.equal(noisy.status, 2, "any other gh stderr is still a strict refusal");
  assert.match(noisy.stderr, /unexpected diagnostics/);
});

await test("strict lsof proof ignores only unresolved cwd paths outside the target", () => {
  const fixture = repoWithWorktree({ push: true });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const unrelatedDeleted = path.join(fixture.dir, ".worktrees", "already-deleted");
  const unrelated = runStrict(strictArgs(fixture.wt, head), fixture.dir, strictEnv(lsofStub(
    `p4242\ncstale\nfcwd\nn${unrelatedDeleted}\n`,
  )));
  assert.equal(
    unrelated.status,
    0,
    `an unresolved cwd outside the exact target is not target ownership: ${unrelated.stderr}`,
  );

  const deletedInsideTarget = path.join(fixture.wt, "removed-child");
  const inside = runStrict(strictArgs(fixture.wt, head), fixture.dir, strictEnv(lsofStub(
    `p4242\ncstale\nfcwd\nn${deletedInsideTarget}\n`,
  )));
  assert.equal(inside.status, 2, "an unresolved cwd lexically inside the target remains uncertain");
  assert.match(inside.stderr, /cwd inside target cannot be resolved/);
});

await test("strict advertisements use one repository OID width", () => {
  const mixed = repoWithWorktree({ push: false });
  const mixedHead = sh("git", ["-C", mixed.wt, "rev-parse", "HEAD"], mixed.dir).trim();
  const advertisement =
    `${mixedHead}\trefs/heads/exact-head\n` +
    `${"a".repeat(64)}\trefs/heads/mixed-width\n`;
  const metadataBefore = gitMetadataSnapshot(mixed.dir);
  const result = runStrict(strictArgs(mixed.wt, mixedHead), mixed.dir, {
    ...strictEnv(),
    PATH: gitWrapper({ lsRemoteOutput: advertisement }),
  });
  assert.equal(result.status, 2, "mixed 40/64-bit advertised OIDs are refused");
  assert.equal(result.stdout, "");
  assert.deepEqual(gitMetadataSnapshot(mixed.dir), metadataBefore, "mixed-width refusal changes no refs or FETCH_HEAD");
});

await test("strict-worktree-remove is a fail-closed direct guard", () => {
  let result;
  const merged = repoWithMergedWorktreeAndAdvancedMain();
  const refsBeforeMergedRetention = sh(
    "git",
    ["-C", merged.dir, "for-each-ref", "--format=%(refname)%00%(objectname)"],
    merged.dir,
  );
  const fetchHeadBeforeMergedRetention = readFileSync(merged.fetchHeadPath, "utf8");
  const mergedResult = runStrict(strictArgs(merged.wt, merged.featureHead), merged.dir, strictEnv());
  assert.equal(
    mergedResult.status,
    0,
    `a feature HEAD retained by a later freshly advertised remote main is allowed: ${mergedResult.stderr}`,
  );
  assert.equal(mergedResult.stderr, "", "merged retention allow writes no diagnostics");
  assert.deepEqual(JSON.parse(mergedResult.stdout), {
    ok: true,
    mode: "strict-worktree-remove",
    path: realpathSync(merged.wt),
    head: merged.featureHead,
  });
  assert.equal(
    sh("git", ["-C", merged.dir, "for-each-ref", "--format=%(refname)%00%(objectname)"], merged.dir),
    refsBeforeMergedRetention,
    "fresh ancestry proof does not create or update any local ref",
  );
  assert.equal(
    readFileSync(merged.fetchHeadPath, "utf8"),
    fetchHeadBeforeMergedRetention,
    "fresh ancestry proof does not overwrite FETCH_HEAD",
  );

  for (const annotated of [false, true]) {
    const tagged = repoWithTagRetainedWorktree({ annotated });
    const metadataBefore = gitMetadataSnapshot(tagged.dir);
    const tagResult = runStrict(strictArgs(tagged.wt, tagged.featureHead), tagged.dir, strictEnv());
    assert.equal(
      tagResult.status,
      0,
      `${annotated ? "annotated" : "lightweight"} commit-bearing tag ancestry is retention: ${tagResult.stderr}`,
    );
    assert.equal(tagResult.stderr, "");
    assert.equal(tagResult.stdout.split("\n").length, 2, "tag retention emits exactly one allow line");
    assert.deepEqual(gitMetadataSnapshot(tagged.dir), metadataBefore, "tag proof changes no refs or FETCH_HEAD");
  }

  const forgedPeel = repoWithWorktree({ push: false });
  const forgedPeelHead = sh("git", ["-C", forgedPeel.wt, "rev-parse", "HEAD"], forgedPeel.dir).trim();
  sh("git", ["-C", forgedPeel.dir, "tag", "-a", "archive/forged", "-m", "forged", "main"], forgedPeel.dir);
  sh("git", ["-C", forgedPeel.dir, "push", "-q", "origin", "refs/tags/archive/forged"], forgedPeel.dir);
  const forgedBaseOid = sh(
    "git",
    ["-C", forgedPeel.dir, "ls-remote", "--tags", "origin", "refs/tags/archive/forged"],
    forgedPeel.dir,
  ).split("\t", 1)[0];
  const forgedMainOid = sh("git", ["-C", forgedPeel.dir, "rev-parse", "main"], forgedPeel.dir).trim();
  result = runStrict(strictArgs(forgedPeel.wt, forgedPeelHead), forgedPeel.dir, {
    ...strictEnv(),
    PATH: gitWrapper({
      lsRemoteOutput:
        `${forgedMainOid}\trefs/heads/main\n` +
        `${forgedBaseOid}\trefs/tags/archive/forged\n` +
        `${forgedPeelHead}\trefs/tags/archive/forged^{}\n`,
    }),
  });
  assert.equal(result.status, 2, "a forged HEAD-matching peeled line cannot fast-allow deletion");
  assert.equal(result.stdout, "", "forged peel emits no allow evidence");
  assert.match(result.stderr, /peeled|tag/, "forged base/peel relationship is explained");

  for (const [label, output] of [
    [
      "duplicate ref",
      `${forgedMainOid}\trefs/heads/main\n${forgedMainOid}\trefs/heads/main\n`,
    ],
    [
      "peeled tag without base",
      `${forgedPeelHead}\trefs/tags/archive/orphan^{}\n`,
    ],
    [
      "malformed advertised OID",
      `abc123\trefs/heads/main\n`,
    ],
    [
      "invalid advertised refname",
      `${forgedMainOid}\trefs/heads/bad..name\n`,
    ],
  ]) {
    const metadataBeforeMalformedAdvertisement = gitMetadataSnapshot(forgedPeel.dir);
    result = runStrict(strictArgs(forgedPeel.wt, forgedPeelHead), forgedPeel.dir, {
      ...strictEnv(),
      PATH: gitWrapper({ lsRemoteOutput: output }),
    });
    assert.equal(result.status, 2, `${label} advertisement is refused`);
    assert.equal(result.stdout, "", `${label} emits no allow evidence`);
    assert.deepEqual(
      gitMetadataSnapshot(forgedPeel.dir),
      metadataBeforeMalformedAdvertisement,
      `${label} changes no refs or FETCH_HEAD`,
    );
  }

  const everyRemote = repoWithWorktree({ push: true });
  const everyRemoteHead = sh("git", ["-C", everyRemote.wt, "rev-parse", "HEAD"], everyRemote.dir).trim();
  sh(
    "git",
    ["-C", everyRemote.dir, "remote", "add", "unreachable", path.join(everyRemote.dir, "missing-remote.git")],
    everyRemote.dir,
  );
  result = runStrict(strictArgs(everyRemote.wt, everyRemoteHead), everyRemote.dir, strictEnv());
  assert.equal(result.status, 2, "every configured remote must answer before an exact branch allow");
  assert.equal(result.stdout, "");

  const drift = repoWithMergedWorktreeAndAdvancedMain();
  const driftOid = sh("git", ["-C", drift.dir, "rev-parse", "main^"], drift.dir).trim();
  result = runStrict(strictArgs(drift.wt, drift.featureHead), drift.dir, {
    ...strictEnv(),
    PATH: gitWrapper({ driftRef: "refs/heads/main", driftOid }),
  });
  assert.equal(result.status, 2, "advertisement drift between discovery and fetch recheck is refused");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /changed refs\/heads\/main/, "drift refusal identifies the changed source");

  const mergeBaseError = repoWithMergedWorktreeAndAdvancedMain();
  result = runStrict(strictArgs(mergeBaseError.wt, mergeBaseError.featureHead), mergeBaseError.dir, {
    ...strictEnv(),
    PATH: gitWrapper({ mergeBaseStatus: 7 }),
  });
  assert.equal(result.status, 2, "merge-base status other than 0 or 1 is refused");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /ancestry probe exited 7/, "unexpected merge-base status is explicit");

  const safe = repoWithWorktree({ push: true });
  const safeHead = sh("git", ["-C", safe.wt, "rev-parse", "HEAD"], safe.dir).trim();
  const safeResult = runStrict(strictArgs(safe.wt, safeHead), safe.dir, strictEnv());
  assert.equal(safeResult.status, 0, `safe strict removal is allowed: ${safeResult.stderr}`);
  assert.equal(safeResult.stderr, "", "safe strict removal writes no diagnostics");
  assert.ok(safeResult.stdout.endsWith("\n"), "allow evidence is newline terminated");
  assert.equal(safeResult.stdout.split("\n").length, 2, "allow evidence is exactly one line");
  const allow = JSON.parse(safeResult.stdout);
  assert.deepEqual(Object.keys(allow), ["ok", "mode", "path", "head"], "allow evidence has only the contract keys");
  assert.deepEqual(allow, {
    ok: true,
    mode: "strict-worktree-remove",
    path: realpathSync(safe.wt),
    head: safeHead,
  });

  const externalExclude = repoWithWorktree({ push: true });
  const externalExcludeHead = sh(
    "git",
    ["-C", externalExclude.wt, "rev-parse", "HEAD"],
    externalExclude.dir,
  ).trim();
  const excludesFile = path.join(externalExclude.dir, "external-excludes");
  writeFileSync(excludesFile, "hidden-by-external.txt\n");
  sh("git", ["-C", externalExclude.wt, "config", "core.excludesFile", excludesFile], externalExclude.dir);
  writeFileSync(path.join(externalExclude.wt, "hidden-by-external.txt"), "must remain visible\n");
  const externalExcludeResult = runStrict(
    strictArgs(externalExclude.wt, externalExcludeHead),
    externalExclude.dir,
    strictEnv(),
  );
  assert.equal(externalExcludeResult.status, 2, "configured external excludes cannot hide an untracked path");
  assert.equal(externalExcludeResult.stdout, "");

  if (!isWin) {
    const filemode = repoWithWorktree({ push: true });
    const filemodeHead = sh("git", ["-C", filemode.wt, "rev-parse", "HEAD"], filemode.dir).trim();
    sh("git", ["-C", filemode.wt, "config", "core.filemode", "false"], filemode.dir);
    chmodSync(path.join(filemode.wt, "b.txt"), 0o755);
    const filemodeResult = runStrict(strictArgs(filemode.wt, filemodeHead), filemode.dir, strictEnv());
    assert.equal(filemodeResult.status, 2, "repo core.filemode=false cannot hide a tracked executable-bit change");
    assert.equal(filemodeResult.stdout, "");
  }

  for (const [ambient, label] of [
    [
      { GIT_DIR: path.join(safe.dir, "missing-git-dir"), GIT_WORK_TREE: path.join(safe.dir, "missing-work-tree") },
      "ambient GIT_DIR/GIT_WORK_TREE",
    ],
    [{ GIT_INDEX_FILE: path.join(safe.dir, "missing-index") }, "ambient GIT_INDEX_FILE"],
    [{ GIT_CONFIG_COUNT: "1" }, "malformed ambient GIT_CONFIG_COUNT injection"],
  ]) {
    const ambientResult = runStrict(strictArgs(safe.wt, safeHead), safe.dir, { ...strictEnv(), ...ambient });
    assert.equal(ambientResult.status, 0, `${label} cannot redirect strict Git: ${ambientResult.stderr}`);
    assert.equal(ambientResult.stderr, "");
  }

  const dirty = repoWithWorktree({ push: true, dirty: true });
  sh("git", ["config", "status.showUntrackedFiles", "no"], dirty.wt);
  const dirtyHead = sh("git", ["-C", dirty.wt, "rev-parse", "HEAD"], dirty.dir).trim();
  result = runStrict(strictArgs(dirty.wt, dirtyHead), dirty.dir, {
    ...strictEnv(),
    WT_GUARD_BYPASS: "1",
  });
  assert.equal(result.status, 2, "strict mode sees untracked dirt hidden by repo config and ignores bypass");
  assert.equal(result.stdout, "", "dirty refusal emits no allow evidence");

  const unpushed = repoWithWorktree({ push: false });
  const unpushedHead = sh("git", ["-C", unpushed.wt, "rev-parse", "HEAD"], unpushed.dir).trim();
  result = runStrict(strictArgs(unpushed.wt, unpushedHead), unpushed.dir, strictEnv());
  assert.equal(result.status, 2, "clean unpushed worktree is refused");
  assert.equal(result.stdout, "");

  const brokenFetch = repoWithWorktree({ push: false });
  const brokenFetchHead = sh("git", ["-C", brokenFetch.wt, "rev-parse", "HEAD"], brokenFetch.dir).trim();
  const brokenRef = path.join(brokenFetch.bare, "refs", "heads", "aaa-broken");
  writeFileSync(brokenRef, `${brokenFetchHead}\n`);
  assert.match(
    sh("git", ["-C", brokenFetch.dir, "ls-remote", "--heads", "origin"], brokenFetch.dir),
    new RegExp(`${brokenFetchHead}\\trefs/heads/aaa-broken`),
    "fixture sanity: the remote freshly advertises the missing object",
  );
  result = runStrict(strictArgs(brokenFetch.wt, brokenFetchHead), brokenFetch.dir, strictEnv());
  assert.equal(result.status, 2, "a freshly advertised ref whose object cannot be fetched is refused");
  assert.equal(result.stdout, "", "fetch uncertainty emits no allow evidence");
  assert.match(result.stderr, /git probe/, "fetch failure is reported as strict uncertainty");

  result = runStrict(strictArgs(safe.wt, "0".repeat(40)), safe.dir, strictEnv());
  assert.equal(result.status, 2, "audited HEAD drift is refused");
  assert.equal(result.stdout, "");

  const missing = path.join(safe.dir, ".worktrees", "missing");
  result = runStrict(strictArgs(missing, safeHead), safe.dir, strictEnv());
  assert.equal(result.status, 2, "missing absolute target is refused");
  assert.equal(result.stdout, "");

  const copied = path.join(safe.dir, ".worktrees", "unregistered-copy");
  mkdirSync(copied, { recursive: true });
  writeFileSync(path.join(copied, ".git"), readFileSync(path.join(safe.wt, ".git")));
  result = runStrict(strictArgs(copied, safeHead), safe.dir, strictEnv());
  assert.equal(result.status, 2, "a .git-bearing directory absent from the exact worktree registry is refused");
  assert.equal(result.stdout, "");

  result = runStrict(strictArgs(safe.wt, safeHead), safe.dir, strictEnv(path.join(safe.dir, "missing-lsof")));
  assert.equal(result.status, 2, "a missing strict lsof executable is refused");
  assert.equal(result.stdout, "");

  result = runStrict(strictArgs(safe.wt, safeHead), safe.dir, strictEnv(lsofStub("", 7)));
  assert.equal(result.status, 2, "a failing strict lsof probe is refused");
  assert.equal(result.stdout, "");

  result = runStrict(strictArgs(safe.wt, safeHead), safe.dir, strictEnv(lsofStub(undefined, 0, "warning\n")));
  assert.equal(result.status, 2, "strict lsof stderr is uncertainty and is refused");
  assert.equal(result.stdout, "");

  result = runStrict(
    strictArgs(safe.wt, safeHead),
    safe.dir,
    strictEnv(lsofStub("p4242\ncidle\nn/\n")),
  );
  assert.equal(result.status, 2, "a successful lsof stream missing fcwd is malformed and refused");
  assert.equal(result.stdout, "");

  const canonicalSafe = realpathSync(safe.wt);
  result = runStrict(
    strictArgs(safe.wt, safeHead),
    safe.dir,
    strictEnv(lsofStub(`p99123\ncworker\nfcwd\nn${canonicalSafe}\n`)),
  );
  assert.equal(result.status, 2, "a process with cwd at the exact target is refused");
  assert.equal(result.stdout, "");

  for (const args of [
    strictArgs("relative/worktree", safeHead),
    ["--strict-worktree-remove", safe.wt],
    strictArgs(safe.wt, "abc123"),
    [...strictArgs(safe.wt, safeHead), "extra"],
    ["--unknown"],
  ]) {
    result = runStrict(args, safe.dir, strictEnv());
    assert.equal(result.status, 2, `malformed strict argv is refused: ${JSON.stringify(args)}`);
    assert.equal(result.stdout, "", "malformed strict argv emits no allow evidence");
    assert.notEqual(result.stderr, "", "malformed strict argv explains the refusal");
  }

  const productionLsof = lsofStub(undefined, 0, "", "lsof");
  const productionPath = `${path.dirname(productionLsof)}${path.delimiter}${process.env.PATH}`;
  const failingOverride = lsofStub("", 9);

  result = runStrict(strictArgs(safe.wt, safeHead), safe.dir, {
    PATH: productionPath,
    WT_GUARD_TEST_MODE: "1",
  });
  assert.equal(result.status, 0, "test mode alone still uses the production PATH lsof");
  assert.equal(result.stderr, "");

  result = runStrict(strictArgs(safe.wt, safeHead), safe.dir, {
    PATH: productionPath,
    WT_GUARD_TEST_LSOF_BIN: failingOverride,
  });
  assert.equal(result.status, 0, "the override variable alone still uses the production PATH lsof");
  assert.equal(result.stderr, "");

  result = runStrict(strictArgs(safe.wt, safeHead), safe.dir, {
    PATH: productionPath,
    WT_GUARD_TEST_MODE: "1",
    WT_GUARD_TEST_LSOF_BIN: failingOverride,
  });
  assert.equal(result.status, 2, "both test seam variables activate the failing override");
  assert.equal(result.stdout, "");
});

console.log("worktree-guard.test.mjs passed");

await test("strict guard accepts committed AUTO_MERGE residue from a completed clean rebase", () => {
  const fixture = repoWithWorktree();
  writeFileSync(path.join(fixture.dir, "main-only.txt"), "main advance\n");
  sh("git", ["add", "main-only.txt"], fixture.dir);
  sh("git", ["commit", "-q", "-m", "advance main"], fixture.dir);
  sh("git", ["rebase", "--merge", "main"], fixture.wt);
  sh("git", ["push", "-q", "origin", "feature-x"], fixture.wt);
  const head = sh("git", ["rev-parse", "HEAD"], fixture.wt).trim();
  const tree = sh("git", ["rev-parse", "HEAD^{tree}"], fixture.wt);
  const admin = sh("git", ["rev-parse", "--absolute-git-dir"], fixture.wt).trim();
  const residue = path.join(admin, "AUTO_MERGE");
  assert.equal(readFileSync(residue, "utf8"), tree, "Git left only the committed tree");
  assert.equal(sh("git", ["status", "--porcelain"], fixture.wt), "");
  assert.equal(existsSync(path.join(admin, "rebase-merge")), false);
  const result = runStrict(strictArgs(fixture.wt, head), fixture.dir, strictEnv());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(residue, "utf8"), tree, "proof does not rewrite recovery state");
});

for (const state of ["matching", "detached", "other-tree", "commit", "missing", "malformed", "extra-line", "no-newline", "directory", "symlink", "dangling", "lock", "merge", "rebase", "unretained", "dirty"]) {
  await test(`strict AUTO_MERGE recovery proof: ${state}`, {
    skip: isWin && ["symlink", "dangling"].includes(state),
  }, () => {
    const fixture = repoWithWorktree({ push: state !== "unretained" });
    const head = sh("git", ["rev-parse", "HEAD"], fixture.wt).trim();
    const tree = sh("git", ["rev-parse", "HEAD^{tree}"], fixture.wt).trim();
    const admin = sh("git", ["rev-parse", "--absolute-git-dir"], fixture.wt).trim();
    const file = path.join(admin, "AUTO_MERGE");
    if (state === "detached") sh("git", ["checkout", "--detach", head], fixture.wt);
    if (state === "directory") mkdirSync(file);
    else if (state === "symlink" || state === "dangling") {
      const target = path.join(fixture.dir, "recovery-tree");
      if (state === "symlink") writeFileSync(target, `${tree}\n`);
      symlinkSync(target, file);
    } else {
      const contents = {
        "other-tree": sh("git", ["rev-parse", "main^{tree}"], fixture.wt),
        commit: `${head}\n`, missing: `${"0".repeat(40)}\n`, malformed: "ref: HEAD\n",
        "extra-line": `${tree}\n\n`, "no-newline": tree,
      };
      writeFileSync(file, contents[state] ?? `${tree}\n`);
      if (state === "lock") writeFileSync(`${file}.lock`, "");
      if (state === "merge") writeFileSync(path.join(admin, "MERGE_HEAD"), `${head}\n`);
      if (state === "rebase") mkdirSync(path.join(admin, "rebase-merge"));
      if (state === "dirty") writeFileSync(path.join(fixture.wt, "b.txt"), "uncommitted\n");
    }
    const result = runStrict(strictArgs(fixture.wt, head), fixture.dir, strictEnv());
    assert.equal(result.status, ["matching", "detached"].includes(state) ? 0 : 2, result.stderr);
    assert.ok(existsSync(fixture.wt), "inspection never removes the candidate");
  });
}

for (const replacement of ["regular", "symlink", "rewrite", "disappear", "head"]) {
  await test(`strict AUTO_MERGE rejects ${replacement} drift during retention`, { skip: isWin && replacement === "symlink" }, () => {
    const fixture = repoWithWorktree({ push: true });
    const head = sh("git", ["rev-parse", "HEAD"], fixture.wt).trim();
    const tree = sh("git", ["rev-parse", "HEAD^{tree}"], fixture.wt);
    const admin = sh("git", ["rev-parse", "--absolute-git-dir"], fixture.wt).trim();
    const file = path.join(admin, "AUTO_MERGE");
    writeFileSync(file, tree);
    const executable = lsofStub();
    writeFileSync(executable, `#!/usr/bin/env node
const fs = require('node:fs');
const file = ${JSON.stringify(file)}, tree = ${JSON.stringify(tree)};
const replacement = ${JSON.stringify(replacement)};
if (replacement === 'head') {
  require('node:child_process').execFileSync(${JSON.stringify(realGit)}, ['-C', ${JSON.stringify(fixture.wt)}, 'update-ref', 'HEAD', 'main']);
} else if (replacement === 'rewrite') {
  fs.writeFileSync(file, tree);
} else {
  fs.renameSync(file, file + '.original');
  if (replacement === 'regular') fs.writeFileSync(file, tree);
  if (replacement === 'symlink') fs.symlinkSync(file + '.original', file);
  fs.unlinkSync(file + '.original');
}
process.stdout.write('p4242\\ncidle\\nfcwd\\nn/\\n');
`);
    const result = runStrict(strictArgs(fixture.wt, head), fixture.dir, strictEnv(executable));
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /recovery state|HEAD does not match/);
  });
}

for (const replacement of ["regular", "symlink", "in-place", "after-read"]) {
  await test(`AUTO_MERGE inspection rejects ${replacement} replacement while reading`, {
    skip: isWin && replacement === "symlink",
  }, async () => {
    const fs = await import("node:fs");
    const { assertCommittedAutoMerge } = await import("./worktree-auto-merge-state.mjs");
    const dir = fs.mkdtempSync(path.join(tmpdir(), "auto-merge-replacement-"));
    const file = path.join(dir, "AUTO_MERGE");
    const tree = "a".repeat(40);
    fs.writeFileSync(file, `${tree}\n`);
    let changed = false;
    try {
      assert.throws(() => assertCommittedAutoMerge(file, tree, {
        ...fs,
        lstatSync(target, options) {
          const stat = fs.lstatSync(target, options);
          if (!changed && ["regular", "symlink"].includes(replacement)) {
            changed = true;
            fs.renameSync(file, `${file}.original`);
            if (replacement === "symlink") fs.symlinkSync(`${file}.original`, file);
            else fs.writeFileSync(file, `${tree}\n`);
          }
          return stat;
        },
        readSync(...args) {
          if (replacement === "in-place") fs.writeFileSync(file, `${"b".repeat(40)}\n`);
          const count = fs.readSync(...args);
          if (replacement === "after-read") fs.writeFileSync(file, `${"b".repeat(40)}\n`);
          return count;
        },
      }));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

await test("AUTO_MERGE proof supports full SHA-256 tree IDs without accepting abbreviated IDs", async () => {
  const fs = await import("node:fs");
  const { assertCommittedAutoMerge } = await import("./worktree-auto-merge-state.mjs");
  const dir = fs.mkdtempSync(path.join(tmpdir(), "auto-merge-sha256-"));
  const file = path.join(dir, "AUTO_MERGE");
  try {
    const tree = "a".repeat(64);
    fs.writeFileSync(file, `${tree}\n`);
    assert.doesNotThrow(() => assertCommittedAutoMerge(file, tree));
    fs.writeFileSync(file, "aaaaaaa\n");
    assert.throws(() => assertCommittedAutoMerge(file, "aaaaaaa"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const state of ["empty", "nonempty", "directory", "symlink", "dangling", "lock", "merge", "unknown", "wrong-type", "admin-symlink", "shared-lock"]) {
  await test(`strict MERGE_RR recovery state: ${state}`, {
    skip: isWin && ["symlink", "dangling", "admin-symlink"].includes(state),
  }, () => {
    const fixture = repoWithWorktree({ push: true });
    const head = sh("git", ["rev-parse", "HEAD"], fixture.wt).trim();
    const admin = sh("git", ["rev-parse", "--absolute-git-dir"], fixture.wt).trim();
    const rr = path.join(admin, "MERGE_RR");
    if (state === "directory") mkdirSync(rr);
    else if (state === "symlink" || state === "dangling") {
      const target = path.join(fixture.dir, "empty-rerere");
      if (state === "symlink") writeFileSync(target, "");
      symlinkSync(target, rr);
    } else {
      writeFileSync(rr, state === "nonempty" ? `${"a".repeat(40)}\tfile\0` : "");
      if (state === "wrong-type") mkdirSync(path.join(admin, "config.worktree"));
      if (state === "admin-symlink") symlinkSync(rr, path.join(admin, "config.worktree"));
      if (state === "shared-lock") writeFileSync(path.join(admin, "sharedindex.example.lock"), "");
      if (state === "unknown") writeFileSync(path.join(admin, "UNKNOWN_RECOVERY"), "");
      if (state === "lock") writeFileSync(`${rr}.lock`, "");
      if (state === "merge") writeFileSync(path.join(admin, "MERGE_HEAD"), `${head}\n`);
    }
    const result = runStrict(strictArgs(fixture.wt, head), fixture.dir, strictEnv());
    assert.equal(result.status, state === "empty" ? 0 : 2, result.stderr);
    if (state !== "empty") assert.match(result.stderr, /recovery state/);
    assert.ok(existsSync(fixture.wt), "probe does not mutate the candidate");
  });
}

for (const replacement of ["symlink", "regular"]) {
  await test(`rerere inspection rejects ${replacement} replacement after lstat`, {
    skip: isWin && replacement === "symlink",
  }, async () => {
    const fs = await import("node:fs");
    const { assertEmptyRegularRerere } = await import("./worktree-rerere-state.mjs");
    const dir = fs.mkdtempSync(path.join(tmpdir(), "rerere-replacement-"));
    const file = path.join(dir, "MERGE_RR");
    fs.writeFileSync(file, "");
    let replaced = false;
    try {
      assert.throws(() => assertEmptyRegularRerere(file, {
        ...fs,
        lstatSync(target) {
          const stat = fs.lstatSync(target);
          if (!replaced) {
            replaced = true;
            fs.renameSync(file, `${file}.original`);
            if (replacement === "symlink") fs.symlinkSync(`${file}.original`, file);
            else fs.writeFileSync(file, "");
          }
          return stat;
        },
      }));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

await test("strictRegisteredWorktree accepts case-only filesystem path differences for the same inode and rejects symlinks", {
  skip: process.platform !== "darwin",
}, () => {
  const fixture = repoWithWorktree({ push: true });
  const head = sh("git", ["-C", fixture.wt, "rev-parse", "HEAD"], fixture.dir).trim();
  const realWt = realpathSync(fixture.wt);
  const dirPart = path.dirname(realWt);
  const basePart = path.basename(realWt);
  const flipped = path.join(dirPart, basePart.toUpperCase());
  if (flipped === realWt || !existsSync(flipped)) return;

  const caseMismatchResult = runStrict(
    ["--strict-worktree-remove", flipped, "--expected-head", head],
    fixture.dir,
    strictEnv(),
  );
  assert.equal(caseMismatchResult.status, 0, `case-only APFS path should succeed: ${caseMismatchResult.stderr}`);
  const parsed = JSON.parse(caseMismatchResult.stdout.trim());
  assert.equal(parsed.ok, true);
  assert.equal(parsed.path, realWt);

  // Also test when git worktree list itself reports a different-cased path than realpathSync.
  const bin = mkdtempSync(path.join(tmpdir(), "wt-guard-case-git-"));
  const realGit = sh("which", ["git"], fixture.dir).trim();
  const wrapper = path.join(bin, "git");
  writeFileSync(
    wrapper,
    `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const res = spawnSync(${JSON.stringify(realGit)}, args, { encoding: "utf8" });
let out = res.stdout || "";
if (args.includes("worktree") && args.includes("list") && args.includes("--porcelain")) {
  out = out.replace(${JSON.stringify("worktree " + realWt)}, ${JSON.stringify("worktree " + flipped)});
}
process.stdout.write(out);
process.stderr.write(res.stderr || "");
process.exit(Number.isInteger(res.status) ? res.status : 1);
`,
  );
  chmodSync(wrapper, 0o755);
  const wrappedResult = runStrict(
    ["--strict-worktree-remove", realWt, "--expected-head", head],
    fixture.dir,
    { ...strictEnv(), PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  );
  assert.equal(wrappedResult.status, 0, `case-only registered path should succeed: ${wrappedResult.stderr}`);

  // A different path pointing via symlink must still be refused.
  const symlinkPath = path.join(fixture.dir, "wt-alias-symlink");
  symlinkSync(realWt, symlinkPath);
  writeFileSync(
    wrapper,
    `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const res = spawnSync(${JSON.stringify(realGit)}, args, { encoding: "utf8" });
let out = res.stdout || "";
if (args.includes("worktree") && args.includes("list") && args.includes("--porcelain")) {
  out = out.replace(${JSON.stringify("worktree " + realWt)}, ${JSON.stringify("worktree " + symlinkPath)});
}
process.stdout.write(out);
process.stderr.write(res.stderr || "");
process.exit(Number.isInteger(res.status) ? res.status : 1);
`,
  );
  const symlinkResult = runStrict(
    ["--strict-worktree-remove", realWt, "--expected-head", head],
    fixture.dir,
    { ...strictEnv(), PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  );
  assert.equal(symlinkResult.status, 2, "symlink registered path must be refused");
  assert.match(symlinkResult.stderr, /not an exactly registered worktree/);
});
