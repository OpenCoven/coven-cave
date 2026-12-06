import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkPresentations } from "./ui-consistency.mjs";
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

test("conditional control classes are reported only when complete literal tokens repeat", t => {
  const root = mkdtempSync(join(tmpdir(), "cave-conditional-ui-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts/native-presentation-baseline.json"), '{"version":1,"files":{}}');
  const buttons = [
    '<button className={`toolbar__view toolbar__view--small active-${mode}`} />',
    '<button className={`${prefix} toolbar__view ${suffix}`} />',
    '<button className={`toolbar__view${modifier}`} />',
    '<button className={`${prefix}toolbar__view`} />',
    '<button className={`toolbar__view--small ${suffix}`} />',
  ];
  writeFileSync(join(root, "src/toolbar.tsx"), ["export const Toolbar = () => <>", ...buttons, "</>;"].join("\n"));
  const report = join(root, "inventory.json");
  execFileSync(process.execPath, [fileURLToPath(new URL("./inventory-canonical-ui.mjs", import.meta.url)), report], { cwd: root });
  const { conditionalPresentation, repeatedPresentation } = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(repeatedPresentation.length, 0);
  assert.deepEqual(conditionalPresentation, [{ signature: "button  conditional toolbar__view", locations: [
    { path: "src/toolbar.tsx", line: 2 }, { path: "src/toolbar.tsx", line: 3 },
  ] }]);
  assert.deepEqual(checkPresentations(root).increases.map(item => item.lines), [[2, 3]]);
});

test("the presentation baseline retires removed copies without admitting new ones", t => {
  const root = mkdtempSync(join(tmpdir(), "cave-ui-budget-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "src"));
  const file = join(root, "scripts/native-presentation-baseline.json");
  const a = join(root, "src/a.tsx");
  const b = join(root, "src/b.tsx");
  const signature = "button tab action focus-ring";
  const baseline = JSON.stringify({ version: 1, files: {
    "src/a.tsx": { [signature]: 2 },
    "src/b.tsx": { [signature]: 1 },
  }});
  writeFileSync(file, baseline);
  const action = '<button role="tab" className="focus-ring action" />';
  const equivalent = '<button role={"tab"} className={`action focus-ring`} />';
  writeFileSync(a, `export const A = <>
${action}
${equivalent}
</>;`);
  writeFileSync(b, `export const B = ${action};`);
  assert.equal(checkPresentations(root).ok, true);

  writeFileSync(a, `export const A = <>
${action}
${equivalent}
${action}
</>;`);
  writeFileSync(b, 'export const B = <button className="sr-only" />;');
  const mixed = checkPresentations(root, true);
  assert.deepEqual(mixed.increases, [{ path: "src/a.tsx", signature, allowed: 2, actual: 3, lines: [2, 3, 4] }]);
  assert.equal(mixed.reductions.length, 1);
  assert.equal(readFileSync(file, "utf8"), baseline);

  writeFileSync(a, `export const A = ${action};`);
  assert.equal(checkPresentations(root).ok, false);
  assert.equal(checkPresentations(root, true).retired.length, 2);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { version: 1, files: {} });
  assert.equal(checkPresentations(root).ok, true);
  writeFileSync(b, `export const B = ${equivalent};`);
  const restored = checkPresentations(root);
  assert.equal(restored.ok, false);
  assert.deepEqual(restored.increases.map(item => [item.path, item.actual]), [["src/a.tsx", 1], ["src/b.tsx", 1]]);
});
