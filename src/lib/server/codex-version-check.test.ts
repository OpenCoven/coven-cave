import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { CODEX_BOOTSTRAP_SCHEMAS, resolveCodexSchema, type CodexRuntimeReport } from "../codex-compatibility.ts";
import type { CodexSelfCheckInput, CodexSelfCheckResult } from "./codex-self-check.ts";
import {
  clearCodexVersionChecks,
  codexSelfCheckEnabled,
  discoverUsableCodexRuntime,
  distrustCodexVersion,
  type CodexVersionCheckDeps,
} from "./codex-version-check.ts";

const root = await mkdtemp(path.join(tmpdir(), "cave-version-check-"));
after(() => rm(root, { recursive: true, force: true }));
const storePath = path.join(root, "codex-self-check.json");
const DAY = 24 * 60 * 60_000;
const PASSED: CodexSelfCheckResult = { outcome: "passed", resume: true, warm: true };

let clock = 1_000_000;
let binary = "binary-one";
let checks: CodexSelfCheckInput[] = [];
beforeEach(async () => {
  clock = 1_000_000;
  binary = "binary-one";
  checks = [];
  clearCodexVersionChecks();
  await rm(storePath, { force: true });
});

function installed(version: string | null, capabilities: Partial<CodexRuntimeReport["capabilities"]> = {}): CodexRuntimeReport {
  return { version, capabilities: { jsonEvents: true, resume: true, resumeJson: true, config: true, ...capabilities } };
}

async function discover(
  report: CodexRuntimeReport,
  result: CodexSelfCheckResult | (() => Promise<CodexSelfCheckResult>) = PASSED,
  deps: CodexVersionCheckDeps = {},
) {
  const found = await discoverUsableCodexRuntime(
    { command: "codex", fixedArgs: [], env: { PATH: "/bin", OPENAI_API_KEY: "secret" } as unknown as NodeJS.ProcessEnv },
    {
      probe: async () => report,
      sources: async () => [{ source: "builtin", schemas: CODEX_BOOTSTRAP_SCHEMAS }],
      identity: async () => binary,
      check: async (input) => {
        checks.push(input);
        return typeof result === "function" ? result() : result;
      },
      storePath,
      now: () => clock,
      waitMs: 500,
      ...deps,
    },
  );
  return { ...found, resolution: resolveCodexSchema(found.report, found.sources) };
}

test("a new version is checked once, then used directly, also after a restart", async () => {
  const first = await discover(installed("0.180.0"));
  assert.ok(first.resolution.ok && first.resolution.source === "self-check");
  assert.equal(first.report.capabilities.appServer, true);
  clearCodexVersionChecks();
  clock += 400 * DAY;
  assert.ok((await discover(installed("0.180.0"))).resolution.ok);
  assert.equal(checks.length, 1);
});

test("any later stable version works the same way, with no entry in Cave", async () => {
  for (const version of ["0.181.0", "0.250.3", "1.0.0", "2.4.0"]) {
    assert.ok((await discover(installed(version))).resolution.ok, version);
  }
});

test("a pass covers only the version that was checked", async () => {
  const { sources } = await discover(installed("0.180.0"));
  assert.equal(resolveCodexSchema(installed("0.180.1"), sources).ok, false);
});

test("an updated or replaced program is checked again", async () => {
  await discover(installed("0.180.0"));
  binary = "binary-two";
  await discover(installed("0.180.0"));
  await discover(installed("0.181.0"));
  assert.equal(checks.length, 3);
});

test("versions Cave knows, previews, very old versions and broken installs are never checked", async () => {
  assert.ok((await discover(installed("0.179.4"))).resolution.ok);
  for (const report of [installed("0.181.0-alpha.2"), installed("0.100.0"), installed(null), installed("0.181.0", { jsonEvents: false })]) {
    assert.equal((await discover(report)).resolution.ok, false, String(report.version));
  }
  assert.equal(checks.length, 0);
});

test("a failed version stays on Coven for a day, then gets another look", async () => {
  assert.equal((await discover(installed("0.180.0"), { outcome: "failed", reason: "reply" })).resolution.ok, false);
  clock += DAY - 1;
  assert.equal((await discover(installed("0.180.0"))).resolution.ok, false);
  assert.equal(checks.length, 1);
  clock += 1;
  assert.ok((await discover(installed("0.180.0"))).resolution.ok);
});

