import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readIosAppModelSource } from "./lib/read-ios-app-model.mjs";
const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");
const iosRoot = "apps/ios/CovenCave/CovenCave";

const model = readIosAppModelSource();
const view = await read(`${iosRoot}/Views/FamiliarThreadsView.swift`);

// Model deletes a set of threads in one persist.
assert.match(
  model,
  /func deleteThreads\(_ ids: Set<String>\) \{[\s\S]*threads\.removeAll \{ ids\.contains\(\$0\.id\) \}\s*persistThreads\(\)/,
  "AppModel.deleteThreads should bulk-remove and persist",
);

// View has a select mode, selection marks, and a bulk-delete bar.
assert.match(view, /@State private var selectMode = false/, "view should have a select mode");
assert.match(view, /@State private var selectedIds: Set<String> = \[\]/, "view should track selected ids");
assert.match(view, /if selectMode \{ selectionMark\(for: entry\) \}/, "rows show a selection mark in select mode");
assert.match(view, /func tapEntry\(_ entry: Entry\) \{[\s\S]*if selectMode \{[\s\S]*toggleSelection\(thread\.id\)/, "tapping a row toggles selection in select mode");
assert.match(view, /Button\("Select"\) \{ withAnimation \{ selectMode = true \} \}/, "a Select action enters the mode");
assert.match(view, /Text\(selectedIds\.isEmpty \? "Delete" : "Delete \(\\\(selectedIds\.count\)\)"\)/, "a Delete (N) button reflects the count");
assert.match(view, /app\.deleteThreads\(selectedIds\)\s*exitSelect\(\)/, "confirming deletes the selection then exits");
// cave-2qyqu: Select All must cover what is ON SCREEN, not every local thread.
// `entries` is narrowed by the archive toggle AND the search query, so a
// Select All built from the unfiltered list selects rows the user cannot see —
// and the next Delete is unrecoverable.
assert.match(
  view,
  /Set\(visibleLocalThreads\.map\(\\\.id\)\)\.isSubset\(of: selectedIds\)/,
  "Select All covers every VISIBLE local thread",
);
assert.match(
  view,
  /selectedIds = Set\(visibleLocalThreads\.map\(\\\.id\)\)/,
  "toggling Select All selects only the visible threads",
);
assert.match(
  view,
  /private var visibleLocalThreads: \[ChatThread\] \{[\s\S]{0,300}?entries/,
  "the visible set is derived from entries, so it cannot drift from what renders",
);
// Server-only sessions can't be bulk-deleted.
assert.match(view, /if case \.local\(let thread\) = entry \{ toggleSelection\(thread\.id\) \}/, "only local threads are selectable");

console.log("ios-bulk-delete-threads.test.mjs: ok");
