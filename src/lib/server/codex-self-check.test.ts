import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { CODEX_BOOTSTRAP_SCHEMAS, codexSelfCheckCandidate, discoverCodexRuntime } from "../codex-compatibility.ts";
import { fakeCodexCliSource } from "../testing/fake-codex-cli.ts";
import { runCodexSelfCheck } from "./codex-self-check.ts";

// The check makes its folder in the temp directory, so give it one to itself
// and look at what is left there.
const root = await mkdtemp(path.join(tmpdir(), "cave-self-check-test-"));
const temp = path.join(root, "tmp");
const previous = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
const log = path.join(root, "log.jsonl");
const cli = path.join(root, "codex.cjs");
await writeFile(cli, fakeCodexCliSource({ logFile: log }));
await import("node:fs/promises").then(({ mkdir }) => mkdir(temp));
Object.assign(process.env, { TMPDIR: temp, TEMP: temp, TMP: temp });
after(async () => {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(root, { recursive: true, force: true });
});

const launch = { command: process.execPath, fixedArgs: [cli] };
const baseEnv = { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) } as unknown as NodeJS.ProcessEnv;
const report = await discoverCodexRuntime(launch, 20_000, baseEnv);
const schema = codexSelfCheckCandidate(report, [{ source: "builtin", schemas: CODEX_BOOTSTRAP_SCHEMAS }]);
assert.ok(schema, "0.180.0 has no entry in Cave, so it is a version to check");

const check = (mode: string, timeoutMs?: number) => runCodexSelfCheck({
  ...launch,
  env: { ...baseEnv, FAKE_CODEX_MODE: mode },
  capabilities: report.capabilities,
  schema,
  timeoutMs,
});

test("a version Cave can read passes, including resume and the warm server", async () => {
  assert.deepEqual(await check("ok"), { outcome: "passed", resume: true, warm: true });
});

test("new kinds of event don't fail a version whose replies are still readable", async () => {
  assert.deepEqual(await check("extra-events"), { outcome: "passed", resume: true, warm: true });
});

for (const [mode, reason] of [
  ["renamed", "reply"],
  ["no-reply", "reply"],
  ["no-tool", "tool"],
  ["no-usage", "usage"],
  ["bad-session", "session"],
  ["raw-thinking", "raw-thinking"],
  ["drops-effort", "effort"],
  ["crash", "exit-code"],
]) {
  test(`a version that fails with ${mode} is not used directly`, async () => {
    assert.deepEqual(await check(mode), { outcome: "failed", reason });
  });
}

test("a check that couldn't run is not held against the version", async () => {
  assert.deepEqual(await check("crash-early"), { outcome: "inconclusive", reason: "not-reached" });
  assert.deepEqual(await check("hang", 1_500), { outcome: "inconclusive", reason: "timed-out" });
  assert.deepEqual(
    await runCodexSelfCheck({ command: path.join(root, "missing"), fixedArgs: [], env: baseEnv, capabilities: report.capabilities, schema }),
    { outcome: "inconclusive", reason: "not-reached" },
  );
});

test("a broken resume or warm server turns off only that part", async () => {
  assert.deepEqual(await check("resume-broken"), { outcome: "passed", resume: false, warm: true });
  assert.deepEqual(await check("warm-broken"), { outcome: "passed", resume: true, warm: false });
  assert.deepEqual(await check("warm-not-live"), { outcome: "passed", resume: true, warm: false }, "a reply that arrives all at once isn't live text");
});

test("the check uses a throwaway home, sends web traffic nowhere and cleans up", async () => {
  const runs = (await readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; checking: boolean; env: string[] });
  assert.ok(runs.length > 0 && runs.every((run) => run.checking));
  for (const name of ["CODEX_HOME", "HOME", "HTTPS_PROXY", "https_proxy", "ALL_PROXY"]) {
    assert.ok(runs.every((run) => run.env.includes(name)), `${name} is always set`);
  }
  const fresh = runs.find((run) => run.args[0] === "exec" && run.args[1] !== "resume");
  assert.ok(fresh?.args.join(" ").includes("--sandbox read-only"), "the check never gives Codex write access");
  assert.deepEqual(await readdir(temp), [], "no folders are left behind, after passes, failures and a hang");
});
