import { test } from "node:test";
import assert from "node:assert/strict";

import {
  accessCell,
  accessCellAriaLabel,
  accessCellLabel,
  accessCellOp,
  accessCellSentence,
  accessCellViewLabel,
  accessTally,
  accessTotals,
  accessTotalsLabel,
  draftAccessOps,
  familiarsWithAccess,
  moveGridFocus,
  rowIsUniform,
  withDirect,
  nextDirectState,
  setAllFamiliarOps,
  stateAfterClick,
} from "./project-access-matrix.ts";

type Access = Parameters<typeof accessCell>[0];
const grants: Access["grants"] = [
  { familiarId: "nova", projectId: "cave", access: "write" },
  { familiarId: "echo", projectId: "cave", access: "read" },
  { familiarId: "kitty", projectId: "cave", access: "read" },
];
const groups: Access["groups"] = [
  { id: "g1", name: "Coders", memberFamiliarIds: ["cody", "kitty"], projectGrants: [{ projectId: "cave", access: "write" }] },
];
const cell = (familiarId: string, extra = {}) =>
  accessCell({ grants, groups, familiarId, projectId: "cave", writeBlocked: false, ...extra });
const names = (familiar: string) => ({ familiar, project: "Coven Cave" });

test("a cell shows the most permissive of the familiar's own grant and its groups'", () => {
  assert.equal(cell("nova").state, "write");
  assert.equal(cell("echo").state, "read");
  assert.equal(cell("sage").state, "none");
  const cody = cell("cody");
  assert.equal(cody.state, "write");
  assert.equal(cody.direct, null);
  assert.equal(cody.inherited, true);
  const kitty = cell("kitty");
  assert.equal(kitty.state, "write", "the group's Full beats the direct Read");
  assert.equal(kitty.inherited, false, "a direct grant exists, so the cell is not inherited-only");
});

test("cell faces name the level, and mark access that only a group grants", () => {
  assert.equal(accessCellLabel(cell("sage")), "—");
  assert.equal(accessCellLabel(cell("echo")), "Read");
  assert.equal(accessCellLabel(cell("nova")), "Full");
  assert.equal(accessCellLabel(cell("cody")), "Full · group");
});

test("a click cycles the direct grant: none, read, full, none", () => {
  assert.equal(nextDirectState(cell("sage")), "read");
  assert.equal(nextDirectState(cell("echo")), "write");
  assert.equal(nextDirectState(cell("nova")), "none");
  assert.deepEqual(accessCellOp(cell("sage")), { projectId: "cave", op: "grant", access: "read" });
  assert.deepEqual(accessCellOp(cell("echo")), { projectId: "cave", op: "grant", access: "write" });
  assert.deepEqual(accessCellOp(cell("nova")), { projectId: "cave", op: "revoke" });
});

test("a click never revokes what a group grants", () => {
  const cody = cell("cody");
  assert.deepEqual(accessCellOp(cody), { projectId: "cave", op: "grant", access: "read" },
    "an inherited cell gains a direct grant; nothing is taken away");
  assert.equal(stateAfterClick(cody), "write", "the group still gives Full");
  const kittyFull = accessCell({
    grants: [{ familiarId: "kitty", projectId: "cave", access: "write" }],
    groups,
    familiarId: "kitty",
    projectId: "cave",
    writeBlocked: false,
  });
  assert.deepEqual(accessCellOp(kittyFull), { projectId: "cave", op: "revoke" });
  assert.equal(stateAfterClick(kittyFull), "write", "revoking the direct grant leaves the group's access");
  assert.equal(stateAfterClick(cell("nova")), "none");
});

test("Cave's private state is never offered Full", () => {
  const blocked = cell("echo", { writeBlocked: true });
  assert.equal(nextDirectState(blocked), "none");
  assert.deepEqual(accessCellOp(blocked), { projectId: "cave", op: "revoke" });
  assert.equal(nextDirectState(cell("sage", { writeBlocked: true })), "read");
});

test("the status line says where access comes from and what a click does", () => {
  assert.equal(
    accessCellSentence(cell("sage"), names("Sage")),
    "Sage · Coven Cave: No access. Click to grant read access.",
  );
  assert.equal(
    accessCellSentence(cell("echo"), names("Echo")),
    "Echo · Coven Cave: Read. Click to grant full access.",
  );
  assert.equal(
    accessCellSentence(cell("cody"), names("Cody")),
    "Cody · Coven Cave: Full via the Coders group. Click to grant read access.",
  );
  assert.equal(
    accessCellSentence(cell("nova"), names("Nova")),
    "Nova · Coven Cave: Full. Click to remove access.",
  );
  assert.match(
    accessCellSentence(cell("kitty"), names("Kitty")),
    /Full: its own grant is Read, and the Coders group also grants it\. Click to grant full access\./,
  );
  assert.match(accessCellAriaLabel(cell("cody"), names("Cody")), /^Cody on Coven Cave: Full via the Coders group\. Activate to /);
});

