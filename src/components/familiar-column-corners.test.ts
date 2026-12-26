// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles/familiar-column.css", import.meta.url), "utf8");

// The column's avatars take the same corner as every other familiar avatar
// (FamiliarAvatar's default, --radius-control), so Settings → Appearance →
// Corner radius reshapes them with the rest of the app. A fixed circle here
// would ignore the setting.
for (const selector of [".familiar-column__btn", ".familiar-column__avatar"]) {
  const block = css.match(new RegExp(String.raw`\n${selector.replace(".", "\\.")}\s*\{([^}]*)\}`));
  assert.ok(block, `${selector} has its own rule`);
  assert.match(block[1], /border-radius:\s*var\(--radius-control\);/, `${selector} follows the corner-radius setting`);
}
assert.doesNotMatch(css, /border-radius:\s*50%/, "no avatar in the column is a fixed circle");
console.log("familiar-column-corners.test.ts: ok");
