// @ts-nocheck
// Tasks are always grouped by status, never by project or familiar. A project
// picker narrows what is shown instead, and is remembered per familiar
// (src/lib/board-project-filter.test.ts, tests/board-projects.spec.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const view = read("./board-view.tsx");
const table = read("./board-table.tsx");
const kanban = read("./board-kanban.tsx");
const gantt = read("./board-gantt.tsx");
const specs = read("../lib/surface-preference-specs.ts");

for (const [name, src] of [["view", view], ["table", table], ["kanban", kanban], ["timeline", gantt]]) {
  assert.doesNotMatch(src, /\bgroupBy\b|swimlane|"familiar" \? \(/, `${name} has no grouping other than status`);
}
assert.doesNotMatch(specs, /board\.groupBy/, "a saved Project or Familiar grouping is no longer read");
assert.match(specs, /enumSpec\("board\.ganttGroup", "status", \["status", "task"\] as const\)/, "the timeline groups by status, or shows steps");
assert.match(table, /groupByStatus\(sorted\)/);
assert.match(kanban, /cardsByStatus\.get\(col\.id\)/);
assert.match(gantt, /for \(const \[status, name\] of STATUS_GROUPS\)/, "timeline groups follow the board's status order");

// The picker and the cards share one project key.
assert.match(view, /shownProjects\.has\(boardProjectKey\(c\)\)/);
assert.match(view, /<BoardProjectMenu/);
assert.match(view, /if \(shownProjects && !shownProjects\.has\(newKey\)\) saveProjects/, "a new task is never hidden by an earlier project choice");
const sections = read("../lib/board-sections.ts");
assert.match(sections, /return card\.projectId \|\| NO_PROJECT_KEY;/);
assert.match(sections, /"No project"/);

console.log("board-grouping.test.ts OK");
