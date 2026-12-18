// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./cave-inbox-prefs.ts", import.meta.url), "utf8");

// cave-g6ew: prefs mutations must serialize their read-modify-write. Before this,
// patchPrefs/toggleMute each did an unlocked load→merge→save, so two concurrent
// PATCHes (mute toggle from two surfaces, rapid toggles) last-writer-wins and
// silently dropped a change. A globalThis promise-chain (like withInboxLock)
// serializes them.
assert.match(src, /import \{ runProcessWrite \} from "\.\/server\/keyed-transaction-lock\.ts";/);
assert.match(src, /return runProcessWrite\("__inboxPrefsWriteChain", async \(\) => \{/);
const lock = readFileSync(new URL("./server/keyed-transaction-lock.ts", import.meta.url), "utf8");
assert.match(lock, /const processWriteChains = globalThis/, "a hot-reload-safe write chain exists on globalThis");
assert.match(lock, /const previous = processWriteChains\[key\] \?\? Promise\.resolve\(\)/);
assert.match(lock, /const next = previous\.then\(operation, operation\)/, "later mutations run even after a failure");
assert.match(lock, /processWriteChains\[key\] = next\.catch\(\(\) => undefined\)/);

assert.match(
  src,
  /function updatePrefs\([\s\S]*?runProcessWrite\("__inboxPrefsWriteChain", async \(\) => \{\s*const current = await loadPrefs\(\);\s*const patch = update\(current\);[\s\S]*?await savePrefs\(next\)/,
  "one locked read, merge, and save applies every preference patch",
);
assert.match(src, /export function patchPrefs\(patch: PrefsPatch\)[\s\S]*?return updatePrefs\(\(\) => patch\)/);
assert.match(src, /export function toggleMute\(familiarId: string\)[\s\S]*?return updatePrefs\(\(current\) => \(\{ mutedFamiliars: \[\.\.\.toggleSetMember\(current\.mutedFamiliars, familiarId\)/);
assert.match(src, /export function toggleMuteKind\(kind: MutableKind\)[\s\S]*?return updatePrefs\(\(current\) => \(\{ mutedKinds: \[\.\.\.toggleSetMember\(current\.mutedKinds, kind\)/);

// mutedKinds is validated on BOTH load and patch — a hand-edited prefs file or
// a stale client can't persist kinds the delivery gate doesn't know (and
// response-needed must never be mutable: a reply request clears by replying).
// The kind list lives in the PURE shape module so the client bell can import
// the value without dragging fs/promises into the browser bundle.
const shapeSrc = readFileSync(new URL("./inbox-prefs-shape.ts", import.meta.url), "utf8");
assert.match(
  shapeSrc,
  /MUTABLE_KINDS = \["reminder", "agent", "daily-summary", "milestone"\] as const/,
  "the mutable-kind roster is exactly reminder/agent/daily-summary/milestone",
);
assert.doesNotMatch(
  shapeSrc,
  /MUTABLE_KINDS = \[[^\]]*"response-needed"/,
  "response-needed is never mutable — a reply request clears by replying, not by silencing",
);
assert.doesNotMatch(
  shapeSrc,
  /from "node:|require\("node:/,
  "the prefs shape module must stay free of node: imports (client components import it)",
);
assert.match(
  src,
  /mutedKinds: Array\.isArray\(parsed\.mutedKinds\)[\s\S]*?MUTABLE_KINDS as readonly string\[\]\)\.includes/,
  "loadPrefs filters mutedKinds to known kinds",
);
assert.match(
  src,
  /mutedKinds: patch\.mutedKinds[\s\S]*?MUTABLE_KINDS as readonly string\[\]\)\.includes/,
  "patchPrefs filters mutedKinds to known kinds",
);

console.log("cave-inbox-prefs.test.ts: ok");
