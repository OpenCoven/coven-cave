import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { setTimeout as delay } from "node:timers/promises";

import { createSourceReconciler } from "./reconcile-linked-source.mjs";
import { watchCompiledStyles } from "./watch-compiled-styles.mjs";
import { parse } from "yaml";
import { BRANCH_CAP } from "./enforce-branch-cap.mjs";
import { selectCanonicalUiRelease } from "./select-canonical-ui-release.mjs";

const update = fileURLToPath(new URL("./update-canonical-ui.mjs", import.meta.url));
const checksum = bytes => createHash("sha256").update(bytes).digest("hex");

test("release retries preserve a pin and failed updates restore the consumer files", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-ui-update-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = path.dirname(path.dirname(update));
  const manifest = JSON.parse(await readFile(path.join(repository, "package.json"), "utf8"));
  const archive = path.join(repository, manifest.dependencies["@opencoven/ui"].slice(5));
  const bytes = await readFile(archive);
  const sha = checksum(bytes);
  const version = path.basename(archive).slice("opencoven-ui-".length, -4);
  const original = JSON.stringify({ dependencies: {} }, null, 2) + "\n";
  await writeFile(path.join(root, "package.json"), original);
  const url = "https://example.invalid/verified-release.tgz";
  const pinnedResolution = `    resolution: {integrity: sha512-dGVzdA==, tarball: ${url}}`;
  const priorLock = `packages:\n  verified:\n${pinnedResolution}\n`;
  await writeFile(path.join(root, "pnpm-lock.yaml"), priorLock);
  await writeFile(path.join(root, "resolved.yaml"), `packages:\n  verified:\n    resolution: {tarball: ${url}}\n  next: {}\n`);

  // Fault injection is local to this script test. Production consumers separately
  // run a real frozen install, build, and browser verification.
  const bin = path.join(root, "bin");
  await mkdir(bin);
  const mock = path.join(bin, process.platform === "win32" ? "pnpm.cmd" : "pnpm");
  const windows = process.platform === "win32";
  await writeFile(mock, windows ? '@echo off\ncopy /Y resolved.yaml pnpm-lock.yaml >NUL\nexit /b %PNPM_TEST_STATUS%\n' : '#!/bin/sh\ncp resolved.yaml pnpm-lock.yaml\nexit "$PNPM_TEST_STATUS"\n');
  await chmod(mock, 0o755);
  const call = (expected, digest = sha, status = 0) => spawnSync(process.execPath, [update, archive, digest, expected], {
    cwd: root, encoding: "utf8", env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, PNPM_TEST_STATUS: String(status) },
  });
  const output = path.join(root, "vendor/opencoven-ui");
  assert.notEqual(call(version, "0".repeat(64)).status, 0);
  assert.notEqual(call("0.0.0").status, 0);
  assert.notEqual(call(version, sha, 1).status, 0);
  assert.equal(await readFile(path.join(root, "package.json"), "utf8"), original);
  assert.equal(await readFile(path.join(root, "pnpm-lock.yaml"), "utf8"), priorLock);
  assert.deepEqual(await readdir(output), []);
  for (let retry = 0; retry < 2; retry++) {
    const result = call(version);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(path.join(root, "pnpm-lock.yaml"), "utf8"), priorLock + "  next: {}\n");
  }
  const target = path.join(output, path.basename(archive));
  assert.deepEqual(await readFile(target), bytes);
  await writeFile(target, "conflicting immutable version");
  assert.notEqual(call(version).status, 0);
  assert.equal(await readFile(target, "utf8"), "conflicting immutable version");
});

