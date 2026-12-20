// @ts-nocheck
// #7116: a primary action wears the New chat look (a quiet accent tint, one
// accent-tinted hairline, primary ink and a soft lift), never a solid block of
// accent. One shared rule paints every primary; hand-made buttons take its
// class instead of carrying their own fill.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const primitives = read("src/styles/globals/primitives.css");

const shared = primitives.match(/\/\* ---- Quiet primary[\s\S]*?\n\}\n/);
assert.ok(shared, "primitives.css owns one quiet-primary rule");
for (const selector of [
  ".ui-btn--primary",
  '[data-slot="button"]:is([data-variant="primary"], [data-variant="presence"])',
  ".ui-icon-btn--primary",
  ".vault-btn--primary",
  ".cave-action-primary",
]) assert.ok(shared[0].includes(selector), `the shared rule covers ${selector}`);
assert.match(shared[0], /background:\s*linear-gradient\(to bottom, color-mix\(in oklch, var\(--accent-presence\) \d+%, transparent\)/);
assert.match(shared[0], /color: var\(--text-primary\);/, "primary ink, not the on-accent ink");
assert.match(shared[0], /border: 1px solid color-mix\(in oklch, var\(--accent-presence\) \d+%, var\(--border-hairline\)\);/);
assert.match(primitives, /:is\(\.ui-btn--primary,[^{]*\):active:not\(:disabled\) \{[^}]*translate: 0 1px;/, "a press settles");
assert.match(
  read("src/styles/globals/rail-header.css"),
  /\.rail-header__new \{[^}]*background: linear-gradient\(to bottom, color-mix\(in oklch, var\(--accent-presence\) \d+%, transparent\)/,
  "New chat wears the same recipe it set",
);

// No button-like CSS rule paints a solid accent or primary fill.
const solid = /background(?:-color)?:\s*var\(--(?:accent-presence|primary)\)\s*;/;
const buttonish = /btn|button|cta|send|submit|save|create|apply|connect|primary-action|peek-primary/i;
const offenders = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith(".css")) {
      const css = readFileSync(full, "utf8");
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (solid.test(body) && buttonish.test(selector) && !/::(?:before|after)|badge|dot\b|check|thumb|indicator/i.test(selector)) {
          offenders.push(`${path.relative(root, full)}: ${selector.trim().split("\n").pop()}`);
        }
      }
    }
  }
};
walk(path.join(root, "src/styles"));
assert.deepEqual(offenders, [], "button rules use the quiet primary, not a solid fill");

// Hand-styled buttons: a solid accent background with on-accent ink is the
// old recipe in Tailwind form. Marks keep the solid pair (the design guide's
// "rare solid mark that must carry text"): they are state, not actions.
const solidMarks = new Map([
  ["src/components/calendar-view.tsx", 2], // today's date, the picked day
  ["src/components/chat-list.tsx", 1], // a ticked select-mode checkbox
  ["src/components/settings-appearance.tsx", 1], // the chosen theme's check badge
]);
const tsxOffenders = [];
const walkTsx = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walkTsx(full);
    else if (name.endsWith(".tsx") && !name.includes(".test.")) {
      for (const line of readFileSync(full, "utf8").split("\n")) {
        if (/bg-\[var\(--accent-presence\)\][^"`]*text-\[var\(--(?:accent-presence-foreground|bg-base)\)\]/.test(line)) {
          tsxOffenders.push(`${path.relative(root, full)}: ${line.trim().slice(0, 80)}`);
        }
      }
    }
  }
};
walkTsx(path.join(root, "src/components"));
const counts = new Map();
for (const hit of tsxOffenders) {
  const file = hit.slice(0, hit.indexOf(":"));
  counts.set(file, (counts.get(file) ?? 0) + 1);
}
assert.deepEqual(
  [...counts].filter(([file, n]) => n !== solidMarks.get(file)),
  [],
  "hand-styled buttons take cave-action-primary; only the named marks stay solid",
);

for (const [file, count] of [
  ["src/components/grimoire-launcher.tsx", 2],
  ["src/components/composer-git-chip.tsx", 1],
  ["src/components/familiar-work-queue-sections.tsx", 1],
  ["src/components/chat-broadcast-composer.tsx", 1],
  ["src/components/github-card-composer.tsx", 1],
  ["src/components/canvas-editor.tsx", 3],
  ["src/components/artifact-comments.tsx", 1],
  ["src/components/familiar-asana-section.tsx", 1],
  ["src/components/github-stream.tsx", 1],
  ["src/components/chat-familiar-capabilities.tsx", 3],
  ["src/components/chat-artifact-viewer.tsx", 1],
]) {
  assert.equal((read(file).match(/cave-action-primary/g) ?? []).length, count, `${file} uses the shared primary`);
}

// The design guide names the recipe, so the next primary starts from it.
assert.match(read("docs/coven-design-language.md"), /quiet primary/i);

console.log("quiet-primary-buttons.test.ts: ok");
