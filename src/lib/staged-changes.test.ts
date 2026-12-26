import assert from "node:assert/strict";
import { parseStagedFiles, suggestCommitMessage, type StagedFile } from "./staged-changes.ts";

const parsed = parseStagedFiles("MM a.ts\0R  new.ts\0old.ts\0 D gone.ts\0?? fresh.ts\0UU clash.ts\0D  back.ts\0?? back.ts\0 A intent.ts\0");
assert.deepEqual(parsed, [
  { path: "a.ts", staged: "modified", unstaged: "modified" },
  { path: "new.ts", staged: "renamed", unstaged: null, renamedFrom: "old.ts" },
  { path: "gone.ts", staged: null, unstaged: "deleted" },
  { path: "fresh.ts", staged: null, unstaged: "untracked" },
  { path: "clash.ts", staged: null, unstaged: "conflicted", conflicted: true },
  { path: "back.ts", staged: "deleted", unstaged: "untracked" },
  { path: "intent.ts", staged: null, unstaged: "added" },
], "both sides of each file, one row each, and a rename's old name isn't a file of its own");

const file = (path: string, staged: StagedFile["staged"] = "modified", renamedFrom?: string): StagedFile => ({ path, staged, unstaged: null, renamedFrom });
assert.equal(suggestCommitMessage([]), "");
assert.equal(suggestCommitMessage([file("x.ts", null)]), "", "only staged files count");
assert.equal(suggestCommitMessage([file("src/app.ts")]), "Update app.ts");
assert.equal(suggestCommitMessage([file("src/app.ts", "added")]), "Add app.ts");
assert.equal(suggestCommitMessage([file("b.ts", "renamed", "a.ts")]), "Rename a.ts to b.ts");
assert.equal(suggestCommitMessage([file("lib/a.ts", "renamed", "src/a.ts")]), "Move a.ts");
assert.equal(suggestCommitMessage([file("a.ts", "deleted"), file("b.ts", "deleted")]), "Delete a.ts and b.ts");
assert.equal(suggestCommitMessage([file("src/lib/a.ts"), file("src/lib/b.ts", "added"), file("src/c.ts")]), "Update 3 files in src");
assert.equal(suggestCommitMessage([file("a.ts"), file("b.ts"), file("src/c.ts")]), "Update 3 files");

console.log("staged-changes.test.ts: ok");
