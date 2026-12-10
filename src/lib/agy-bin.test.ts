import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  agyCandidateBinNames,
  agyFallbackDirs,
  agyPreflight,
  agyPreflightMessage,
  agyVersionAtLeast,
  parseAgyVersion,
  resetAgyPreflightCache,
  type AgyRunner,
} from "./agy-bin.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const noEnv = {} as NodeJS.ProcessEnv;
const fixture = (name: string) => readFileSync(path.join(here, "fixtures", "agy", `1.5.27-${name}`), "utf8");

assert.deepEqual(agyCandidateBinNames("darwin"), ["agy"]);
assert.deepEqual(agyCandidateBinNames("win32"), ["agy.exe", "agy.cmd", "agy"]);
assert.deepEqual(agyFallbackDirs("darwin", noEnv, "/home/user"), [
  "/home/user/.local/bin",
  "/opt/homebrew/bin",
  "/usr/local/bin",
]);
assert.deepEqual(
  agyFallbackDirs("win32", { LOCALAPPDATA: "C:\\Users\\user\\AppData\\Local" } as NodeJS.ProcessEnv, "C:\\Users\\user"),
  ["C:\\Users\\user\\AppData\\Local\\agy\\bin"],
);

assert.equal(parseAgyVersion("1.5.27\n"), "1.5.27");
assert.equal(parseAgyVersion("Usage of antigravity:"), null);
assert.equal(agyVersionAtLeast("1.5.27"), true);
assert.equal(agyVersionAtLeast("1.5.22"), true);
assert.equal(agyVersionAtLeast("1.5.21"), false);
assert.equal(agyVersionAtLeast("1.10.0"), true);
assert.equal(agyVersionAtLeast("0.9.99"), false);

const launch = { command: "/opt/homebrew/bin/agy", fixedArgs: [] };
type Call = { args: string[] };

function runner(responses: Record<string, { code: number | null; stdout?: string; stderr?: string }>, calls: Call[]): AgyRunner {
  return async (command, args) => {
    assert.equal(command, launch.command);
    calls.push({ args });
    const response = responses[args.join(" ")];
    assert.ok(response, `unexpected agy ${args.join(" ")}`);
    return { code: response.code, stdout: response.stdout ?? "", stderr: response.stderr ?? "" };
  };
}

{
  resetAgyPreflightCache();
  const calls: Call[] = [];
  const run = runner({
    "--version": { code: 0, stdout: "1.5.27\n" },
    "usage --json": { code: 0, stdout: fixture("usage.json") },
  }, calls);
  let clock = 1_000;
  const now = () => clock;
  assert.deepEqual(await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run, now }), { state: "ready", version: "1.5.27" });
  assert.deepEqual(calls.map((call) => call.args), [["--version"], ["usage", "--json"]],
    "the preflight never starts a model turn");
  clock += 60_000;
  assert.equal((await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run, now })).state, "ready");
  assert.equal(calls.length, 2, "a ready result is cached");
  assert.equal((await agyPreflight({ launch, env: noEnv, cacheKey: "sage", run, now })).state, "ready");
  assert.equal(calls.length, 4, "the cache is per familiar environment");
  clock += 11 * 60_000;
  await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run, now });
  assert.equal(calls.length, 6, "the cache expires");
}

{
  resetAgyPreflightCache();
  const calls: Call[] = [];
  const run = runner({
    "--version": { code: 0, stdout: "1.5.27\n" },
    "usage --json": { code: 1, stderr: fixture("usage-signed-out.stderr.txt") },
  }, calls);
  const result = await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run });
  assert.deepEqual(result, { state: "signed_out", version: "1.5.27" });
  assert.match(agyPreflightMessage(result) ?? "", /signed out\. Run `agy` in a terminal to sign in/);
  await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run });
  assert.equal(calls.length, 4, "a failure is never cached");
}

{
  resetAgyPreflightCache();
  const calls: Call[] = [];
  const run = runner({ "--version": { code: 0, stdout: "1.5.8\n" } }, calls);
  const result = await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run });
  assert.deepEqual(result, { state: "outdated", version: "1.5.8" });
  assert.match(agyPreflightMessage(result) ?? "", /older than 1\.5\.22/);
  assert.match(agyPreflightMessage(result) ?? "", /brew upgrade --cask antigravity-cli/);
  assert.ok(!/agy update/.test(agyPreflightMessage(result) ?? ""), "never suggests agy update for a cask install");
}

{
  resetAgyPreflightCache();
  const calls: Call[] = [];
  const run = runner({
    "--version": { code: null },
    "usage --json": { code: null },
  }, calls);
  const result = await agyPreflight({ launch, env: noEnv, cacheKey: "nova", run });
  assert.deepEqual(result, { state: "unknown", version: null });
  assert.equal(agyPreflightMessage(result), null, "an inconclusive preflight lets the turn run");
}

console.log("agy-bin tests passed");
