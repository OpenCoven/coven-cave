import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const home = realpathSync(mkdtempSync(path.join(tmpdir(), "session-security-")));
const settings = {
  COVEN_HOME: path.join(home, "coven"),
  COVEN_CAVE_HOME: path.join(home, "cave"),
  CAVE_PROJECTS_PATH_OVERRIDE: path.join(home, "projects.json"),
  WORKSPACE_ROOT: path.join(home, "work"),
};
const before = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
Object.assign(process.env, settings);
after(() => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(home, { recursive: true, force: true });
});
const { boundedInt, boundedString, isAllowedHarness, normalizeProjectRoot } = await import("./session-security.ts");

test("a session may start in an allowed folder, or where Cave runs when none is named", () => {
  const app = path.join(settings.WORKSPACE_ROOT, "app");
  mkdirSync(app, { recursive: true });
  assert.equal(normalizeProjectRoot(app), app);
  assert.equal(normalizeProjectRoot(undefined), realpathSync(process.cwd()));
});

test("a folder outside the allowed ones is refused, however it is reached", (t) => {
  const outside = path.join(home, "outside");
  mkdirSync(outside, { recursive: true });
  mkdirSync(settings.WORKSPACE_ROOT, { recursive: true });
  assert.equal(normalizeProjectRoot(outside), null);
  assert.equal(normalizeProjectRoot(`${settings.WORKSPACE_ROOT}/../outside`), null);
  assert.equal(normalizeProjectRoot(`${settings.WORKSPACE_ROOT}-other`), null);
  if (process.platform === "win32") return t.diagnostic("links need extra rights on Windows");
  const link = path.join(settings.WORKSPACE_ROOT, "link");
  symlinkSync(outside, link);
  assert.equal(normalizeProjectRoot(link), null);
});

test("a folder that is not text, or is far too long, is refused", () => {
  for (const value of [null, 7, ["/work"]]) assert.equal(normalizeProjectRoot(value), null);
  assert.equal(normalizeProjectRoot(path.join(settings.WORKSPACE_ROOT, "a/".repeat(2048))), null);
});

test("only runtimes Cave knows can be started", () => {
  assert.equal(isAllowedHarness("claude"), true);
  for (const name of ["", "Claude", "claude; rm", "__proto__"]) assert.equal(isAllowedHarness(name), false);
});

test("a missing field and a bad one are told apart", () => {
  assert.equal(boundedString(undefined, 3), undefined);
  assert.equal(boundedString(null, 3), undefined);
  assert.equal(boundedString("", 3), "");
  assert.equal(boundedString("abc", 3), "abc");
  for (const value of ["abcd", 12, {}]) assert.equal(boundedString(value, 3), null);

  assert.equal(boundedInt(null, 1, 5), undefined);
  assert.equal(boundedInt(1, 1, 5), 1);
  assert.equal(boundedInt(5, 1, 5), 5);
  for (const value of [0, 6, 2.5, Number.NaN, "3"]) assert.equal(boundedInt(value, 1, 5), null);
});
