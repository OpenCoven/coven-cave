// Source pins for the project's Sources tab: who it says can use the sources
// must come from the same Full-access rule the server enforces, and the tab
// keeps its own stylesheet and accessible states.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const tab = readFileSync(new URL("./project-sources-tab.tsx", import.meta.url), "utf8");
const detail = readFileSync(new URL("./project-detail.tsx", import.meta.url), "utf8");
const state = readFileSync(new URL("../../lib/projects/projects-page-state.ts", import.meta.url), "utf8");

assert.match(state, /PROJECT_TABS = \["overview", "chats", "tasks", "sources", "access", "settings"\]/, "Sources sits between Tasks and Access");
assert.match(state, /sources: "Sources"/);
assert.match(detail, /tab === "sources" \?[\s\S]*<ProjectSourcesTab/, "the project page renders the Sources tab");

assert.match(tab, /canUseProjectSources\(/, "the reach summary uses the shared Full-access rule");
assert.doesNotMatch(tab, /cell\.state !== "none"\)[\s\S]{0,40}writers/, "Read access never counts as reach");
assert.match(tab, /import "@\/styles\/project-sources\.css";/, "the tab imports its own stylesheet, not the global bundle");
assert.match(tab, /useAnnouncer\(\)/, "mutations are announced");
assert.match(tab, /headline="Couldn’t load sources"[\s\S]*Retry/, "a failed load is never shown as an empty list");
assert.match(tab, /headline="No sources yet"/);
assert.match(tab, /className="project-sources__actions reveal-on-hover"/, "row actions stay out of the way until hover or focus");
assert.match(tab, /event\.key === "Escape"/, "Escape closes the source form");

const globals = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
assert.doesNotMatch(globals, /project-sources\.css/, "the Sources stylesheet stays out of the root bundle");

console.log("project-sources-tab.test.ts: ok");
