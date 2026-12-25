// @ts-nocheck
import assert from "node:assert/strict";
const { chatFileTarget, changedEntryFor } = await import("./chat-file-target.ts");

const root = "/repo/cave";
const files = new Set(["src/app.ts", "docs/plan.md"]);

// ── What a click in chat opens ──────────────────────────────────────────────
assert.deepEqual(chatFileTarget("src/app.ts", root, files), { path: "src/app.ts", absPath: "/repo/cave/src/app.ts", root });
assert.deepEqual(chatFileTarget("./src/app.ts", root, files), { path: "src/app.ts", absPath: "/repo/cave/src/app.ts", root });
assert.deepEqual(chatFileTarget("/repo/cave/src/app.ts", `${root}/`, files), { path: "src/app.ts", absPath: "/repo/cave/src/app.ts", root });
// A file the familiar just made isn't in the index yet, and still opens.
assert.deepEqual(chatFileTarget("/repo/cave/src/new.ts", root, files), { path: "src/new.ts", absPath: "/repo/cave/src/new.ts", root });
assert.deepEqual(chatFileTarget("src/new.ts", root, null), { path: "src/new.ts", absPath: "/repo/cave/src/new.ts", root });
// Another checkout: named in full, and its changes are read from its own folder.
assert.deepEqual(chatFileTarget("/repo/cave-two/src/app.ts", root, files), {
  path: "/repo/cave-two/src/app.ts", absPath: "/repo/cave-two/src/app.ts", root: "/repo/cave-two/src",
});
// Never built from a path that climbs out, or with nothing to resolve against.
for (const bad of ["../secrets.txt", "src/../../x.ts", "/repo/cave/../x.ts", "", "src/a\0.ts"]) {
  assert.equal(chatFileTarget(bad, root, files), null, JSON.stringify(bad));
}
assert.equal(chatFileTarget("src/app.ts", null, files), null);

// ── Which changed file it is ────────────────────────────────────────────────
const changed = [{ path: "app.ts" }, { path: "src/app.ts" }, { path: "src/ünï.ts" }];
assert.equal(changedEntryFor("/repo/cave/src/app.ts", "/repo/cave", changed)?.path, "src/app.ts");
assert.equal(changedEntryFor("/repo/cave/other.ts", "/repo/cave", changed), null);
// macOS hands out /tmp for /private/tmp: the longest matching tail decides.
assert.equal(changedEntryFor("/tmp/cave/src/app.ts", "/private/tmp/cave", changed)?.path, "src/app.ts");
assert.equal(changedEntryFor("/tmp/cave/src/myapp.ts", "/private/tmp/cave", changed), null, "a tail matches whole names only");
assert.equal(changedEntryFor("/repo/cave/src/u\u0308ni\u0308.ts", "/repo/cave", changed)?.path, "src/ünï.ts", "either Unicode spelling");
console.log("chat-file-target.test.ts: ok");
