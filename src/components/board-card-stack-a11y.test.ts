// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./board-card-stack.tsx", import.meta.url), "utf8");

// The card body is a role=button element (not a real <button>) so it can hold
// flow content + focusable action buttons without invalid nesting — mirroring
// KanbanCard. Was: a <button> wrapping <div>/<p> and a tabIndex=-1 role=link.
assert.match(
  src,
  /className="board-card-stack__row-main"\s+role="button"\s+tabIndex=\{0\}/,
  "the card body is a keyboard-focusable role=button (not a <button> wrapping flow content)",
);
// Activating the row OPENS the inspector — it is not a toggle, so it must not
// carry aria-pressed (which announced a pressed state that never matched).
assert.doesNotMatch(src, /aria-pressed/, "the opener row does not claim toggle semantics");
assert.match(
  src,
  /onKeyDown=\{\(e\) => \{\s*if \(e\.target !== e\.currentTarget\) return;\s*if \(e\.key === "Enter" \|\| e\.key === " "\) \{ e\.preventDefault\(\); onSelect\(\); \}/,
  "the card body handles its own Enter/Space without intercepting nested actions",
);

// The Open / Start actions are real, focusable <button>s — keyboard and screen
// reader users can trigger them (they were tabIndex=-1 spans before).
assert.doesNotMatch(
  src,
  /role="link"\s+tabIndex=\{-1\}/,
  "no keyboard-unreachable role=link spans remain for the row actions",
);
assert.match(
  src,
  /<Button\s+type="button"\s+size="xs"\s+variant="ghost"\s+leadingIcon="ph:arrow-square-out"\s+className="ms-auto"\s+aria-label=\{`Open linked session/,
  "the Open-session action is a real labelled button",
);
assert.match(
  src,
  /<Button\s+type="button"\s+size="xs"\s+variant="ghost"\s+leadingIcon="ph:chat-circle-dots"\s+className="ms-auto"\s+disabled=\{chatLinking\}[\s\S]*?aria-label=\{`Start work/,
  "the Start-work action is a real labelled button that disables while linking",
);

console.log("board-card-stack-a11y.test.ts: ok");
