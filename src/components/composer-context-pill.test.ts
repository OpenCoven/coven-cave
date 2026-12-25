// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./composer-context-pill.tsx", import.meta.url), "utf8");

assert.match(source, /showProject\?: boolean;/, "callers can suppress a redundant project chip");
assert.match(
  source,
  /const showProject = props\.showProject \?\? true;/,
  "existing chat composers keep the project chip by default",
);
assert.match(
  source,
  /\{showProject \? \([\s\S]*aria-label=\{`Project:/,
  "the project trigger is omitted only when explicitly disabled",
);
assert.match(
  source,
  /\{showProject \? \([\s\S]*<ProjectPickerPopover/,
  "the project popover is omitted with its trigger",
);

// #6772: aria-description is a draft attribute that VoiceOver and older NVDA
// and JAWS support unevenly. The saved-model warning is visually hidden text
// the model chip points at with aria-describedby.
assert.doesNotMatch(source, /aria-description=/, "the composer chips do not rely on draft aria-description");
assert.match(
  source,
  /const modelWarningId = useId\(\);/,
  "the model warning has a stable id",
);
assert.match(
  source,
  /aria-describedby=\{modelWarning \? modelWarningId : undefined\}/,
  "the model chip is described by the warning only while the saved model is missing",
);
assert.match(
  source,
  /\{modelWarning \? <span id=\{modelWarningId\} className="sr-only">\{modelWarning\}<\/span> : null\}/,
  "the warning text is visually hidden with the shared sr-only utility",
);

console.log("composer-context-pill.test.ts: ok");
