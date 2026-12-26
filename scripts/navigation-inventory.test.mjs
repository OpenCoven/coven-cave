// Back and Forward cover every page, tab, filter and overlay, or say why not
// (#7204). This reads the source and compares it with the inventory.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CANONICAL_WORKSPACE_MODES, MODE_ALIASES } from "../src/lib/workspace-mode.ts";
import { CONTROLS, LEVELS, MODES, REASONS, ROUTES } from "./navigation-inventory.mjs";
import { navigationControls, navigationLevels } from "./navigation-inventory-scan.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELP = "Decide what Back should do with it, then update scripts/navigation-inventory.mjs. See docs/navigation-history.md.";

const read = (file) => readFileSync(path.join(root, file), "utf8");
const filesIn = (folder) => readdirSync(path.join(root, folder), { recursive: true }).map((name) => name.replaceAll("\\", "/")).sort();
const sources = filesIn("src/components")
  .filter((name) => name.endsWith(".tsx") && !/\.test\.|^ui\/|aesthetic/.test(name))
  .map((name) => ({ name: name.replace(/\.tsx$/, ""), file: `src/components/${name}`, text: read(`src/components/${name}`) }));

test("every page is in the inventory", () => {
  assert.deepEqual(Object.keys(MODES).sort(), [...CANONICAL_WORKSPACE_MODES, ...Object.keys(MODE_ALIASES)].sort(), HELP);
  const pages = filesIn("src/app").filter((name) => /(^|\/)page\.tsx$/.test(name));
  const routes = pages.map((name) => `/${name.replace(/\/?page\.tsx$/, "")}`);
  assert.deepEqual(Object.keys(ROUTES).sort(), routes.sort(), HELP);
  for (const name of pages) {
    const route = `/${name.replace(/\/?page\.tsx$/, "")}`;
    const redirects = /\bredirect\(/.test(read(`src/app/${name}`));
    assert.equal(ROUTES[route] === "redirect", redirects, `${route} is a redirect only if its page redirects`);
    assert.ok(["tracked", "redirect"].includes(ROUTES[route]) || ROUTES[route] in REASONS, `${route} has a known decision`);
  }
});

test("every history level is in the inventory", () => {
  const found = new Set(sources.flatMap(({ file, text }) => navigationLevels(file, text)));
  assert.deepEqual(Object.keys(LEVELS).sort(), [...found].sort(), HELP);
});

test("every tab strip, filter, toggle and overlay has a decision", () => {
  const problems = [];
  const seen = new Set();
  for (const { name, file, text } of sources) {
    const controls = navigationControls(file, text);
    if (!controls.length) continue;
    seen.add(name);
    for (const kind of ["tabs", "filter", "toggle", "overlay"]) {
      const here = controls.filter((control) => control.kind === kind);
      const decided = Object.values(CONTROLS[name]?.[kind] ?? {}).reduce((sum, count) => sum + count, 0);
      if (decided === here.length) continue;
      problems.push(`${file}: ${here.length} of kind "${kind}", ${decided} in the inventory\n${here.map((control) => `    line ${control.line}: ${control.label || "(no label)"}`).join("\n")}`);
    }
  }
  for (const name of Object.keys(CONTROLS)) if (!seen.has(name)) problems.push(`src/components/${name}.tsx has no such controls any more`);
  assert.equal(problems.length, 0, `${problems.join("\n")}\n${HELP}`);
});

test("every decision is a known reason or a real level", () => {
  const used = new Set(Object.values(CONTROLS).flatMap((kinds) => Object.values(kinds).flatMap(Object.keys)));
  for (const decision of used) {
    assert.ok(decision.startsWith("level:") ? decision.slice(6) in LEVELS : decision in REASONS, `unknown decision "${decision}"`);
  }
  for (const reason of Object.keys(REASONS)) {
    assert.ok(used.has(reason) || Object.values(ROUTES).includes(reason), `"${reason}" is not used`);
  }
});

test("a new control or level is noticed", () => {
  const kinds = (text) => navigationControls("new.tsx", text).map((control) => control.kind);
  assert.deepEqual(kinds(`const a = <PageTabs ariaLabel="New" />;`), ["tabs"]);
  assert.deepEqual(kinds(`const a = <div role="tablist" />;`), ["tabs"]);
  assert.deepEqual(kinds(`const a = <SearchInput label="Find" />;`), ["filter"]);
  assert.deepEqual(kinds(`const a = <Modal open><button aria-pressed={on} /></Modal>;`), ["overlay", "toggle"]);
  assert.deepEqual(navigationLevels("new.tsx", `useSurfaceHistory<Tab>({ id: "new:tab", initial: "a" })`), ["new:tab"]);
  assert.deepEqual(navigationLevels("new.tsx", "useOverlayHistory({ id: `new:${kind}`, open, setOpen })"), ["new:*"]);
});
