// @ts-nocheck
// Source pins for the new-session launcher's Queue group (cave-3lonn).
//
// The group is the launcher's third source of work, and it is the first one
// that costs a request — so what it must NOT do is as pinned as what it does:
// no polling, no chrome when the source is empty, and no second row
// vocabulary (the home first-load CSS cap has no room for one).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const hook = readFileSync(new URL("../lib/use-queue-followups.ts", import.meta.url), "utf8");
const emptyState = readFileSync(new URL("./chat-empty-state.tsx", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("./chat-new-dashboard.tsx", import.meta.url), "utf8");

test("the group uses the shared launcher lifecycle", () => {
  assert.match(hook, /useChatLauncherSnapshot\(readQueueFollowUps, null, enabled\)/);
});

test("the Queue project comes from the Queue's own selection, not the chat's", () => {
  assert.match(
    hook,
    /(?:fetch|sharedJsonFetch(?:<[^>]*>)?)\("\/api\/queue\/readiness"/,
    "readiness owns which project the Queue means",
  );
  assert.match(
    hook,
    /\/api\/queue\/issues\?mode=ready&projectRoot=\$\{encodeURIComponent\(project\.root\)\}/,
    "ready issues are read for that project root",
  );
  assert.match(
    hook,
    /if \(signal\.aborted \|\| !project\?\.root\) return \{ items: \[\], context: null \}/,
    "no selected project resolves to an empty snapshot, not an error",
  );
});

test("both new-session surfaces mount the group, and neither renders it empty", () => {
  for (const [name, source] of [["zero-turn page", emptyState], ["new-chat dashboard", dashboard]]) {
    assert.match(source, /useQueueFollowUps\(familiar\.id/, `${name} mounts the snapshot`);
    assert.match(
      source,
      /startFromGroup\("queue", queueRows\.length, queueFollowUps\.rows\.length\)/,
      `${name} counts the capped rows against every parked follow-up`,
    );
    assert.match(
      source,
      /if \(queueRows\.length > 0\) \{/,
      `${name} contributes no Queue band when nothing is parked`,
    );
    assert.match(
      source,
      /ariaLabel: queueFollowUpLabel\(row\)/,
      `${name} gives each tile a full-context accessible name`,
    );
  }
});

test("rows reuse the shared band grammar — no second vocabulary", () => {
  // Chat.dc.html 2b: both surfaces feed ChatStartFromBands the same tile
  // shape, so neither can grow a row vocabulary the other does not have.
  for (const [name, source] of [["zero-turn page", emptyState], ["new-chat dashboard", dashboard]]) {
    assert.match(
      source,
      /meta: queueGroup,[\s\S]{0,400}?ariaLabel: queueFollowUpLabel\(row\)/,
      `${name} builds its Queue tiles from the shared band model`,
    );
    assert.match(
      source,
      /from "@\/components\/chat-start-from-bands"/,
      `${name} renders through the shared launcher`,
    );
  }
});

// The per-kind "sheds the Queue band before the Chats band" compact-height
// assertion was removed in cave-drsph. It pinned a
// `.cave-sf__band[data-kind="queue"]` @container rule in home-dashboard.css
// that "Compact home dashboard and composer" (641ccac12) deleted as dead CSS
// -- ChatStartFromBands renders one active band at a time via tabs
// (`.cave-sf__source`) and a single deck (`.cave-sf__deck`), never a stacked
// `.cave-sf__band` per kind, so that selector never matched real markup even
// before the cleanup. The compact-height tiers that remain intentionally no
// longer hide whole bands by pane height (see the CSS's own "nothing is
// hidden solely because the pane is short" comment).

test("starting a follow-up opens the work in place", () => {
  // The dashboard has no composer of its own, so it briefs a fresh chat
  // through the established new-chat bridge; the zero-turn page already has a
  // composer, so it fills that instead of navigating away.
  assert.match(
    dashboard,
    /new CustomEvent\("cave:agents-new-chat", \{[\s\S]{0,200}initialPrompt: `Pick up \$\{issueId\}: \$\{title\}`/,
    "the dashboard briefs a new chat with the issue",
  );
  assert.match(
    emptyState,
    /onPick: \(\) => onPrompt\?\.\(`Pick up \$\{row\.id\}: \$\{row\.title\}`\)/,
    "the zero-turn page fills its own composer",
  );
});
