// @ts-nocheck
/**
 * What a request sends stays data (#6303). Each route below passes something
 * from a request, or from a list on the internet, to another program. The real
 * handlers run here against stand-in programs that record exactly what they
 * were given, so a value can't turn into an option or a shell command.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

const posix = { skip: process.platform === "win32" && "the stand-in programs are POSIX scripts" };
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "request-to-program-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
const folder = (...names) => {
  const dir = path.join(scratch, ...names);
  mkdirSync(dir, { recursive: true });
  return dir;
};

const bin = folder("bin");
const log = path.join(scratch, "received");
for (const name of ["ssh", "npx", "coven", "osascript", "rg", "gh", "codex", "op"]) {
  const file = path.join(bin, name);
  // Every argument ends in a NUL, so spaces and newlines inside one still show.
  writeFileSync(file, `#!/bin/sh\nprintf '%s\\0' ${name} "$@" >> ${log}\nprintf '\\1' >> ${log}\necho stand-in\n`);
  chmodSync(file, 0o755);
}
/** The commands that ran since the last test, as `[program, ...arguments]`. */
const received = () => (existsSync(log) ? readFileSync(log, "utf8") : "")
  .split("\x01").filter(Boolean).map((run) => run.split("\0").slice(0, -1));
beforeEach(() => rmSync(log, { force: true }));

// Cave asks the login shell for its PATH. This one keeps the stand-ins first.
const shell = path.join(scratch, "shell");
writeFileSync(shell, '#!/bin/sh\necho "$PATH"\n');
chmodSync(shell, 0o755);

const workspace = folder("workspace");
Object.assign(process.env, {
  // Never the developer's own home, Cave home, projects or git config.
  HOME: folder("home"),
  SHELL: shell,
  PATH: [bin, process.env.PATH].join(path.delimiter),
  COVEN_BIN: path.join(bin, "coven"),
  COVEN_CODEX_BIN: path.join(bin, "codex"),
  COVEN_HOME: folder("coven-home"),
  COVEN_CAVE_HOME: folder("coven-home", "cave"),
  WORKSPACE_ROOT: workspace,
  CAVE_PROJECTS_PATH_OVERRIDE: path.join(scratch, "projects.json"),
  CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE: path.join(scratch, "permissions.json"),
  CAVE_PERMISSION_CONFIG_PATH_OVERRIDE: path.join(scratch, "permission-config.json"),
  GIT_CONFIG_GLOBAL: path.join(scratch, "gitconfig"),
  GIT_CONFIG_NOSYSTEM: "1",
  SKILLS_DIRECTORY_ENDPOINT: "https://skills.invalid/list",
});
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");

const { NextRequest } = await import("next/server");
const post = async (handler, body) => {
  const res = await handler(new Request("http://127.0.0.1/api/test", {
    method: "POST", headers: { "content-type": "application/json", host: "localhost" }, body: JSON.stringify(body),
  }));
  return { status: res.status, json: await res.json() };
};
const get = async (handler, params) => {
  const res = await handler(new NextRequest(`http://127.0.0.1/api/test?${new URLSearchParams(params)}`, { headers: { host: "localhost" } }));
  return { status: res.status, json: await res.json() };
};

const HOSTILE_HOSTS = ["-oProxyCommand=touch /tmp/x", "host; id", "host$(id)", "host`id`", "a b", "host\nid", "'host'"];

test("an SSH host is one plain name, after `--`", posix, async () => {
  const check = (await import("./onboarding/ssh-check/route.ts")).POST;
  const hosts = (await import("./hosts/route.ts")).POST;
  for (const host of HOSTILE_HOSTS) {
    assert.equal((await post(check, { host })).status, 400, `ssh-check refuses ${JSON.stringify(host)}`);
    assert.equal((await post(hosts, { host })).status, 400, `hosts refuses ${JSON.stringify(host)}`);
  }
  assert.deepEqual(received(), [], "a refused host never reaches ssh");

  for (const host of ["build-box.invalid", "-l"]) {
    rmSync(log, { force: true });
    await post(check, { host });
    await post(hosts, { host, cwd: "~/work; id" });
    const runs = received();
    assert.equal(runs.length, 2);
    for (const run of runs) {
      assert.equal(run[0], "ssh");
      assert.equal(run[run.indexOf("--") + 1], host, "the host comes after `--`, so it is never an option");
      assert.ok(run.includes("BatchMode=yes"), "ssh can't stop to ask for a password");
    }
    assert.deepEqual(runs[1].slice(-2), [host, "true"], "the folder is saved, not sent to ssh");
  }
});

test("only the listed coven commands run, with Cave's own arguments", posix, async () => {
  const { POST } = await import("./coven/exec/route.ts");
  for (const command of ["run", "doctor --fix", "daemon stop", "--help", "doctor;id", "__proto__", "constructor", ["doctor"]]) {
    assert.equal((await post(POST, { command })).status, 400, `refuses ${JSON.stringify(command)}`);
  }
  assert.deepEqual(received(), []);
  assert.equal((await post(POST, { command: "daemon", args: ["stop"] })).json.ok, true);
  assert.deepEqual(received(), [["coven", "daemon", "status"]]);
});

