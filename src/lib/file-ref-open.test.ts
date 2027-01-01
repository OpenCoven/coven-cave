import assert from "node:assert/strict";
import type { FileRefDispatch } from "./file-ref-open.ts";

const { isMarkdownRefPath, openFileRef, openToolFile, fileRefLinkTitle } = await import("./file-ref-open.ts");

// ── isMarkdownRefPath ───────────────────────────────────────────────────────
assert.equal(isMarkdownRefPath("docs/superpowers/plans/2026-08-08-calm.md"), true);
assert.equal(isMarkdownRefPath("README.MD"), true, "extension match is case-insensitive");
assert.equal(isMarkdownRefPath("notes/page.markdown"), true);
assert.equal(isMarkdownRefPath("site/page.mdx"), true);
assert.equal(isMarkdownRefPath("src/foo.ts"), false);
assert.equal(isMarkdownRefPath("src/md.ts"), false, "a path that merely contains 'md' is not markdown");

// A dispatcher that records calls; `claim` names the event a listener cancels.
function recorder(claim: string | null) {
  type Name = Parameters<FileRefDispatch>[0];
  type Init = Parameters<FileRefDispatch>[1];
  const seen: Array<{ name: Name } & Init> = [];
  return {
    seen,
    dispatch: (name: Name, init: Init) => {
      seen.push({ name, ...init });
      return name !== claim; // false == preventDefault(), i.e. claimed
    },
  };
}

// ── A claimed ref reads in chat and NEVER reaches the Code route ────────────
// Every file, not only documents (#7104): a released build has no Code room,
// so a code file clicked in chat opened nothing.
for (const ref of [{ path: "docs/plan.md", line: undefined }, { path: "src/foo.ts", line: 42 }]) {
  const rec = recorder("cave:open-chat-file");
  assert.equal(openFileRef(ref, rec.dispatch), "chat-reader");
  assert.deepEqual(rec.seen.map((e) => e.name), ["cave:open-chat-file"], "a claimed file must not also open in the Code workspace");
  assert.equal(rec.seen[0].cancelable, true, "the offer has to be cancelable to be claimable");
  assert.deepEqual(rec.seen[0].detail, ref);
}

// ── An UNCLAIMED ref still opens in the Code workspace ──────────────────────
for (const ref of [{ path: "docs/plan.md", line: 12 }, { path: "src/foo.ts", line: 42 }]) {
  const rec = recorder(null);
  assert.equal(openFileRef(ref, rec.dispatch), "code-workspace");
  assert.deepEqual(
    rec.seen.map((e) => e.name),
    ["cave:open-chat-file", "cave:open-project-file"],
    "a surface with no chat reader keeps the affordance it always had",
  );
  assert.deepEqual(rec.seen[1].detail, ref, "the line survives the fallback");
}

// ── A tool's file: an edit opens on what changed, anything else on the file ─
{
  const edit = recorder("cave:open-chat-file");
  assert.equal(openToolFile("/repo/a.ts", true, edit.dispatch), "chat-reader");
  assert.deepEqual(edit.seen.map((e) => [e.name, e.detail]), [["cave:open-chat-file", { path: "/repo/a.ts", view: "changes" }]]);
  const unclaimedEdit = recorder(null);
  openToolFile("/repo/a.ts", true, unclaimedEdit.dispatch);
  assert.deepEqual(unclaimedEdit.seen.map((e) => e.name), ["cave:open-chat-file", "cave:open-file-diff"]);
  const unclaimedRead = recorder(null);
  assert.equal(openToolFile("/repo/a.ts", false, unclaimedRead.dispatch), "code-workspace");
  assert.deepEqual(unclaimedRead.seen.map((e) => [e.name, e.detail]), [
    ["cave:open-chat-file", { path: "/repo/a.ts", view: undefined }],
    ["cave:open-project-file", { path: "/repo/a.ts" }],
  ]);
}

// ── The tooltip names the file, and no place it might not open in ───────────
assert.equal(fileRefLinkTitle({ path: "docs/plan.md" }), "Open docs/plan.md");
assert.equal(fileRefLinkTitle({ path: "src/foo.ts", line: 9 }), "Open src/foo.ts:9");

console.log("file-ref-open.test.ts: ok");
