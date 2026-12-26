// `pnpm dev` builds the Touch ID helper the app ships, when it can (#7130).
// A release build still fails without it; a development server never does.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./build-folder-confirmation.mjs", import.meta.url));
const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("development tries for the helper; a build requires it", () => {
  assert.equal(scripts.predev, "node scripts/build-folder-confirmation.mjs --if-available");
  assert.match(scripts.prebuild, /^node scripts\/build-folder-confirmation\.mjs &&/);
});

// A broken toolchain, without touching this Mac's: the failed compile leaves
// any helper already built where it is.
test("a missing compiler stops a build and only informs development", { skip: process.platform !== "darwin" }, () => {
  const run = (...args) => spawnSync(process.execPath, [script, "--force", ...args], {
    encoding: "utf8", env: { ...process.env, DEVELOPER_DIR: "/nonexistent" },
  });
  assert.notEqual(run().status, 0);
  const dev = run("--if-available");
  assert.equal(dev.status, 0, dev.stderr);
  assert.match(dev.stderr, /Touch ID prompts are off in this development server/);
});
