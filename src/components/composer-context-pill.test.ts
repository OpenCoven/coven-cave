// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./composer-context-pill.tsx", import.meta.url), "utf8");

// #7312: one button carries the project, access level and model.
const menu = source.slice(source.indexOf("export function ComposerContextMenu("));
assert.equal(menu.match(/<Button\b/g)?.length, 1, "the message box shows one context button");
assert.match(
  menu,
  /aria-label=\{`Project and model: \$\{selectedProjectLabel\}, \$\{runtimeName\}, \$\{modelLabel\}`\}/,
  "its name gives the project with its access level, the harness and the model",
);
assert.match(menu, /className="cave-context-button__access">\{projectAccessLabel\(selectedProject\.access\)\}/, "the access level stays in view");
assert.deepEqual(
  [...menu.matchAll(/onSelect=\{\(\) => setView\("([a-z]+)"\)\}/g)].map((match) => match[1]),
  ["project", "runtime", "model", "tuning", "worktree", "environment"],
  "every choice the old chips had is a row of the menu",
);

// #6772: aria-description is a draft attribute that VoiceOver and older NVDA
// and JAWS support unevenly. The saved-model warning is visually hidden text
// the button points at with aria-describedby.
assert.doesNotMatch(source, /aria-description=/, "the message box does not rely on draft aria-description");
assert.match(
  source,
  /const modelWarningId = useId\(\);/,
  "the model warning has a stable id",
);
assert.match(
  source,
  /aria-describedby=\{modelWarning \? modelWarningId : undefined\}/,
  "the button is described by the warning only while the saved model is missing",
);
assert.match(
  source,
  /\{modelWarning \? <span id=\{modelWarningId\} className="sr-only">\{modelWarning\}<\/span> : null\}/,
  "the warning text is visually hidden with the shared sr-only utility",
);

console.log("composer-context-pill.test.ts: ok");
