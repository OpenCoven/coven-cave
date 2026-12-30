import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
].join("\n");
assert.match(source, /<ComposerActionsMenu/, "the grouped composer actions menu should be used");
assert.doesNotMatch(source, /<ComposerPlusMenu/, "the plus menu should not own the composer footer");
// "Both" reconciliation (2026-07-21): the pill rides the footer band below
// the controls — the control row itself stays pill-free.
assert.doesNotMatch(
  source.match(/className="cave-composer-control-row">[\s\S]*?className="cave-composer-footer-band"/)?.[0] ?? "",
  /<ComposerContextChips/,
  "the context pill should not own the composer control row",
);

console.log("composer-density.test.ts: ok");
