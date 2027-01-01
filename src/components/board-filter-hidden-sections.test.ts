//
// Guard (#6561): a section unchecked in the Tasks Filter menu is not drawn.
// src/lib/board-sections.test.ts covers the shared rules, and
// tests/board-filter-hides-sections.spec.ts proves them in a browser. These
// checks pin only the wiring, and tolerate formatting.
//
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (name: string) => readFile(new URL(name, import.meta.url), "utf8");
const [board, kanban, stack, menu] = await Promise.all([
  read("./board-view.tsx"),
  read("./board-kanban.tsx"),
  read("./board-card-stack.tsx"),
  read("./board-filter-menu.tsx"),
]);
const flat = (s: string) => s.replace(/\s+/g, " ");

// Both status views receive the Filter exclusions.
assert.equal((flat(board).match(/hiddenStatuses=\{excludedStatus\}/g) ?? []).length, 2, "Kanban and the card stack both receive the excluded statuses");

// The project picker keys cards by project id, never by folder name.
assert.match(flat(board), /shownProjects\.has\(boardProjectKey\(c\)\)/);
assert.doesNotMatch(board, /cwd\.split\("\/"\)/, "no folder-name sections");

// Kanban and the stack draw, and keyboard-walk, only visible statuses.
assert.match(flat(kanban), /visibleStatusSections\(COLUMNS, hiddenStatuses\)/);
assert.doesNotMatch(kanban, /\{COLUMNS\.map\(\(col\) => \{/, "nothing renders the fixed column list");
assert.match(flat(kanban), /const nextCol = visibleColumns\[nextIdx\];/, "keyboard moves land on a visible column");
assert.match(flat(stack), /visibleStatusSections\(SECTIONS, hiddenStatuses\)/);
assert.match(flat(stack), /selectedFilter !== "all" && hiddenStatuses\?\.has\(selectedFilter\) \? "all" : selectedFilter/, "an excluded selected tab falls back to All");
assert.match(flat(stack), /<PopoverLabel>Move to<\/PopoverLabel> \{SECTIONS\.map/, "Move to keeps every status");

// The Filter menu is statuses only; projects have their own picker.
assert.match(flat(menu), /Filter by status/);
assert.doesNotMatch(menu, /project/i);
assert.match(flat(board), /hiddenCount=\{hiddenStatusCount\}/);
assert.match(flat(board), /headline="No tasks match your filters"/);
assert.match(flat(board), /setModalDefaultStatus\(newTaskStatus\)/, "New task lands in a visible status");
