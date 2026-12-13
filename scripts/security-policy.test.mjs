import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { additions } from "./security-conventions.mjs";
import { escapeHtml, escapeRegExp } from "../src/lib/string-literals.ts";

const rules = (text, old = "") => additions("src/example.ts", old, text).map(x => x.key[0]);
const workflow = name => parse(readFileSync(new URL("../.github/workflows/" + name, import.meta.url), "utf8"));

test("shared encoders handle repeated punctuation and leave Unicode intact", () => {
  assert.equal(escapeHtml(`<&"'>`.repeat(2) + "🌿"), "&lt;&amp;&quot;&#39;&gt;".repeat(2) + "🌿");
  const literal = "a.*+?^$()[]{}|\\🌿".repeat(2);
  assert.ok(new RegExp(escapeRegExp(literal), "u").test(literal));
  assert.equal(escapeHtml(""), "");
});

test("conventions compare syntax and counts without executing source", () => {
  const expression = "const x = /(?:ab+)+/;";
  assert.deepEqual(rules(expression), ["regex"]);
  assert.deepEqual(rules("// comment\n" + expression, expression), []);
  assert.deepEqual(rules(expression + expression, expression), ["regex"]);
  assert.deepEqual(rules('const x = /[+]+/; const y = "replace";'), []);
  assert.deepEqual(rules("new RegExp(`prefix${name}`)"), ["interpolation"]);
  assert.deepEqual(rules("new RegExp(`prefix${escapeRegExp(name)}`)"), []);
  assert.deepEqual(rules('function encodeText(s) { return s.replace("a","b") }'), ["encoding"]);
  assert.deepEqual(rules('const escapeText = s => s.replace(/a/,"b")'), ["encoding"]);
  assert.deepEqual(rules('const escapeText = s => s.replace(/a/g,"b")'), []);
  assert.deepEqual(rules('const encodeText = s => s.replaceAll("a","b")'), []);
  assert.deepEqual(rules("function escapeHtml(s) { return s }"), ["shared"]);
});

test("cache-free candidate convention is shared with every E2E lane", () => {
  const { jobs } = workflow("full-validation.yml");
  for (const id of ["e2e-build", "e2e", "e2e-agentic"]) {
    const { steps } = jobs[id];
    const setup = steps.find(s => s.uses?.startsWith("actions/setup-node@"));
    assert.deepEqual(setup.with, { "node-version": 24 });
    assert.ok(steps.some(s => s.run?.includes('--store-dir "$RUNNER_TEMP/pnpm-store"')));
  }
  const path = ".github/workflows/example.yml";
  const setup = "jobs:\n  build:\n    steps:\n      - uses: actions/setup-node@v4\n";
  const cached = setup + "        with: { cache: pnpm }\n";
  assert.equal(additions(path, setup, cached).length, 1);
  assert.equal(additions(path, cached, cached).length, 0);
  assert.equal(additions(path, cached, setup).length, 0);
  assert.equal(additions(path, "", setup + "      - uses: actions/cache/save@v4").length, 1);
  assert.equal(additions(path, "", setup + "      - uses: actions/cache/restore@v4").length, 0);
  assert.equal(additions(".github/actions/demo/action.yaml", "", "runs:\n  steps:\n    - uses: Swatinem/rust-cache@v2").length, 1);
});

test("PR lint uses the merge parent, with full history for branch recovery", () => {
  const { steps } = workflow("ci.yml").jobs["pr-checks"];
  assert.match(steps.find(s => s.uses?.startsWith("actions/checkout@")).with["fetch-depth"], /&& 2 \|\| 0/);
  assert.match(steps.find(s => s.run === "pnpm lint").env.CAVE_POLICY_BASE, /HEAD\^1.*origin\/main/);
});

test("staged and merge checks use git objects, independent of later edits", t => {
  const cwd = mkdtempSync(join(tmpdir(), "cave-policy-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ["GIT_INDEX_FILE", "GIT_DIR", "GIT_WORK_TREE", "CAVE_POLICY_BASE"]) delete env[key];
  const run = (cmd, args, vars = {}) => spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...env, ...vars } });
  function git(...args) {
    const r = run("git", args);
    assert.equal(r.status, 0, r.stderr);
  }
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  const file = "two words.ts";
  const write = text => writeFileSync(join(cwd, file), text);
  const cli = fileURLToPath(new URL("./check-security-policy.mjs", import.meta.url));
  write("export {};");
  git("add", file);
  git("commit", "-qm", "base");
  write("function escapeHtml(s) {return s}");
  git("add", file);
  write("export {};");
  const result = run(process.execPath, [cli, "--staged"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /two words.ts:1.*Import escapeHtml/);
  assert.equal(run(process.execPath, [cli]).status, 0);
  git("commit", "-qm", "candidate");
  // Mirror checkout followed by check-merge-tree-freshness.mjs.
  const shallow = join(cwd, "shallow");
  git("clone", "--no-local", "--depth=2", ".", shallow);
  git("-C", shallow, "fetch", "--depth=1", "origin", "+HEAD:refs/ci/fresh");
  assert.notEqual(run("git", ["-C", shallow, "rev-parse", "--verify", "HEAD^1"]).status, 0);
  const ci = spawnSync(process.execPath, [cli], {
    cwd: shallow, encoding: "utf8", env: { ...env, CAVE_POLICY_BASE: "HEAD^1" },
  });
  assert.equal(ci.status, 1);
  assert.match(ci.stderr, /two words.ts:1.*Import escapeHtml/);
});