test("the checked release proposal recovers after a push and deduplicates retries", { skip: process.platform === "win32" }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-ui-proposal-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = path.join(root, "remote.git");
  const job = path.join(root, "job");
  const bin = path.join(root, "bin");
  await mkdir(bin);
  const git = (cwd, ...args) => {
    const result = spawnSync("git", args, { cwd, env: environment, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const environment = {
    ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1",
    PATH: bin + path.delimiter + process.env.PATH, RUNNER_TEMP: root, VERSION: "1.0.0",
    GITHUB_REPOSITORY: "fixture/cave", GITHUB_REPOSITORY_OWNER: "fixture", GH_TOKEN: "fixture",
  };
  git(root, "init", "--bare", "--initial-branch=main", origin);
  git(root, "init", "--initial-branch=main", job);
  await writeFile(path.join(job, "package.json"), "{}\n");
  await writeFile(path.join(job, "pnpm-lock.yaml"), "old\n");
  git(job, "add", ".");
  git(job, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Initial pin");
  git(job, "remote", "add", "origin", origin);
  git(job, "push", "origin", "main");

  // The read API reports the branches in the local bare remote.
  const gh = path.join(bin, "gh");
  await writeFile(gh, `#!/bin/sh
set -eu
case "$1 $2" in
  "auth setup-git") exit 0 ;;
  "api -X")
    case "$3" in
      GET)
        case "$4" in
          */branches*) test "$5" = "--paginate" && test "$6" = "--jq" || exit 2; git ls-remote --heads origin | cut -f2 | sed 's,^refs/heads/,,' ;;
          */pulls) if test -f "$RUNNER_TEMP/proposed"; then echo 1; else echo 0; fi ;;
          *) exit 2 ;;
        esac ;;
      POST) test "$FAIL_PROPOSAL" = 0 || exit 1; echo proposed >> "$RUNNER_TEMP/proposed" ;;
      *) exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac
`);
  await chmod(gh, 0o755);
  const script = fileURLToPath(new URL("./propose-canonical-ui-update.sh", import.meta.url));
  const propose = failure => spawnSync("bash", [script], {
    cwd: job, encoding: "utf8", env: { ...environment, FAIL_PROPOSAL: failure ? "1" : "0" },
  });
  const prepare = async (lock = "new\n") => {
    git(job, "switch", "main");
    await mkdir(path.join(job, "vendor/opencoven-ui"), { recursive: true });
    await writeFile(path.join(job, "vendor/opencoven-ui/ui.tgz"), Buffer.from([0, 128, 255]));
    await writeFile(path.join(job, "package.json"), '{"version":"1.0.0"}\n');
    await writeFile(path.join(job, "pnpm-lock.yaml"), lock);
  };

  const stateScript = fileURLToPath(new URL("./canonical-ui-proposal-state.mjs", import.meta.url));
  const state = () => {
    const result = spawnSync(process.execPath, [stateScript, environment.VERSION], { cwd: job, encoding: "utf8", env: environment });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  await prepare();
  const ref = "refs/heads/bot/canonical-ui-1.0.0";
  const initial = git(job, "rev-parse", "main");
  assert.equal(state(), "create");
  const occupied = Array.from({ length: BRANCH_CAP - 1 }, (_, index) => "refs/heads/fixture-" + index);
  const fillRemote = spawnSync("git", ["--git-dir", origin, "update-ref", "--stdin"], {
    env: environment, encoding: "utf8", input: occupied.map(name => "create " + name + " " + initial + "\n").join(""),
  });
  assert.equal(fillRemote.status, 0, fillRemote.stderr);
  assert.equal(state(), "deferred");
  const deferred = propose(false);
  assert.equal(deferred.status, 0, deferred.stderr);
  assert.match(deferred.stderr, /Deferred OpenCoven UI/);
  assert.equal(git(job, "ls-remote", "origin", ref), "");
  await assert.rejects(readFile(path.join(root, "proposed")), { code: "ENOENT" });
  git(root, "--git-dir", origin, "update-ref", "-d", occupied[0], initial);
  assert.equal(state(), "create");
  assert.notEqual(propose(true).status, 0);
  const pushed = git(root, "--git-dir", origin, "rev-parse", ref);
  assert.equal(state(), "recover", "the version branch occupies the last slot");
  await prepare("new \n");
  assert.notEqual(propose(false).status, 0, "a whitespace-only difference must refuse the orphan branch");
  await prepare();
  for (let retry = 0; retry < 2; retry++) {
    const result = propose(false);
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(state(), "existing");
  assert.equal(await readFile(path.join(root, "proposed"), "utf8"), "proposed\n");
  assert.equal(git(root, "--git-dir", origin, "rev-parse", ref), pushed);
});

test("linked source recovers missed edit, add and removal events", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-linked-source-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filename = path.join(root, "button.tsx");
  await writeFile(filename, "first");
  const changes = [];
  const reconcile = await createSourceReconciler(root, async file => { changes.push(file); });
  await writeFile(filename, "other");
  await mkdir(path.join(root, "styles"));
  await writeFile(path.join(root, "styles", "coven.css"), "body{}");
  await reconcile();
  assert.deepEqual(changes.sort(), ["button.tsx", "styles", path.join("styles", "coven.css")].sort());
  changes.length = 0;
  await reconcile();
  assert.deepEqual(changes, []);
  await rm(filename);
  await reconcile();
  assert.deepEqual(changes, ["button.tsx"]);
});

test("the linked mirror handles a file becoming a directory and back again", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-linked-paths-"));
  const upstream = path.join(root, "upstream");
  const producer = path.join(upstream, "packages/ui");
  const source = path.join(producer, "src");
  const cave = path.join(root, "cave");
  const installed = path.join(cave, "node_modules/@opencoven/ui");
  await mkdir(source, { recursive: true });
  await mkdir(installed, { recursive: true });
  for (const directory of [producer, installed]) {
    await writeFile(path.join(directory, "package.json"), JSON.stringify({ name: "@opencoven/ui" }));
  }
  const input = path.join(source, "sample");
  const output = path.join(cave, ".coven-ui-dev/src/sample");
  await writeFile(input, "original");
  // Bound the fake server lifetime so a supervisor crash cannot hold the test runner open.
  await writeFile(path.join(cave, "server.ts"), "setTimeout(() => {}, 30000);\n");
  const runner = fileURLToPath(new URL("./dev-canonical-ui.mjs", import.meta.url));
  const child = spawn(process.execPath, [runner, upstream], { cwd: cave, stdio: ["ignore", "ignore", "pipe"] });
  let diagnostics = "";
  child.stderr.on("data", chunk => { diagnostics += chunk; });
  const exited = new Promise(resolve => child.once("exit", resolve));
  t.after(async () => {
    child.kill();
    await exited;
    await rm(root, { recursive: true, force: true });
  });
  async function expectFile(file, expected) {
    const deadline = Date.now() + 8000;
    do {
      assert.equal(child.exitCode, null, diagnostics);
      try {
        if (await readFile(file, "utf8") === expected) return;
      } catch (error) {
        if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(error.code)) throw error;
      }
      await delay(20);
    } while (Date.now() < deadline);
    assert.fail("Mirror did not publish " + file + ". " + diagnostics);
  }
  await expectFile(output, "original");
  await rm(input);
  await mkdir(path.join(input, "nested"), { recursive: true });
  await writeFile(path.join(input, "nested/button.tsx"), "nested");
  await expectFile(path.join(output, "nested/button.tsx"), "nested");
  await rm(input, { recursive: true });
  await writeFile(input, "restored");
  await expectFile(output, "restored");
});

test("linked styles publish final compiled bytes and retire removed chunks", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-linked-styles-"));
  const directory = path.join(root, "chunks");
  const manifest = path.join(root, "revisions.json");
  const filename = path.join(directory, "theme one.css");
  const url = "/_next/static/chunks/theme%20one.css";
  await mkdir(directory);
  await writeFile(filename, "body{color:green}");
  const watcher = await watchCompiledStyles(directory, manifest);
  t.after(async () => {
    await watcher.close();
    await rm(root, { recursive: true, force: true });
  });
  async function waitFor(expected) {
    const deadline = Date.now() + 5000;
    do {
      const actual = JSON.parse(await readFile(manifest, "utf8"));
      if (JSON.stringify(actual) === JSON.stringify(expected)) return;
      await delay(20);
    } while (Date.now() < deadline);
    assert.deepEqual(JSON.parse(await readFile(manifest, "utf8")), expected);
  }
  await waitFor({ [url]: checksum("body{color:green}") });
  await writeFile(path.join(directory, "runtime.js"), "unrelated");
  for (const css of ["body{color:red}", "body{color:blue}", "body{color:red}"]) {
    await writeFile(filename, css);
    await waitFor({ [url]: checksum(css) });
  }
  await rm(filename);
  await waitFor({});
});

test("linked UI development restarts after a locked dependency changes or disappears", { skip: process.platform === "win32" }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-linked-ui-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const upstream = path.join(root, "upstream");
  const producer = path.join(upstream, "packages/ui");
  const cave = path.join(root, "cave");
  const installed = path.join(cave, "node_modules/@opencoven/ui");
  const current = path.join(installed, "node_modules/fixture-peer");
  const previous = path.join(root, "old-peer");
  const link = path.join(cave, ".coven-ui-dev/node_modules/fixture-peer");
  for (const dir of [path.join(producer, "src"), current, previous, path.dirname(link)]) await mkdir(dir, { recursive: true });
  const manifest = JSON.stringify({ name: "@opencoven/ui", peerDependencies: { "fixture-peer": "*" } });
  await writeFile(path.join(producer, "package.json"), manifest);
  await writeFile(path.join(installed, "package.json"), manifest);
  await writeFile(path.join(producer, "src/index.ts"), "export {};\n");
  await writeFile(path.join(cave, "server.ts"), "process.exitCode = process.env.COVEN_UI_PREVIEW === '1' ? 0 : 1;\n");
  const runner = fileURLToPath(new URL("./dev-canonical-ui.mjs", import.meta.url));
  const start = () => spawnSync(process.execPath, [runner, upstream], { cwd: cave, encoding: "utf8" });
  for (const old of [previous, path.join(root, "removed-peer")]) {
    await symlink(old, link, "dir");
    const result = start();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await realpath(link), await realpath(current));
    await rm(link);
  }
  await writeFile(link, "local file");
  assert.notEqual(start().status, 0);
  assert.equal(await readFile(link, "utf8"), "local file");
});

