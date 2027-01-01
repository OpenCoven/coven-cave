import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { afterEach, beforeEach } from "node:test";

import { createResearchIndexFileAccess } from "./research-resource-index-files.ts";

class PathError extends Error {
  readonly code: string;
  constructor(code: "unsafe-path", message: string) {
    super(message);
    this.code = code;
  }
}

const files = createResearchIndexFileAccess("lexical", PathError);
const posix = { skip: process.platform === "win32" && "Windows has no POSIX file modes" };
const mode = (file: string) => statSync(file).mode & 0o777;
const unsafe = (message: RegExp) => ({ code: "unsafe-path", message });
let root: string;
let index: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "research-index-files-"));
  index = path.join(root, "index.sqlite");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a new index folder and file are readable only by their owner", posix, () => {
  const directory = path.join(root, "research", "index");
  files.ensureDirectory(directory);
  assert.equal(mode(directory), 0o700);
  assert.equal(files.ensurePrivateFile(index), true, "says it made the file");
  assert.equal(mode(index), 0o600);
  assert.equal(files.ensurePrivateFile(index), false, "and that it was there the next time");
});

test("a folder or file other people can read is refused", posix, () => {
  const directory = path.join(root, "shared");
  mkdirSync(directory);
  chmodSync(directory, 0o750);
  assert.throws(() => files.ensureDirectory(directory), unsafe(/directory must be private/));
  writeFileSync(index, "");
  chmodSync(index, 0o640);
  assert.throws(() => files.ensurePrivateFile(index), unsafe(/file must be private/));
});

test("links that lead to another folder or file are refused", posix, () => {
  const real = path.join(root, "elsewhere");
  mkdirSync(real, { mode: 0o700 });
  symlinkSync(real, path.join(root, "linked"));
  assert.throws(() => files.ensureDirectory(path.join(root, "linked")), unsafe(/unsafe/));

  const other = path.join(root, "other-file");
  writeFileSync(other, "", { mode: 0o600 });
  symlinkSync(other, index);
  assert.throws(() => files.ensurePrivateFile(index), unsafe(/unsafe/));
  rmSync(index);
  linkSync(other, index);
  assert.throws(() => files.ensurePrivateFile(index), unsafe(/unsafe/), "a second name for the same file");
});

test("the files SQLite adds beside the index are made private, and missing ones are not created", posix, () => {
  writeFileSync(index, "", { mode: 0o600 });
  writeFileSync(`${index}-wal`, "");
  chmodSync(`${index}-wal`, 0o644);
  files.hardenSqliteFiles(index);
  assert.equal(mode(`${index}-wal`), 0o600);
  assert.equal(existsSync(`${index}-shm`), false);
});

test("nothing is changed through a link, or once the safety check fails", posix, () => {
  const other = path.join(root, "other-file");
  writeFileSync(other, "");
  chmodSync(other, 0o644);
  symlinkSync(other, `${index}-wal`);
  assert.throws(() => files.hardenSqliteFiles(index), unsafe(/SQLite sidecar is unsafe/));
  assert.equal(mode(other), 0o644);

  writeFileSync(index, "");
  chmodSync(index, 0o644);
  let checks = 0;
  assert.throws(() => files.hardenSqliteFiles(index, () => { if (++checks === 2) throw new Error("folder was replaced"); }), /folder was replaced/);
  assert.equal(mode(index), 0o644);
});
