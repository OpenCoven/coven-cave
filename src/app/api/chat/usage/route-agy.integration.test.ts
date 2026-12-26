// The usage chip for an Antigravity CLI familiar (#6854), through the real
// route with a fake `agy` that replays the 1.5.27 captures: AGY's own quota
// for the selected model's group, and the local snapshot when AGY cannot
// report one. No real AGY runs.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "win32") {
  console.log("route-agy usage integration skipped on Windows (POSIX launcher)");
  process.exit(0);
}

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/fixtures/agy");
const home = await mkdtemp(path.join(tmpdir(), "cave-agy-usage-"));
const bin = path.join(home, "bin");
await mkdir(bin, { recursive: true });
const previous = {
  COVEN_HOME: process.env.COVEN_HOME,
  COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME,
  AGY_BIN: process.env.AGY_BIN,
  AGY_TEST_MODE: process.env.AGY_TEST_MODE,
};
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");

const launcher = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const read = (name) => fs.readFileSync(path.join(${JSON.stringify(fixtures)}, "1.5.27-" + name), "utf8");
if (args[0] === "models") { process.stdout.write(read("models.stdout.txt")); process.exit(0); }
if (args[0] === "usage") {
  if (process.env.AGY_TEST_MODE === "signed-out") { process.stderr.write(read("usage-signed-out.stderr.txt")); process.exit(1); }
  process.stdout.write(read("usage-partial.json")); process.exit(0);
}
process.stderr.write("unexpected agy call: " + args.join(" ") + "\\n");
process.exit(3);
`;
const launcherPath = path.join(bin, "agy");
await writeFile(launcherPath, launcher, { mode: 0o755 });
process.env.AGY_BIN = launcherPath;

try {
  const { saveConfig } = await import("@/lib/cave-config");
  const { clearAgyQuotaCache } = await import("@/lib/server/agy-quota");
  const { GET } = await import("./route.ts");
  await saveConfig({ familiars: {
    lyra: { harness: "agy", display_name: "Lyra" },
    opal: { harness: "codex", display_name: "Opal" },
  } });
  const usage = async (query: string) => {
    const response = await GET(new Request(`http://localhost/api/chat/usage?${query}`));
    assert.equal(response.status, 200);
    return (await response.json()).snapshot;
  };

  // A Gemini family reads the Gemini group, tightest bucket first.
  const gemini = await usage("familiarId=lyra&model=gemini-4-neon");
  assert.equal(gemini.source, "provider");
  assert.equal(gemini.availability, "authoritative");
  assert.deepEqual(gemini.quota, { provider: "Antigravity CLI", group: "Gemini Models" });
  assert.deepEqual(gemini.windows.quota.map((window: { title: string; remainingPercent: number }) => [window.title, window.remainingPercent]),
    [["5-hour", 94], ["weekly", 97]]);

  // A Claude family on AGY reads the Claude and GPT group, even saved with an effort.
  const claude = await usage("familiarId=lyra&model=claude-opus-5-5-high");
  assert.equal(claude.quota.group, "Claude and GPT models");
  assert.deepEqual(claude.windows.quota.map((window: { remainingPercent: number }) => window.remainingPercent), [100, 100]);

  // The runtime default reads AGY's default group.
  assert.equal((await usage("familiarId=lyra")).quota.group, "Gemini Models");

  // Signed out: the local snapshot, never an error.
  clearAgyQuotaCache();
  process.env.AGY_TEST_MODE = "signed-out";
  const signedOut = await usage("familiarId=lyra&model=gemini-4-neon");
  assert.equal(signedOut.source, "local-conversations");
  assert.equal(signedOut.quota, undefined);
  assert.equal(signedOut.windows.quota, undefined);

  // Another runtime never runs agy.
  delete process.env.AGY_TEST_MODE;
  clearAgyQuotaCache();
  process.env.AGY_BIN = path.join(bin, "missing-agy");
  const codex = await usage("familiarId=opal");
  assert.equal(codex.source, "local-conversations");

  console.log("route-agy usage integration tests passed");
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  await rm(home, { recursive: true, force: true });
}