test("stable release selection handles pagination, promotion and newer Cave candidates", () => {
  const release = tag => ({ tag_name: "ui-v" + tag, draft: false, prerelease: false });
  const pin = version => "file:vendor/opencoven-ui/opencoven-ui-" + version + ".tgz";
  const stable = release("0.1.10");
  const pages = [[release("0.1.9"), { ...release("0.1.12"), draft: true }], [
    { ...release("0.1.11"), prerelease: true }, release("0.2.0-preview.1"), stable,
  ]];
  assert.deepEqual(selectCanonicalUiRelease(pages, pin("0.1.9")), stable);
  assert.deepEqual(selectCanonicalUiRelease(pages, pin("0.1.10-cave.1")), stable);
  assert.deepEqual(selectCanonicalUiRelease(pages, pin("0.1.10")), stable);
  assert.equal(selectCanonicalUiRelease(pages, pin("0.1.11-cave.1")), null);
  assert.equal(selectCanonicalUiRelease([], pin("0.1.9")), null);
  assert.throws(() => selectCanonicalUiRelease(pages, "latest"), /package pin/);
});

test("release eligibility gates the consumer suite and the credentialed proposal", async () => {
  const workflow = parse(await readFile(new URL("../.github/workflows/sync-canonical-ui.yml", import.meta.url), "utf8"));
  const steps = workflow.jobs.propose.steps;
  const check = steps.find(step => step.id === "proposal");
  const verify = steps.find(step => step.name === "Verify the pinned consumer");
  const publish = steps.find(step => step.name === "Propose one checked update per release");
  assert.ok(steps.indexOf(check) < steps.indexOf(verify) && steps.indexOf(verify) < steps.indexOf(publish));
  assert.deepEqual(workflow.permissions, { contents: "read", "pull-requests": "read" });
  assert.equal(check.env.GH_TOKEN, "${{ github.token }}");
  assert.match(check.run, /node scripts\/canonical-ui-proposal-state\.mjs/);
  assert.equal(verify.if, "steps.proposal.outputs.state == 'create' || steps.proposal.outputs.state == 'recover'");
  assert.equal(publish.if, verify.if);
  assert.equal(publish.env.GH_TOKEN, "${{ secrets.CANONICAL_UI_SYNC_TOKEN }}");
});

test("the no-op path requires the vendored bytes, package pin, importer, snapshot and resolution integrity", async () => {
  const { pinMatches } = await import("./canonical-ui-pin-matches.mjs");
  const { readFileSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const read = (file, ...args) => readFileSync(new URL(file, root), ...args);
  const pin = JSON.parse(read("package.json")).dependencies["@opencoven/ui"];
  const version = pin.match(/opencoven-ui-(\d+\.\d+\.\d+)\.tgz$/)[1];
  const sha = createHash("sha256").update(read(pin.slice(5))).digest("hex");
  assert.equal(pinMatches(version, sha, read), true);
  assert.equal(pinMatches("999.0.0", sha, read), false);
  assert.equal(pinMatches(version, "0".repeat(64), read), false);
  for (const damaged of [pin.slice(5), "package.json", "pnpm-lock.yaml"]) {
    assert.equal(pinMatches(version, sha, (file, ...args) => file === damaged ? Buffer.from("{}") : read(file, ...args)), false);
  }
});
