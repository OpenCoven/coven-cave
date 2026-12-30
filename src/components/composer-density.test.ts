import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
].join("\n");
assert.match(source, /<ComposerActionsMenu/, "the grouped composer actions menu should be used");
assert.doesNotMatch(source, /<ComposerPlusMenu/, "the plus menu should not own the composer footer");
// One row of controls (#7312): on desktop the band below it exists only for
// linked work.
assert.match(source, /const showFooterBand = composerOnEdge \|\| hasLinkedWork;/);
assert.match(source, /\{showFooterBand \? \(\s*<div className="cave-composer-footer-band">/, "nothing linked, no second row");
assert.match(source, /\{!showFooterBand \? linkedContextRow : null\}/, "Create task then sits in the one row");
assert.match(source, /<LinkedContextRow\s*createOnly=\{!showFooterBand\}/, "alone: linking an existing task is in Tools");

console.log("composer-density.test.ts: ok");