test("removing a direct grant under a group says the group access stays", () => {
  const kittyFull = accessCell({
    grants: [{ familiarId: "kitty", projectId: "cave", access: "write" }],
    groups: [...groups, { id: "g2", name: "Ops", memberFamiliarIds: ["kitty"], projectGrants: [{ projectId: "cave", access: "read" }] }],
    familiarId: "kitty",
    projectId: "cave",
    writeBlocked: false,
  });
  assert.match(
    accessCellSentence(kittyFull, names("Kitty")),
    /the Coders and Ops groups also grants it\. Click to remove its own grant; group access stays\./,
  );
});

test("a column tally counts effective levels", () => {
  assert.equal(accessTally(["write", "write", "read", "none"]), "2 full · 1 read");
  assert.equal(accessTally(["none", "none"]), "No access");
});

test("Set all moves every familiar's direct grant and skips no-ops", () => {
  const cells = ["nova", "cody", "echo", "sage"].map((id) => cell(id));
  assert.deepEqual(setAllFamiliarOps(cells, "read"), [
    { familiarId: "nova", op: { projectId: "cave", op: "grant", access: "read" } },
    { familiarId: "cody", op: { projectId: "cave", op: "grant", access: "read" } },
    { familiarId: "sage", op: { projectId: "cave", op: "grant", access: "read" } },
  ]);
  assert.deepEqual(setAllFamiliarOps(cells, "none"), [
    { familiarId: "nova", op: { projectId: "cave", op: "revoke" } },
    { familiarId: "echo", op: { projectId: "cave", op: "revoke" } },
  ], "only direct grants are revoked; group access is not a direct grant");
  assert.equal(setAllFamiliarOps(cells, "write").length, 3);
});

test("Set all to Full gives a private-state folder Read at most", () => {
  const cells = ["echo", "sage"].map((id) => cell(id, { writeBlocked: true }));
  assert.deepEqual(setAllFamiliarOps(cells, "write"), [
    { familiarId: "sage", op: { projectId: "cave", op: "grant", access: "read" } },
  ]);
});

test("familiars with access keep roster order", () => {
  const roster = [{ id: "sage" }, { id: "nova" }, { id: "cody" }];
  assert.deepEqual(familiarsWithAccess(roster, roster.map((f) => cell(f.id))), [{ id: "nova" }, { id: "cody" }]);
});

// ── View first, edit on intent (#6844) ─────────────────────────────────────

test("a draft own grant recomputes what the cell shows, group access included", () => {
  assert.deepEqual(
    (({ state, direct, inherited }) => ({ state, direct, inherited }))(withDirect(cell("sage"), "read")),
    { state: "read", direct: "read", inherited: false },
  );
  const cody = withDirect(cell("cody"), "read");
  assert.equal(cody.state, "write", "the Coders group's Full still applies");
  assert.equal(withDirect(cell("nova"), null).state, "none");
  assert.equal(withDirect(cell("kitty"), null).inherited, true, "only the group grants it once the own grant goes");
});

test("a view-mode name says what the access is and where it comes from, not what a press does", () => {
  assert.equal(accessCellViewLabel(cell("cody"), names("Cody")), "Cody on Coven Cave: Full via the Coders group");
  assert.equal(accessCellViewLabel(cell("sage"), names("Sage")), "Sage on Coven Cave: No access");
  assert.doesNotMatch(accessCellViewLabel(cell("nova"), names("Nova")), /Activate|Click/);
});

test("column totals count Full and Read and spell them out for assistive tech", () => {
  const totals = accessTotals(["write", "read", "none", "write"]);
  assert.deepEqual(totals, { full: 2, read: 1 });
  assert.equal(accessTotalsLabel(totals), "2 Full, 1 Read");
  assert.equal(accessTotalsLabel(accessTotals(["none"])), "No access");
});

test("Differs from default hides a row only when every familiar has the same access", () => {
  assert.equal(rowIsUniform(["none", "none", "none"]), true);
  assert.equal(rowIsUniform(["read", "read"]), true);
  assert.equal(rowIsUniform(["write", "none"]), false);
});

test("Save sends one request per changed cell", () => {
  const draft = new Map<string, "read" | "write" | null>([
    ["echo:repo-docs", "read"],
    ["nova:repo-cave", null],
  ]);
  assert.deepEqual(draftAccessOps(draft), [
    { familiarId: "echo", op: { projectId: "repo-docs", op: "grant", access: "read" } },
    { familiarId: "nova", op: { projectId: "repo-cave", op: "revoke" } },
  ]);
});

test("arrow keys, Home and End move one cell and stay inside the grid", () => {
  const size = { rows: 3, cols: 4 };
  assert.deepEqual(moveGridFocus({ row: 0, col: 0 }, "ArrowDown", size), { row: 1, col: 0 });
  assert.deepEqual(moveGridFocus({ row: 0, col: 0 }, "ArrowUp", size), { row: 0, col: 0 });
  assert.deepEqual(moveGridFocus({ row: 2, col: 3 }, "ArrowRight", size), { row: 2, col: 3 });
  assert.deepEqual(moveGridFocus({ row: 1, col: 2 }, "Home", size), { row: 1, col: 0 });
  assert.deepEqual(moveGridFocus({ row: 1, col: 0 }, "End", size), { row: 1, col: 3 });
  assert.equal(moveGridFocus({ row: 1, col: 1 }, " ", size), null, "Space is the cell's to handle");
  assert.equal(moveGridFocus({ row: 0, col: 0 }, "ArrowDown", { rows: 0, cols: 4 }), null);
});
