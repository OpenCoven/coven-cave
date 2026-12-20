import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = [
  await readFile(new URL("./familiars-memory-view.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./familiars-memory-files.tsx", import.meta.url), "utf8"),
].join("\n");

assert.match(source, /buildMemoryRows\(/, "full view must derive rows from buildMemoryRows");
assert.match(source, /import \{ MemoryRowItem \}/, "must render MemoryRowItem rows");
assert.match(source, /import \{ MemoryReaderPane \}/, "must render the reader pane");
assert.match(source, /<MemoryReaderPane/, "reader pane is mounted in the full view");
assert.ok(!/memory-suggestions/.test(source), "the standalone Suggested-for-cleanup section is removed");
assert.match(source, /<Popover[\s\S]*?ariaLabel="Memory filters"/, "source, grouping, sorting, and stale controls live in one filter popover");
assert.match(source, /activeFilterSummary/, "the filter trigger summarizes active controls");
assert.match(source, /Delete \{bulkDeletable\.length\} cleanable/, "bulk-delete action retained");
assert.ok(!/memory-list-drawer/.test(source), "old grid drawer removed");
assert.match(
  source,
  /expandRow\?\.kind === "file"[\s\S]*?<MemoryReaderModal[\s\S]*?path=\{expandRow\.contentPath\}/,
  "file fullscreen expand uses the resolved content path",
);
assert.match(
  source,
  /export function MemoryReaderModal[\s\S]*?<DocumentReader[\s\S]*?navigation="rail"/,
  "file fullscreen expand uses the persistent shared contents rail",
);
// Expand used to fork by row kind — a canonical row opened the shared reader
// by opaque ID, a file row the contents rail. One kind remains, so the fork is
// gone and the file path above is the whole behaviour.
assert.doesNotMatch(
  source,
  /expandRow\?\.kind === "canonical"|CanonicalMemoryReader/,
  "the vault's expand branch and reader are retired",
);

// Responsive: panes gate on selection below the container breakpoint; reader has a Back button.
// Layout keys off the view's own container width (@container/memview), not the viewport,
// so the master-detail collapses to one pane inside narrow surfaces like the Studio drawer.
assert.match(source, /selectedRowId\s*\?\s*"hidden @min-\[1024px\]\/memview:flex"\s*:\s*"flex"/, "list pane hides below the container breakpoint when a row is selected");
assert.match(source, /selectedRowId\s*\?\s*"flex"\s*:\s*"hidden @min-\[1024px\]\/memview:flex"/, "reader wrapper hides below the container breakpoint when nothing is selected");
assert.match(
  source,
  /onBack=\{clearMemorySelection\}/,
  "reader receives the shared back-to-list handler",
);
assert.match(
  source,
  /row=\{shownRow\}/,
  "the path-bearing file reader receives file rows only",
);
// #7112: Studio's reader beside the list shows the newest memory until you
// choose one, without selecting it (selection still drives Back and phones).
assert.match(
  source,
  /const shownRow = selectedRow \?\? \(embedded && readerBeside \? unifiedRows\[0\] \?\? null : null\);/,
);
assert.match(source, /setReaderBeside\(root\.clientWidth >= 1024\)/, "the preview follows the same 1024px pane breakpoint");

const reader = await readFile(new URL("./familiars-memory-reader.tsx", import.meta.url), "utf8");
assert.match(reader, /aria-label="Back to list"/, "reader renders a Back button");
assert.match(reader, /@min-\[1024px\]\/memview:hidden/, "Back button is hidden at/above the container breakpoint");

// Grouping: a Group control drives groupMemoryRows over the paged rows.
assert.match(source, /value=\{groupMode\}/, "Group control is bound to groupMode");
assert.match(source, /groupMemoryRows\(pagedRows, groupMode\)/, "grouped mode wraps the paged rows");
assert.match(source, /groupMode === "none" \?/, "flat list renders only when group mode is none");
assert.doesNotMatch(source, /data-testid="memory-masthead"/, "the expanded masthead is replaced by a compact scope/status row");

// A selected familiar's list contains ONLY that familiar's memories — no
// shared/global-pool rows, so no "Coven-wide memory" divider exists.
assert.ok(
  !/Coven-wide memory/.test(source),
  "no shared-pool divider: the view is strictly scoped to the selected familiar",
);
assert.match(
  source,
  /entry\.familiarId === effectiveFamiliarFilter/,
  "file entries are strictly filtered to the selected familiar",
);

console.log("familiars-memory-master-detail: all assertions passed");
