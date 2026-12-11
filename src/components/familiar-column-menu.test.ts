// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const column = readFileSync(new URL("./familiar-column.tsx", import.meta.url), "utf8");
const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");

// From 1024px the familiar column replaces the title bar's familiar switcher.
// That switcher is also where familiars are created, managed, reordered and
// opened, so the column carries the same menu at its foot. Without it desktop
// had no way to reorder familiars (#6814's reorder spec caught it).
assert.match(column, /\{menu \? <div className="familiar-column__menu">\{menu\}<\/div> : null\}\s*<\/nav>/, "the menu sits inside the Familiars navigation, after the avatars");
assert.match(
  workspace,
  /<FamiliarColumn[\s\S]*?menu=\{\s*<FamiliarSwitcher[\s\S]*?placement="top-start"[\s\S]*?triggerIcon="ph:dots-three"/,
  "the workspace hands the column the shared familiar switcher, opening upward from the column's foot",
);
console.log("familiar-column-menu.test.ts: ok");
