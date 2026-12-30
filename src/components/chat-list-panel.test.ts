// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./chat-list.tsx", import.meta.url), "utf8");

assert.match(
  source,
  /familiar-panel-dossier/,
  "ChatList should render a compact agent dossier header for the side panel",
);

assert.match(source, /<h1 className="chat-sessions-title[^"]*">Chats<\/h1>/, "the list identifies the surface once");
assert.match(source, /<FamiliarAvatar[^>]*familiar=\{rowFamiliar\}/, "each session identifies its familiar");
// NOTE: the running/project-count "Stats" summary that used to live in the
// dossier header was deliberately removed for side-panel optimization
// (chat-list.tsx: "Stats removed for sidepanel optimization"). The former
// `runningCount`/`projectCount` assertions were dropped here to match.

assert.match(
  source,
  /import \{ EmptyState \} from "@\/components\/ui\/empty-state"/,
  "ChatList should use the shared EmptyState primitive",
);

assert.match(
  source,
  /<EmptyState[\s\S]*headline=\{filteredByFamiliar \? "No chats match these filters" : "No chats yet"\}/,
  "ChatList empty state should render through the shared EmptyState primitive",
);

// The title row already holds the one New chat action, so the empty page adds
// no second one. Archived chats are the only other place to go (#7312).
assert.match(
  source,
  /: "No chats yet"\}[\s\S]{0,500}?setShowArchived\(true\)[\s\S]{0,60}?Archived chats/,
  "an empty list still leads to archived chats",
);
assert.doesNotMatch(source, /Ready for a new thread|Start with context/, "the empty page doesn't repeat its action");

assert.doesNotMatch(
  source,
  /flex h-full flex-col items-center justify-center gap-4 px-8 text-center/,
  "ChatList should not keep the sparse centered empty-state layout from the screenshot",
);

assert.doesNotMatch(source, /All project conversations/, "The Chats heading does not repeat aggregate workspace context.");

// Placement guard, not a familiar-selection one: the CTA moved OUT of the
// `{familiar && …}` branch in cave-n3jg2 — the handoff gives the surface one
// title row (serif heading · session count · one primary action), so a single
// unconditional "New chat" button replaces the two conditional CTAs that
// used to live in the identity row and the filter row. The argument is named
// only to anchor the match — it was renamed fallbackFamiliarId →
// scopedFamiliarId when the silent familiars[0] default was retired.
assert.match(
  source,
  /<h1 className="chat-sessions-title[\s\S]{0,2400}?<Button[\s\S]{0,240}?variant="primary"[\s\S]{0,160}?size="sm"[\s\S]{0,240}?onNewChat\(undefined, scopedFamiliarId\)[\s\S]{0,400}?New chat\s*\n\s*<\/Button>/,
  "The surface title row carries the one New chat action",
);
// The grouping control sits on the SAME title row, between the flex-1 spacer
// and the primary CTA — a view control, not a second action (cave-zdbij). It
// must never render as a second primary CTA or inside the search/status
// toolbar (which keeps its one-line contract).
assert.match(
  source,
  /<span className="flex-1" \/>[\s\S]{0,650}?role="group"[\s\S]{0,120}?aria-label="Group chats by"[\s\S]{0,1400}?<Button[\s\S]{0,200}?variant="primary"/,
  "the grouping control sits on the title row beside the one New chat action",
);
assert.doesNotMatch(
  source,
  /\{familiar && \(\s*<button[\s\S]{0,200}?onNewChat\(undefined, scopedFamiliarId\)/,
  "the old familiar-conditional duplicate CTA is gone — one surface, one primary action",
);
assert.match(
  source,
  /<SearchField\s+ref=\{searchRef\}[\s\S]{0,700}?aria-label="Filter chats"/,
  "the session filter uses the shared labeled search field and retains its shortcut ref",
);
assert.match(
  source,
  /<Button[\s\S]{0,120}?variant="ghost"[\s\S]{0,120}?size="sm"[\s\S]{0,160}?className="chat-status-chip"/,
  "status filters should reuse the compact shared Button geometry",
);
assert.match(
  source,
  /<Button[\s\S]{0,120}?variant="secondary"[\s\S]{0,120}?size="sm"[\s\S]{0,320}?className="chat-sessions-sort"/,
  "the sort menu trigger should reuse the shared secondary Button",
);
assert.match(
  source,
  /<IconButton[\s\S]{0,160}?icon="ph:plus-bold"[\s\S]{0,160}?variant="primary"[\s\S]{0,240}?aria-label="New chat"/,
  "compact layouts should use the shared primary IconButton",
);
