import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("the UI inventory distinguishes native factories from JSX and unrelated factory methods", t => {
  const cwd = mkdtempSync(join(tmpdir(), "cave-ui-inventory-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const source = join(cwd, "src");
  mkdirSync(source);
  writeFileSync(join(source, "reader.ts"), [
    'import R, { createElement as h } from "react";',
    'import * as ReactUI from "react";',
    'h("input", { ...attributes, type: "checkbox" });',
    'R.createElement("input", { type: "range", ...attributes });',
    'ReactUI.createElement("summary", null);',
    'document.createElement("button");',
    'widget.createElement("input");',
  ].join("\n"));
  writeFileSync(join(source, "editor.tsx"), 'export const Field = () => <input type="checkbox" />;');
  writeFileSync(join(source, "ignored.test.ts"), 'document.createElement("textarea");');
  const report = join(cwd, "inventory.json");
  execFileSync(process.execPath, [fileURLToPath(new URL("./inventory-canonical-ui.mjs", import.meta.url)), report], { cwd });
  const { sites, factoryControls } = JSON.parse(readFileSync(report, "utf8"));
  assert.deepEqual(sites.map(s => [s.tag, s.inputType]), [["input", "checkbox"]]);
  assert.deepEqual(factoryControls.map(s => [s.path, s.line, s.origin, s.tag, s.inputType]), [
    ["src/reader.ts", 3, "react", "input", "checkbox"],
    ["src/reader.ts", 4, "react", "input", "dynamic"],
    ["src/reader.ts", 5, "react", "summary", undefined],
    ["src/reader.ts", 6, "dom", "button", undefined],
  ]);
});

test("the UI inventory tracks repeated native styles within a file and across files independently", t => {
  const cwd = mkdtempSync(join(tmpdir(), "cave-local-ui-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const source = join(cwd, "src");
  mkdirSync(source);
  writeFileSync(join(source, "one.tsx"), [
    'export const Actions = () => <>',
    '  <button className="shared focus-ring">Open</button>',
    '  <button className="focus-ring shared">Close</button>',
    '  <input className="local-field" /><input className="local-field" />',
    '  <button className="focus-ring">Cancel</button><button className="focus-ring">Retry</button>',
    '</>;',
  ].join("\n"));
  writeFileSync(join(source, "two.tsx"), 'export const Other = () => <button className="shared focus-ring">Save</button>;');
  const report = join(cwd, "inventory.json");
  execFileSync(process.execPath, [fileURLToPath(new URL("./inventory-canonical-ui.mjs", import.meta.url)), report], { cwd });
  const { repeatedPresentation, fileLocalPresentation } = JSON.parse(readFileSync(report, "utf8"));
  assert.deepEqual(repeatedPresentation.map(group => group.locations.length), [3]);
  assert.deepEqual(fileLocalPresentation, [
    { signature: "button  focus-ring shared", path: "src/one.tsx", lines: [2, 3] },
    { signature: "input  local-field", path: "src/one.tsx", lines: [4, 4] },
  ]);
});
