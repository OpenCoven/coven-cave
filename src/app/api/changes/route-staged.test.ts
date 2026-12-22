// @ts-nocheck
/**
 * Stage, unstage and commit from the chat's git chip (#7104 part 6), driven
 * through the real handlers against throwaway repositories: only what is
 * staged is committed, hooks run, and each refusal has a code the sheet can
 * offer a next step for.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "changes-staged-")));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const workspace = path.join(scratch, "workspace");
mkdirSync(workspace);
// Never the developer's own Cave home, projects or git config.
process.env.WORKSPACE_ROOT = workspace;
process.env.COVEN_HOME = path.join(scratch, "coven-home");
process.env.COVEN_CAVE_HOME = path.join(scratch, "coven-home", "cave");
process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(scratch, "projects.json");
process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE = path.join(scratch, "permissions.json");
process.env.CAVE_PERMISSION_CONFIG_PATH_OVERRIDE = path.join(scratch, "permission-config.json");
process.env.GIT_CONFIG_GLOBAL = path.join(scratch, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.COVEN_CAVE_GIT_LONG_TIMEOUT_MS = "3000";
for (const name of ["EMAIL", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) delete process.env[name];
const identity = "[user]\n\tname = Test\n\temail = test@example.com\n";
writeFileSync(process.env.GIT_CONFIG_GLOBAL, identity);

const { GET, POST } = await import("./route.ts");
const { NextRequest } = await import("next/server");

const post = async (body, headers = {}) => {
  const res = await POST(new Request("http://127.0.0.1/api/changes", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
  return { status: res.status, json: await res.json() };
};
const get = async (params) => {
  const res = await GET(new NextRequest(`http://127.0.0.1/api/changes?${new URLSearchParams(params)}`));
  return { status: res.status, json: await res.json() };
};
const view = async (dir, more = {}) => (await get({ projectRoot: dir, staged: "1", ...more })).json;
const stage = (dir, ...paths) => post({ projectRoot: dir, action: "stage", paths });
const unstage = (dir, ...paths) => post({ projectRoot: dir, action: "unstage", paths });
const commit = async (dir, message = "from the chat", seen = null, more = {}) => {
  const { token, branch } = seen ?? (await view(dir));
  return post({ projectRoot: dir, action: "commit-staged", message, token, expectedBranch: branch, ...more });
};

let count = 0;
function repo({ first = true } = {}) {
  const dir = path.join(workspace, `repo-${count++}`);
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  };
  git("init", "-q", "-b", "main");
  if (first) {
    write("a.txt", "a\n");
    write("b.txt", "b\n");
    write("old.txt", "one\ntwo\nthree\nfour\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
  }
  const hook = (name, script) => {
    writeFileSync(path.join(dir, ".git", "hooks", name), `#!/bin/sh\n${script}\n`);
    chmodSync(path.join(dir, ".git", "hooks", name), 0o755);
  };
  return { dir, git, write, hook };
}
const at = (json, file) => json.files.find((entry) => entry.path === file);

// ── 1. The view: each side of a file, and what a commit needs to know ───────
{
  const { dir, git, write } = repo();
  write("a.txt", "a staged\n");
  git("add", "a.txt");
  write("a.txt", "a staged\nand edited\n");
  write("src/new file.ts", "new\n");
  git("mv", "old.txt", "renamed.txt");
  const json = await view(dir);
  assert.equal(json.ok, true, JSON.stringify(json));
  assert.deepEqual([json.repoRoot, json.branch, json.detached, json.identity, json.operation], [dir, "main", false, true, null]);
  assert.equal(json.onDefaultBranch, true);
  assert.deepEqual([at(json, "a.txt").staged, at(json, "a.txt").unstaged], ["modified", "modified"]);
  assert.deepEqual([at(json, "src/new file.ts").staged, at(json, "src/new file.ts").unstaged], [null, "untracked"]);
  assert.deepEqual([at(json, "renamed.txt").staged, at(json, "renamed.txt").renamedFrom], ["renamed", "old.txt"]);

  const side = async (file, which) => (await view(dir, { path: file, side: which })).diff;
  assert.match(await side("a.txt", "staged"), /\+a staged\n$/);
  assert.doesNotMatch(await side("a.txt", "staged"), /and edited/);
  assert.match(await side("a.txt", "unstaged"), /\+and edited/);
  assert.match(await side("src/new file.ts", "unstaged"), /\+new/);
  assert.match(await side("renamed.txt", "staged"), /rename from old\.txt/);
  assert.equal((await get({ projectRoot: dir, staged: "1", path: "../x", side: "staged" })).status, 403);
}

// ── 2. Staging and unstaging touch the named files only ─────────────────────
{
  const { dir, git, write } = repo();
  write("a.txt", "a2\n");
  write("b.txt", "b2\n");
  write("app/[id]/page.ts", "literal\n");
  write("app/i/page.ts", "sibling\n");
  assert.equal((await stage(dir, "app/[id]/page.ts", "a.txt")).status, 200);
  assert.equal(git("diff", "--cached", "--name-only"), "a.txt\napp/[id]/page.ts\n", "a bracketed path is that file, not a pattern");
  assert.equal((await unstage(dir, "a.txt")).status, 200);
  assert.equal(git("diff", "--cached", "--name-only"), "app/[id]/page.ts\n");
  assert.equal(git("show", ":a.txt"), "a\n");
  assert.equal(execFileSync("cat", [path.join(dir, "a.txt")], { encoding: "utf8" }), "a2\n", "unstaging keeps the edit");

  git("mv", "old.txt", "renamed.txt");
  assert.equal((await unstage(dir, "renamed.txt")).status, 200);
  assert.equal(git("diff", "--cached", "--name-only"), "app/[id]/page.ts\n", "a rename leaves the index whole");
  rmSync(path.join(dir, "b.txt"));
  assert.equal((await stage(dir, "b.txt")).status, 200);
  assert.match(git("diff", "--cached", "--name-status"), /^D\tb\.txt$/m, "a deletion stages");

  for (const bad of [["../outside.txt"], ["/etc/hosts"], []]) assert.ok([400, 403].includes((await stage(dir, ...bad)).status), String(bad));
  const gone = await stage(dir, "not-changed.txt");
  assert.deepEqual([gone.status, gone.json.code], [409, "changed"]);
  const outside = path.join(scratch, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(outside, "secret.txt"), "x");
  symlinkSync(outside, path.join(dir, "link"));
  assert.equal((await stage(dir, "link/secret.txt")).status, 403, "a path through a link that leads outside");
  mkdirSync(path.join(dir, "nested"));
  execFileSync("git", ["init", "-q"], { cwd: path.join(dir, "nested") });
  writeFileSync(path.join(dir, "nested", "f"), "x");
  assert.equal((await stage(dir, "nested/")).json.code, "nested-repo");
}

// ── 3. Only the staged files are committed, on the branch you are on ────────
{
  const { dir, git, write } = repo();
  write("a.txt", "a staged\n");
  git("add", "a.txt");
  write("a.txt", "a staged\nlater\n");
  write("b.txt", "b2\n");
  write("untracked.txt", "u\n");
  const done = await commit(dir, "Subject\n\nBody # kept");
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.deepEqual([done.json.branch, done.json.files], ["main", ["a.txt"]]);
  assert.equal(done.json.headOid, git("rev-parse", "HEAD").trim());
  assert.equal(git("log", "-1", "--format=%B").trim(), "Subject\n\nBody # kept");
  assert.equal(git("show", "HEAD:a.txt"), "a staged\n");
  assert.equal(git("branch", "--list").trim(), "* main", "no branch made behind your back");
  assert.equal(git("status", "--porcelain"), " M a.txt\n M b.txt\n?? untracked.txt\n");
  assert.equal(git("diff", "--cached", "--name-only"), "");
}

// ── 4. Nothing staged, no message, and the first commit ─────────────────────
{
  const { dir, write } = repo();
  write("a.txt", "a2\n");
  const none = await commit(dir);
  assert.deepEqual([none.status, none.json.code], [409, "nothing-staged"]);
  await stage(dir, "a.txt");
  assert.equal((await commit(dir, "   ")).json.code, "message");

  const fresh = repo({ first: false });
  fresh.write("a.txt", "a\n");
  await stage(fresh.dir, "a.txt");
  await unstage(fresh.dir, "a.txt");
  assert.equal(at(await view(fresh.dir), "a.txt").unstaged, "untracked", "unstaging works before the first commit");
  await stage(fresh.dir, "a.txt");
  const first = await commit(fresh.dir, "first");
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.deepEqual(first.json.files, ["a.txt"]);
}

// ── 5. What changed since the confirmation opened ───────────────────────────
{
  const { dir, git, write } = repo();
  write("a.txt", "a2\n");
  await stage(dir, "a.txt");
  const seen = await view(dir);
  const head = git("rev-parse", "HEAD");

  write("a.txt", "a3\n");
  assert.equal((await view(dir)).token, seen.token, "an unstaged edit isn't part of the commit");
  git("add", "a.txt");
  const files = await commit(dir, "m", seen);
  assert.deepEqual([files.status, files.json.code, files.json.stale], [409, "changed", true]);
  assert.match(files.json.error, /staged files changed/i);

  git("checkout", "-q", "-b", "other");
  const moved = await commit(dir, "m", await view(dir).then((now) => ({ ...now, branch: "main" })));
  assert.equal(moved.json.code, "changed");
  assert.match(moved.json.error, /now on other, not main/);
  const now = await view(dir);
  git("commit", "-q", "--allow-empty", "-m", "someone else");
  assert.equal((await commit(dir, "m", now)).json.code, "changed", "another commit landed");
  assert.notEqual(git("rev-parse", "HEAD"), head);
  assert.equal(git("log", "-1", "--format=%s"), "someone else\n");
  assert.equal((await post({ projectRoot: dir, action: "commit-staged", message: "m" })).status, 400, "never without what was reviewed");
}

// ── 6. Hooks run, and a refusal keeps everything staged ─────────────────────
{
  const { dir, git, write, hook } = repo();
  write("a.txt", "a2\n");
  await stage(dir, "a.txt");
  hook("pre-commit", "echo 'lint: a.txt is untidy' >&2; exit 1");
  const head = git("rev-parse", "HEAD");
  const refused = await commit(dir);
  assert.deepEqual([refused.status, refused.json.code], [422, "hook"]);
  assert.match(refused.json.detail, /lint: a\.txt is untidy/);
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("diff", "--cached", "--name-only"), "a.txt\n");

  hook("pre-commit", "sleep 30");
  const slow = await commit(dir);
  assert.deepEqual([slow.status, slow.json.code], [504, "timeout"]);
  assert.equal(git("rev-parse", "HEAD"), head);

  // A formatter hook that restages its own fix: the commit has it, and the
  // index matches the commit instead of showing the old text as staged.
  hook("pre-commit", "echo tidy > a.txt; echo made > made.txt; git add a.txt made.txt");
  const tidied = await commit(dir);
  assert.equal(tidied.status, 200, JSON.stringify(tidied.json));
  assert.deepEqual(tidied.json.files, ["a.txt", "made.txt"]);
  assert.match(tidied.json.warning, /hook also committed made\.txt/);
  assert.equal(git("status", "--porcelain"), "");
}

// ── 7. A file another process stages during the hooks stays out, and staged ─
{
  const { dir, git, write, hook } = repo();
  write("a.txt", "a2\n");
  write("b.txt", "b2\n");
  await stage(dir, "a.txt");
  hook("pre-commit", "env -u GIT_INDEX_FILE git add b.txt");
  const done = await commit(dir);
  assert.deepEqual(done.json.files, ["a.txt"], JSON.stringify(done.json));
  assert.equal(git("diff", "--cached", "--name-only"), "b.txt\n");
}

// ── 8. A conflict, and an operation part-way through ────────────────────────
{
  const { dir, git, write } = repo();
  git("checkout", "-q", "-b", "side");
  write("a.txt", "side\n");
  git("commit", "-q", "-am", "side");
  git("checkout", "-q", "main");
  write("a.txt", "main\n");
  git("commit", "-q", "-am", "main edit");
  assert.throws(() => git("merge", "side"));
  const json = await view(dir);
  assert.equal(at(json, "a.txt").conflicted, true);
  assert.equal(json.operation.name, "merge");
  assert.equal(json.operation.finish, "git merge --continue");
  assert.equal(json.operation.stop, "git merge --abort");
  assert.equal((await stage(dir, "a.txt")).json.code, "conflict", "staging it would mark it resolved");
  assert.equal((await commit(dir)).json.code, "operation");

  // A conflict with no operation behind it: a stash that didn't apply.
  git("merge", "--abort");
  write("a.txt", "stashed\n");
  git("stash", "push", "-q");
  write("a.txt", "other\n");
  git("commit", "-q", "-am", "other");
  assert.throws(() => git("stash", "pop"));
  const refused = await commit(dir);
  assert.deepEqual([refused.status, refused.json.code], [409, "conflict"]);
  assert.match(refused.json.error, /a\.txt/);
}

// ── 9. A detached HEAD needs a branch, which can be made here ───────────────
{
  const { dir, git, write } = repo();
  git("checkout", "-q", "--detach");
  write("a.txt", "a2\n");
  await stage(dir, "a.txt");
  const json = await view(dir);
  assert.deepEqual([json.branch, json.detached], [null, true]);
  assert.equal((await commit(dir)).json.code, "detached");
  for (const name of ["", "-x", "bad name", "@{-1}"]) {
    assert.equal((await post({ projectRoot: dir, action: "name-branch", branch: name })).json.code, "branch-name", name);
  }
  assert.equal((await post({ projectRoot: dir, action: "name-branch", branch: "main" })).json.code, "branch-exists");
  assert.equal((await post({ projectRoot: dir, action: "name-branch", branch: "fix/café" })).status, 200);
  assert.equal(git("symbolic-ref", "--short", "HEAD"), "fix/café\n");
  assert.equal((await commit(dir)).status, 200, "the staged file came along");
  assert.equal((await post({ projectRoot: dir, action: "name-branch", branch: "another" })).json.code, "not-detached");
}

// ── 10. No identity: git's guess from the computer's name isn't used ────────
{
  const { dir, write } = repo();
  write("a.txt", "a2\n");
  await stage(dir, "a.txt");
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
  assert.equal((await view(dir)).identity, false);
  const refused = await commit(dir);
  assert.deepEqual([refused.status, refused.json.code], [409, "identity"]);
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, `${identity}\tsigningkey = /nowhere\n[gpg]\n\tformat = ssh\n[commit]\n\tgpgsign = true\n`);
  assert.equal((await commit(dir)).json.code, "signing", "your own signing setting is followed, and named when it fails");
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, identity);
}

// ── 11. A .env file's contents stay out of the view ─────────────────────────
{
  const { dir, git, write } = repo();
  write(".env.local", "TOKEN=hunter2\n");
  const before = await view(dir, { path: ".env.local", side: "unstaged" });
  git("add", ".env.local");
  const after = await view(dir, { path: ".env.local", side: "staged" });
  for (const json of [before, after]) {
    assert.equal(json.ok, true);
    assert.doesNotMatch(json.diff, /hunter2/);
  }
}

// ── 12. Project grants, and files outside the project's folder ──────────────
{
  const { dir, git, write } = repo();
  write("app/x.ts", "x\n");
  write("lib/y.ts", "y\n");
  const app = path.join(dir, "app");
  const whole = repo();
  writeFileSync(process.env.CAVE_PROJECTS_PATH_OVERRIDE, JSON.stringify({ version: 1, projects: [
    { id: "app", name: "app", root: app, createdAt: "now", updatedAt: "now" },
    { id: "whole", name: "whole", root: whole.dir, createdAt: "now", updatedAt: "now" },
  ] }));
  writeFileSync(process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE, JSON.stringify({ version: 1, projectGrants: [
    { familiarId: "nova", projectId: "app", source: "human", grantedAt: "2026-01-01T00:00:00.000Z" },
  ] }));

  const json = await view(app);
  assert.equal(at(json, "lib/y.ts").outside, true);
  assert.equal(at(json, "app/x.ts").outside, undefined);
  const refused = await stage(app, "lib/y.ts");
  assert.deepEqual([refused.status, refused.json.code], [403, "outside"]);
  assert.equal((await stage(app, "app/x.ts")).status, 200);
  git("add", "lib/y.ts");
  const mixed = await commit(app);
  assert.deepEqual([mixed.status, mixed.json.code], [403, "outside"]);
  assert.match(mixed.json.error, /lib\/y\.ts/);
  assert.equal((await unstage(app, "lib/y.ts")).status, 200, "taking it out is the way on");
  assert.equal((await commit(app, "m", null, { familiarId: "nova" })).status, 200);

  whole.write("a.txt", "a2\n");
  const denied = await post({ projectRoot: whole.dir, action: "stage", paths: ["a.txt"], familiarId: "nova" });
  assert.deepEqual([denied.status, denied.json.code], [403, "access"]);
  assert.equal((await get({ projectRoot: whole.dir, staged: "1", familiarId: "nova" })).json.code, "access");
  assert.equal(whole.git("diff", "--cached", "--name-only"), "");

  // The paired phone stays read-only until the desktop allows its edits.
  const phone = await post({ projectRoot: whole.dir, action: "stage", paths: ["a.txt"] }, { "x-coven-cave-mobile-access": "1" });
  assert.equal(phone.status, 403);
}

// ── 12b. A git that quits without reading its input is a failed command ────
// The write to it fails too, and an unhandled one stops the whole server.
{
  const { dir, write } = repo();
  const names = Array.from({ length: 3000 }, (_, i) => `some/quite/long/folder/name/to/fill/the/pipe/file-${i}.txt`);
  for (const name of names) write(name, "x");
  const fakes = path.join(scratch, "fakes");
  mkdirSync(fakes);
  const real = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(fakes, "git"), `#!/bin/sh\ncase "$*" in *pathspec-from-file*) echo "fatal: no room" >&2; exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${fakes}${path.delimiter}${before}`;
  const failed = await stage(dir, ...names);
  process.env.PATH = before;
  assert.deepEqual([failed.status, failed.json.code, failed.json.detail], [500, "failed", "fatal: no room"]);
}

// ── 13. A folder outside every allowed root ─────────────────────────────────
{
  const outside = path.join(scratch, "elsewhere");
  mkdirSync(outside);
  execFileSync("git", ["init", "-q"], { cwd: outside });
  assert.equal((await get({ projectRoot: outside, staged: "1" })).status, 403);
  assert.equal((await stage(outside, "x")).status, 403);
  assert.ok(existsSync(outside));
}

console.log("route-staged.test.ts: ok");
