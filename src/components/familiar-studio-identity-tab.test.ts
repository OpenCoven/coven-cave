// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("./familiar-studio-identity-tab.tsx", import.meta.url),
  "utf8",
);

assert.match(source, /export function FamiliarStudioIdentityTab/);
assert.match(source, /display_name/);
assert.match(source, /role/);
assert.match(source, /pronouns/);
assert.match(source, /description/);
assert.match(source, /setFamiliarOverride/);
// #7112: one form and one Save. A blank field, or the original typed back,
// clears the override ("" in the patch) instead of storing a copy of it.
assert.doesNotMatch(source, /clearFamiliarOverrideField/);
assert.match(source, /patch\[key\] = next === original\(key\) \? "" : next;/);
assert.match(source, /setFamiliarOverride\(familiarId, patch\);/);
assert.match(source, />Save changes</);
assert.match(source, /aria-label=\{`Reset \$\{label\} to \$\{original\(key\)\}`\}/,
  "Reset names the value it goes back to");
assert.match(source, /event\.nativeEvent\.isComposing/, "a ⌘Enter mid-composition never saves");
assert.match(source, /role="checkbox"/);
assert.match(source, /parseFamiliarTypeIds/);
// General must be stored as the explicit sentinel, not "" — an empty string
// only clears the override and lets a daemon-provided type win (cave-gud8).
assert.match(source, /familiarType: "general"/);

console.log("familiar-studio-identity-tab.test.ts: ok");