test("a folder name can't add a command to the Terminal that Cave opens", posix, async () => {
  const name = `it's "odd" $(touch PWNED) \`touch PWNED\` \\ ; touch PWNED`;
  const project = folder("workspace", name);
  const { POST } = await import("./launch/route.ts");
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  try {
    for (const body of [
      { mode: "attach", sessionId: "x; id" },
      { mode: "attach", sessionId: "--help" },
      { mode: "chat", cwd: "relative; id" },
      { mode: "chat", cwd: "/etc" },
      { mode: "other" },
    ]) assert.equal((await post(POST, body)).status, 400, `refuses ${JSON.stringify(body)}`);
    assert.deepEqual(received(), []);
    assert.equal((await post(POST, { mode: "chat", cwd: project })).status, 200);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
  const [[program, option, script]] = received();
  assert.deepEqual([program, option], ["osascript", "-e"]);
  // Read the AppleScript string back, then let a real shell run it.
  const literal = /do script "((?:[^"\\]|\\.)*)"$/.exec(script)?.[1];
  assert.ok(literal, "the command is one AppleScript string");
  const command = literal.replace(/\\(.)/g, "$1");
  rmSync(log);
  execFileSync("/bin/sh", ["-c", `${command}; pwd > "${scratch}/where"`], { cwd: scratch });
  assert.equal(readFileSync(path.join(scratch, "where"), "utf8").trim(), project);
  assert.deepEqual(received(), [["coven", "chat"]]);
  for (const dir of [scratch, project, workspace]) assert.ok(!existsSync(path.join(dir, "PWNED")), "nothing in the name ran");
});

