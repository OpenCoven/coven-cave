import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertRegularFileOrMissing, ensureRealDirectory, newestXRecordsFirst, pathKind } from "./x-storage.ts";

const base = mkdtempSync(path.join(tmpdir(), "x-storage-"));
const at = (name: string) => path.join(base, name);
writeFileSync(at("file"), "x");
symlinkSync(base, at("link"), "junction");
test.after(() => rmSync(base, { recursive: true, force: true }));

test("a link is never taken for the file or folder behind it", async () => {
  assert.equal(await pathKind(at("file")), "file");
  assert.equal(await pathKind(base), "directory");
  assert.equal(await pathKind(at("nothing")), "missing");
  assert.equal(await pathKind(at("link")), "other");
});

test("a missing folder is made; a file or link in its place is refused", async () => {
  await ensureRealDirectory(at("a/b"));
  assert.ok(statSync(at("a/b")).isDirectory());
  await ensureRealDirectory(at("a/b"));
  await assert.rejects(ensureRealDirectory(at("file")), /X storage path is not a directory/);
  await assert.rejects(ensureRealDirectory(at("link"), "X publication storage"), /X publication storage path .* symlink/);
});

test("a store file may be missing, but not a link or a folder", async () => {
  await assertRegularFileOrMissing(at("file"));
  await assertRegularFileOrMissing(at("nothing"));
  await assert.rejects(assertRegularFileOrMissing(at("link")), /must be a regular file/);
  await assert.rejects(assertRegularFileOrMissing(base), /must be a regular file/);
});

test("the newest record comes first and the list passed in keeps its order", () => {
  const records = [{ updatedAt: "2026-01-01" }, { updatedAt: "2026-03-01" }, { updatedAt: "2026-02-01" }];
  assert.deepEqual(newestXRecordsFirst(records).map((r) => r.updatedAt), ["2026-03-01", "2026-02-01", "2026-01-01"]);
  assert.equal(records[0].updatedAt, "2026-01-01");
});
