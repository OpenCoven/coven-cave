import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  removeResearchRestoreDirectoryDurably,
  unlinkResearchRestoreFileDurably,
  writeResearchRestoreFileDurably,
} from "./research-resource-restore-durability.ts";

let folder = "";
let steps: string[] = [];
const watch = (step: string) => { steps.push(step); };

beforeEach(async () => {
  steps = [];
  folder = await mkdtemp(path.join(os.tmpdir(), "restore-durability-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

test("a restored file is private and is swapped in only once it is fully written", async () => {
  const target = path.join(folder, "manifest.json");
  await writeFile(target, "old");
  await writeResearchRestoreFileDurably(target, "new", async (step) => {
    watch(step);
    if (step === "file-written" || step === "file-fsynced") assert.equal(await readFile(target, "utf8"), "old");
  });
  assert.deepEqual(steps, ["file-written", "file-fsynced", "renamed", "directory-fsynced"]);
  assert.equal(await readFile(target, "utf8"), "new");
  if (process.platform !== "win32") assert.equal((await stat(target)).mode & 0o777, 0o600);
});

test("a write that fails halfway keeps the old file and leaves nothing behind", async () => {
  const target = path.join(folder, "manifest.json");
  await writeFile(target, "old");
  await assert.rejects(writeResearchRestoreFileDurably(target, "new", (step) => {
    if (step === "file-fsynced") throw new Error("disk full");
  }), /disk full/);
  assert.equal(await readFile(target, "utf8"), "old");
  assert.deepEqual(await readdir(folder), ["manifest.json"]);
});

test("only a file that is already gone may be skipped when deleting", async () => {
  const target = path.join(folder, "job.json");
  await writeFile(target, "{}");
  assert.equal(await unlinkResearchRestoreFileDurably(target, watch), true);
  assert.deepEqual(steps, ["unlinked", "directory-fsynced"]);
  assert.equal(await unlinkResearchRestoreFileDurably(target, watch, { missingOk: true }), false);
  assert.equal(steps.length, 2);
  await assert.rejects(unlinkResearchRestoreFileDurably(target), { code: "ENOENT" });
  await mkdir(target);
  await assert.rejects(unlinkResearchRestoreFileDurably(target, watch, { missingOk: true }));
});

test("a folder that still holds files is not removed", async () => {
  const target = path.join(folder, "jobs");
  await mkdir(target);
  await writeFile(path.join(target, "job.json"), "{}");
  await assert.rejects(removeResearchRestoreDirectoryDurably(target, watch));
  assert.deepEqual(await readdir(target), ["job.json"]);
  await rm(path.join(target, "job.json"));
  await removeResearchRestoreDirectoryDurably(target, watch);
  assert.deepEqual(steps, ["directory-removed", "directory-fsynced"]);
  assert.deepEqual(await readdir(folder), []);
});
