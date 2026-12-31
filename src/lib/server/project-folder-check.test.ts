import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkProjectFolder } from "./project-folder-check.ts";

const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), "folder-check-")));
const [real, other, link] = ["real", "other", "link"].map((name) => path.join(base, name));
mkdirSync(real);
mkdirSync(other);
symlinkSync(real, link, "junction");
test.after(() => rmSync(base, { recursive: true, force: true }));

test("the folder a person confirmed is the same one, also through a link", () => {
  assert.deepEqual(checkProjectFolder({ root: real, rootRealpath: real }), { state: "same", realpath: real });
  assert.deepEqual(checkProjectFolder({ root: link, rootRealpath: real }), { state: "same", realpath: real });
});

test("a link that now points elsewhere has moved", () => {
  assert.deepEqual(checkProjectFolder({ root: link, rootRealpath: other }), { state: "moved", realpath: real });
});

test("a folder that is gone, or was never confirmed, says so", () => {
  assert.deepEqual(checkProjectFolder({ root: path.join(base, "gone"), rootRealpath: real }), { state: "missing", realpath: null });
  assert.deepEqual(checkProjectFolder({ root: real, rootRealpath: "  " }), { state: "unconfirmed", realpath: real });
  assert.deepEqual(checkProjectFolder({ root: real }), { state: "unconfirmed", realpath: real });
});
