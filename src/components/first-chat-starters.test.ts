// @ts-nocheck
// Issue 7160: the first-chat starter cards are the shared ghost Button, whose
// classes fix its height (h-8) and forbid wrapping (whitespace-nowrap). Each
// card holds an icon, a title and a description, so the card's own rule must
// hand its height back to that content and let the text wrap. Otherwise the
// outline is a short empty box and the text spills over the band below it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");

const dashboard = read("src/components/chat-new-dashboard.tsx");
assert.match(
  dashboard,
  /<CovenButton key=\{starter\.title\} variant="ghost"[^>]*className="first-chat-starter focus-ring"/,
  "the starter cards are the shared ghost button",
);

const css = read("src/styles/first-use-chat.css");
const rule = css.match(/^\.first-chat-starter \{[^}]*\}/m);
assert.ok(rule, "first-use-chat.css owns the starter card rule");
assert.match(rule[0], /(?:^|[\s;{])height: auto;/, "the card grows to hold its content");
assert.match(rule[0], /white-space: normal;/, "the title and description wrap");
assert.match(rule[0], /align-items: start;/, "rows sit at the top of the card, not centred in a fixed box");
