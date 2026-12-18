// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modal = readFileSync(new URL("./new-card-modal.tsx", import.meta.url), "utf8");
const projectFamiliars = readFileSync(new URL("../lib/use-project-familiars.ts", import.meta.url), "utf8");
const projectRequests = readFileSync(new URL("../lib/project-crew-requests.ts", import.meta.url), "utf8");

assert.ok(modal.includes('import { Button } from "@/components/ui/button"'), "new-card modal action buttons use the shared Button primitive");
assert.ok(modal.includes('import { StandardSelect } from "@/components/ui/select"'), "new-card modal dropdowns use StandardSelect");
assert.doesNotMatch(modal, /<button\b/, "new-card modal should not hand-roll button controls");
assert.doesNotMatch(modal, /<select\b|<option\b/, "new-card modal should not use native select controls");
assert.doesNotMatch(modal, /rounded-md/, "new-card modal should use control radius tokens instead of hard-coded rounded-md");

// When a New Task opens with a familiar already selected, its project list is
// server-filtered. The Project-first path still filters familiars afterward.
assert.match(
  modal,
  /useProjects\(\{ familiarId, enabled: open \}\)/,
  "new-card modal fetches only projects accessible to its preselected familiar",
);
assert.match(
  modal,
  /loadedSuccessfully: projectsLoaded/,
  "new-card modal reads the project scope readiness signal",
);
assert.match(
  modal,
  /const opening = open && !wasOpenRef\.current;[\s\S]{0,1800}useLayoutEffect\(\(\) => \{[\s\S]{0,200}if \(!opening\) return;[\s\S]{0,240}setFamiliarId\(defaultFamiliarId\)/,
  "new-card modal applies a reopened modal's default familiar before paint",
);
assert.match(
  modal,
  /const projectPickerReady = isProjectPickerReady\(\{[\s\S]{0,200}opening,[\s\S]{0,200}loadedSuccessfully: projectsLoaded,[\s\S]{0,200}loading: projectsLoading/,
  "new-card modal does not enable a project picker until the current scope succeeds after opening",
);
assert.match(
  modal,
  /value=\{projectPickerReady \? projectId \?\? "" : ""\}[\s\S]{0,1200}disabled=\{!projectPickerReady\}/,
  "new-card modal suppresses retained prior-scope project options during a familiar transition",
);
assert.match(
  modal,
  /const projectSelectionValid = !projectId \|\| \(projectPickerReady && selectedProject !== null\);[\s\S]{0,1800}if \(!title\.trim\(\) \|\| busy \|\| !projectSelectionValid\) return;[\s\S]{0,3000}disabled=\{!title\.trim\(\) \|\| busy \|\| !projectSelectionValid\}/,
  "new-card modal cannot create a selected project without a verified current-scope cwd",
);
assert.match(
  modal,
  /useProjectFamiliars\(\{ projectId, enabled: open \}\)/,
  "new-card modal fetches familiars scoped to the selected project, only while open",
);
assert.match(
  modal,
  /loading: eligibleFamiliarsLoading/,
  "new-card modal reads the familiar lookup loading flag",
);
assert.match(
  modal,
  /const familiarPickerReady = !projectId \|\| \(eligibleFamiliarsLoaded && !eligibleFamiliarsLoading\)/,
  "new-card modal enables the complete roster for unscoped work and waits for authorization otherwise",
);
assert.match(
  modal,
  /eligibleFamiliars\.map\(\(familiar\)/,
  "new-card modal renders only the server-authorized familiar list",
);
assert.match(
  modal,
  /const familiarOptions = !projectId[\s\S]{0,500}\.{3}familiars\.map\(\(familiar\)/,
  "new-card modal preserves the complete familiar roster for unscoped cards",
);
assert.match(
  modal,
  /function Select\(\{[\s\S]{0,180}disabled = false,[\s\S]{0,500}<StandardSelect[\s\S]{0,360}disabled=\{disabled\}/,
  "the modal Select wrapper forwards the familiar picker's disabled state to StandardSelect",
);
assert.match(
  projectFamiliars,
  /state\?\.identity === identity \? state\.results : EMPTY_RESULTS/,
  "project-scoped familiar results retain the project that produced them",
);
assert.match(
  projectFamiliars,
  /loadedSuccessfully: result\?\.status === "loaded"/,
  "a familiar roster from the previous project never enables the picker during a project change",
);
assert.match(
  projectRequests,
  /catch \{[\s\S]{0,220}finally/,
  "a failed familiar request leaves the dependent picker in its load-failure state without an unhandled rejection",
);
assert.match(
  projectRequests,
  /for \(const projectId of ids\) search\.append\("projectId", projectId\)/,
  "table project rosters are requested together so remote/hub installs do not repeat daemon lookups per project",
);

console.log("new-card-modal.test.ts: ok");