test("a check that couldn't run is tried again after ten minutes and never saved", async () => {
  const unable: CodexSelfCheckResult = { outcome: "inconclusive", reason: "timed-out" };
  assert.equal((await discover(installed("0.180.0"), unable)).resolution.ok, false);
  await assert.rejects(readFile(storePath));
  clock += 10 * 60_000 - 1;
  await discover(installed("0.180.0"));
  assert.equal(checks.length, 1);
  clock += 1;
  assert.ok((await discover(installed("0.180.0"))).resolution.ok);
});

test("a slow check doesn't hold up a message, and messages share it", async () => {
  let finish!: (result: CodexSelfCheckResult) => void;
  const slow = new Promise<CodexSelfCheckResult>((resolve) => { finish = resolve; });
  const waiting = await Promise.all([1, 2, 3].map(() => discover(installed("0.180.0"), () => slow, { waitMs: 20 })));
  assert.ok(waiting.every((found) => !found.resolution.ok));
  assert.equal(checks.length, 1);
  finish(PASSED);
  assert.ok((await discover(installed("0.180.0"))).resolution.ok);
  assert.equal(checks.length, 1);
});

test("a crash inside the check falls back to Coven", async () => {
  const found = await discover(installed("0.180.0"), async () => { throw new Error("no"); });
  assert.equal(found.resolution.ok, false);
});

test("parts that failed the check stay off", async () => {
  const found = await discover(installed("0.180.0"), { outcome: "passed", resume: false, warm: false });
  assert.ok(found.resolution.ok);
  assert.equal(found.report.capabilities.resumeJson, false);
  assert.equal(found.report.capabilities.appServer, false);
});

test("an unreadable real reply overrules a pass until Codex changes", async () => {
  await discover(installed("0.180.0"));
  await distrustCodexVersion("0.180.0", storePath);
  clock += 400 * DAY;
  assert.equal((await discover(installed("0.180.0"))).resolution.ok, false);
  assert.equal(checks.length, 1);
  binary = "binary-two";
  assert.ok((await discover(installed("0.180.0"))).resolution.ok);
});

test("the answer survives a missing folder, and a folder that can't be written", async () => {
  const fresh = path.join(root, "new", "deeper", "codex-self-check.json");
  await discover(installed("0.180.0"), PASSED, { storePath: fresh });
  clearCodexVersionChecks();
  assert.ok((await discover(installed("0.180.0"), PASSED, { storePath: fresh })).resolution.ok);
  assert.equal(checks.length, 1);

  clearCodexVersionChecks();
  const blocked = path.join(storePath, "file-in-a-file.json");
  await writeFile(storePath, "not a folder");
  await discover(installed("0.180.0"), PASSED, { storePath: blocked });
  assert.ok((await discover(installed("0.180.0"), PASSED, { storePath: blocked })).resolution.ok);
  assert.equal(checks.length, 2, "checked once, not once per message");
  await distrustCodexVersion("0.180.0", blocked);
  assert.equal((await discover(installed("0.180.0"), PASSED, { storePath: blocked })).resolution.ok, false);
});

test("a damaged record means checking again", async () => {
  for (const damaged of ["{", "[]", '{"entries":[{"key":"x","passed":true}]}']) {
    clearCodexVersionChecks();
    checks = [];
    await writeFile(storePath, damaged);
    assert.ok((await discover(installed("0.180.0"))).resolution.ok);
    assert.equal(checks.length, 1, damaged);
  }
});

test("Cave's keys never reach the check, and the record holds no paths or output", async () => {
  await discover(installed("0.180.0"));
  assert.equal(checks[0]?.env.OPENAI_API_KEY, undefined);
  const saved = JSON.parse(await readFile(storePath, "utf8")) as { entries: object[] };
  assert.deepEqual(Object.keys(saved.entries[0]!).sort(), ["checkedAt", "key", "passed", "resume", "revision", "version", "warm"]);
});

test("the check can be switched off", async () => {
  assert.equal(codexSelfCheckEnabled({}), true);
  for (const off of ["0", "false", "OFF", " no "]) assert.equal(codexSelfCheckEnabled({ COVEN_CAVE_CODEX_SELF_CHECK: off }), false);
  process.env.COVEN_CAVE_CODEX_SELF_CHECK = "0";
  try {
    assert.equal((await discover(installed("0.180.0"))).resolution.ok, false);
    assert.equal(checks.length, 0);
  } finally {
    delete process.env.COVEN_CAVE_CODEX_SELF_CHECK;
  }
});