test("a skill from the online list can't add an option", posix, async () => {
  const skills = [
    { id: "good-skill", owner: "acme", repo: "skills" },
    { id: "bad-owner", owner: "--registry=https://evil.invalid", repo: "x" },
    { id: "bad-package", package: "--config" },
    { id: "--global", owner: "acme", repo: "skills" },
    { id: "bad-shell", package: "x;id" },
  ];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ entries: skills });
  try {
    for (const route of ["install", "use"]) {
      const { POST } = await import(`./skills/directory/${route}/route.ts`);
      for (const { id } of skills.slice(1)) {
        assert.equal((await post(POST, { id })).status, 400, `${route} refuses ${id}`);
      }
      assert.deepEqual(received(), [], `${route} runs nothing for a refused skill`);
      const { status, json } = await post(POST, { id: "good-skill", agents: ["codex", "--all", "x;id"] });
      assert.equal(status, 200, JSON.stringify(json));
      assert.deepEqual(received(), [route === "install"
        ? ["npx", "--yes", "skills", "add", "acme/skills", "--skill", "good-skill", "-g", "-y", "-a", "codex"]
        : ["npx", "--yes", "skills", "use", "acme/skills", "--skill", "good-skill"]]);
      rmSync(log);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("search text and folders stay data", posix, async () => {
  const project = folder("workspace", "--upload-pack=x $(id)");
  execFileSync("git", ["init", "-q"], { cwd: project });
  writeFileSync(path.join(project, "-n.txt"), "hello");
  writeFileSync(process.env.CAVE_PROJECTS_PATH_OVERRIDE, JSON.stringify({ version: 1, projects: [
    { id: "odd", name: "odd", root: project, createdAt: "now", updatedAt: "now" },
  ] }));
  const { GET: search } = await import("./project/search/route.ts");
  for (const q of ["--pre=/bin/sh", "-f/etc/passwd", "--", "$(id)", "a\nb"]) {
    rmSync(log, { force: true });
    const { status, json } = await get(search, { root: project, q, glob: "--hidden" });
    assert.equal(status, 200, JSON.stringify(json));
    const [run] = received();
    assert.equal(run[0], "rg");
    assert.deepEqual(run.slice(run.indexOf("--")), ["--", q, "."], "the text comes after `--`, as one argument");
    assert.ok(!run.slice(0, run.indexOf("--")).includes("--hidden"), "the filter is never an option");
  }
  assert.equal((await get(search, { root: "/etc", q: "root" })).status, 403);
  assert.equal((await get(search, { root: "--help", q: "root" })).status, 400);

  const { GET: files } = await import("./project/files/route.ts");
  assert.deepEqual((await get(files, { root: project })).json.files, ["-n.txt"], "an odd folder name lists its own files");
  assert.equal((await get(files, { root: "/etc" })).status, 403);
  assert.equal((await get(files, { root: "--help" })).status, 400);
});

test("the search panel's text stays data", posix, async () => {
  const { createFileSearchProvider } = await import("../../lib/search-file-provider.ts");
  const provider = createFileSearchProvider({ activeProjectRoot: () => workspace, activeProjectId: () => "p" });
  const everything = { allowedProjectIds: null, allowedProjectRoots: null };
  await provider.query({ text: "--pre=/bin/sh", phrases: ["-f/etc/passwd"], limit: 5 }, everything);
  const [run] = received();
  assert.deepEqual(run.slice(run.indexOf("--")), ["--", "--pre=/bin/sh -f/etc/passwd", "."]);
});

test("a branch name stays one value in a GitHub lookup", posix, async () => {
  const project = folder("workspace", "branches");
  const git = (...args) => execFileSync("git", args, { cwd: project });
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/acme/app.git");
  const { createBranchPrCache, createPrUrlCache } = await import("../../lib/branch-pr-context.ts");
  const branch = "--method=DELETE $(id) -f state=x";
  await createBranchPrCache().resolve(project, branch);
  const lookup = received().at(-1);
  assert.deepEqual(lookup.slice(0, 4), ["gh", "api", "-X", "GET"]);
  assert.ok(lookup.includes(`head=acme:${branch}`), JSON.stringify(lookup));
  assert.ok(!lookup.includes("--method=DELETE"));

  rmSync(log);
  createPrUrlCache().get("https://github.com/acme/app/pull/7 --method DELETE");
  // The lookup runs behind the answer. A refused address looks nothing up.
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  for (const run of received()) assert.deepEqual(run, ["gh", "api", "-X", "GET", "repos/acme/app/pulls/7"]);
});

test("a short AI run gets the text as text", posix, async () => {
  const prompt = "--permission full; $(id)";
  const { runBoundedAssist } = await import("../../lib/server/assist-runner.ts");
  await runBoundedAssist({ prompt, timeoutMs: 20_000 });
  const [codex] = received();
  assert.deepEqual(codex.slice(0, 4), ["codex", "exec", "--sandbox", "read-only"]);
  assert.equal(codex.at(-1), "-", "the text goes in on stdin");
  assert.ok(!codex.some((arg) => arg.includes("--permission")));

  rmSync(log);
  const { runCovenOneShot } = await import("../../lib/server/coven-oneshot.ts");
  await runCovenOneShot(["run", "claude", "--permission", "read-only", "--", prompt], new AbortController().signal);
  assert.deepEqual(received(), [["coven", "run", "claude", "--permission", "read-only", "--", prompt]]);
});

test("a saved secret reference is one address, never an option", posix, async () => {
  const { resolveVaultManagedSecret, validateRef } = await import("../../lib/vault.ts");
  for (const ref of ["--account=evil", "read", "op://a/b", "op://a/b/$(id)", "op://a/b/c\n--force", "-op://a/b/c"]) {
    assert.ok(validateRef(ref), `refuses to save ${JSON.stringify(ref)}`);
    assert.equal(resolveVaultManagedSecret("REQUEST_TO_PROGRAM", { ref }), undefined);
  }
  assert.deepEqual(received(), [], "a bad reference already in the file is not read either");
  assert.equal(resolveVaultManagedSecret("REQUEST_TO_PROGRAM", { ref: "op://Dev Box/It's --odd/token" }), "stand-in");
  assert.deepEqual(received(), [["op", "read", "op://Dev Box/It's --odd/token"]]);
});

test("a sketch's file name reaches Git as one file", posix, async () => {
  const project = folder("workspace", "sketches");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: project });
  // Git would read the first as an option, and the second as "every page".
  const names = ["--ignored.html", ":(glob)*.html"];
  for (const name of [...names, "other.html"]) writeFileSync(path.join(project, name), "<p>old</p>");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "pages");
  writeFileSync(path.join(project, "other.html"), "<p>being edited</p>");
  writeFileSync(process.env.CAVE_PROJECTS_PATH_OVERRIDE, JSON.stringify({ version: 1, projects: [
    { id: "sketches", name: "sketches", root: project, createdAt: "now", updatedAt: "now" },
  ] }));

  const { upsertCanvasArtifact } = await import("../../lib/cave-canvas.ts");
  const { sha256Text } = await import("../../lib/server/canvas-project-file-guard.ts");
  const { POST } = await import("./canvas/project-file/route.ts");
  const at = "2026-01-01T00:00:00.000Z";
  for (const [index, name] of names.entries()) {
    const saved = await upsertCanvasArtifact({
      id: `sketch-${index}`, title: "Page", prompt: "page", code: "<p>new</p>", createdAt: at, updatedAt: at,
      source: {
        kind: "github", projectId: "sketches", ref: "main", projectFileHash: sha256Text("<p>old</p>"), filePath: name,
        repoUrl: "https://github.com/acme/app", url: `https://github.com/acme/app/blob/main/${encodeURIComponent(name)}`,
      },
    });
    const { status, json } = await post(POST, { artifactId: `sketch-${index}`, expectedUpdatedAt: saved.artifact.updatedAt });
    assert.equal(status, 200, `${name}: ${JSON.stringify(json)}`);
    assert.equal(readFileSync(path.join(project, name), "utf8"), "<p>new</p>");
  }
  assert.equal(readFileSync(path.join(project, "other.html"), "utf8"), "<p>being edited</p>");
});
