import assert from "node:assert/strict";
import test from "node:test";
import { readAgySetupStatus, runAgySetupAction, type AgySetupDependencies } from "./agy-setup.ts";

const CASK_REAL = "/opt/homebrew/Caskroom/antigravity-cli/1.5.27,6126849739325440/.homebrew-command-wrappers/agy";

function deps(overrides: Partial<AgySetupDependencies> & { installed?: "cask" | "script" | null } = {}) {
  const calls: Array<{ command: string; args: string[] }> = [];
  let installed = overrides.installed === undefined ? "cask" : overrides.installed;
  const base: AgySetupDependencies = {
    platform: "darwin",
    home: "/Users/me",
    env: () => ({ ...process.env, PATH: "/usr/bin" }),
    resolveAgy: () => installed === "cask" ? "/opt/homebrew/bin/agy" : installed === "script" ? "/Users/me/.local/bin/agy" : null,
    realPath: (file) => file === "/opt/homebrew/bin/agy" ? CASK_REAL : file,
    brew: () => "/opt/homebrew/bin/brew",
    preflight: async () => ({ state: "ready", version: "1.5.27" }),
    run: async (command, args) => {
      calls.push({ command, args });
      if (args[0] === "install") installed = "cask";
      return { code: 0, signal: null, output: "" };
    },
  };
  return { deps: { ...base, ...overrides }, calls };
}

test("a Homebrew cask install can be updated; its version and sign-in come from the preflight", async () => {
  const status = await readAgySetupStatus(deps().deps);
  assert.equal(status.source, "homebrew");
  assert.equal(status.version, "1.5.27");
  assert.equal(status.signIn, "signed-in");
  assert.equal(status.canUpdate, true);
  assert.equal(status.canInstall, false);
  assert.equal(status.belowFloor, false);
});

test("an install-script install is never updated by Cave", async () => {
  const { deps: d, calls } = deps({ installed: "script" });
  const status = await readAgySetupStatus(d);
  assert.equal(status.source, "install-script");
  assert.equal(status.canUpdate, false);
  const result = await runAgySetupAction("update", d);
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.code, "not_available");
  assert.equal(calls.length, 0, "no process runs");
});

test("signed out and outdated preflights reach the status", async () => {
  const signedOut = await readAgySetupStatus(deps({ preflight: async () => ({ state: "signed_out", version: "1.5.27" }) }).deps);
  assert.equal(signedOut.signIn, "signed-out");
  const outdated = await readAgySetupStatus(deps({ preflight: async () => ({ state: "outdated", version: "1.5.10" }) }).deps);
  assert.equal(outdated.belowFloor, true);
  assert.match(outdated.guidance, /needs 1\.5\.22 or later/);
});

test("update runs exactly `brew upgrade --cask antigravity-cli`, never agy itself", async () => {
  const { deps: d, calls } = deps();
  const result = await runAgySetupAction("update", d);
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ command: "/opt/homebrew/bin/brew", args: ["upgrade", "--cask", "antigravity-cli"] }]);
});

test("install runs `brew install --cask antigravity-cli` only when AGY is missing and Homebrew exists", async () => {
  const { deps: d, calls } = deps({ installed: null });
  const before = await readAgySetupStatus(d);
  assert.equal(before.canInstall, true);
  const result = await runAgySetupAction("install", d);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.status.source, "homebrew");
  assert.deepEqual(calls, [{ command: "/opt/homebrew/bin/brew", args: ["install", "--cask", "antigravity-cli"] }]);

  const noBrew = deps({ installed: null, brew: () => null });
  assert.equal((await readAgySetupStatus(noBrew.deps)).canInstall, false);
  assert.equal((await runAgySetupAction("install", noBrew.deps)).ok, false);
  assert.equal(noBrew.calls.length, 0);

  const linux = deps({ installed: null, platform: "linux" });
  assert.equal((await readAgySetupStatus(linux.deps)).canInstall, false);
});

test("a failing brew reports the command to run, and a second action waits for the first", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { deps: d } = deps({
    run: async () => {
      await gate;
      return { code: 1, signal: null, output: "Error: something" };
    },
  });
  const first = runAgySetupAction("update", d);
  await new Promise((resolve) => setImmediate(resolve));
  const second = await runAgySetupAction("update", d);
  assert.equal(second.ok === false && second.code, "busy");
  release();
  const result = await first;
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.code, "failed");
  assert.match(result.ok === false ? result.error : "", /brew upgrade --cask antigravity-cli/);
  assert.doesNotMatch(result.ok === false ? result.error : "", /something/, "brew output is not echoed");
});
