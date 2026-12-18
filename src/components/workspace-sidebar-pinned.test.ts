import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./workspace-sidebar.tsx", import.meta.url), "utf8");
const pinned = source.slice(source.indexOf('<section aria-label="Pinned threads">'), source.indexOf('<section aria-label="Awaiting you">'));
assert.ok(pinned.includes("renderProjectRows(pinnedSessions)"));
const rows = source.slice(source.indexOf("function renderProjectRows("), source.indexOf("// Keep `workspace-sidebar"));
assert.match(rows, /<ThreadRow/, "pinned chats reuse the full interaction contract");
assert.doesNotMatch(source, /onToggleSelect/, "chat rail actions apply directly to one thread");
for (const prop of ["onOpenInSplit", "onToggleArchive", "onRequestDelete", "onTogglePin"]) {
  assert.ok(rows.includes(prop), `pinned rows retain ${prop}`);
}
console.log("workspace-sidebar-pinned: ok");
