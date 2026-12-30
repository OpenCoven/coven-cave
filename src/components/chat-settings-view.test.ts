// @ts-nocheck
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Consolidated chat settings (the Familiar page's Chat tab) + auto-archive on
// thread reflections. Source-contract tests in the repo's house style: the tab
// must exist on the chat surface, the settings view must round-trip the
// `chatAutoArchive` policy through /api/config, and the reflect flows must
// refresh the session list when a reflection auto-archived the thread.

const settingsView = readFileSync(new URL("./chat-settings-view.tsx", import.meta.url), "utf8");
const surface = readFileSync(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const chatView = readChatViewSource();

// --- chat-surface: Settings is merged into the Familiar scope -----------------

assert.match(
  surface,
  /type FamiliarsScope = "conversation" \| "coven" \| "familiar" \| "projects";/,
  "chat surface keeps the Familiar scope while Canvas lives in Explore",
);
assert.doesNotMatch(
  surface,
  /\{\s*id:\s*"settings",\s*label:\s*"Settings"\s*\}/,
  "chat does not expose Settings as a fifth top-level tab",
);
assert.doesNotMatch(
  surface,
  /scope === "settings" \? \([\s\S]*?<ChatSettingsView \/>/,
  "the ChatSurface no longer owns the consolidated ChatSettingsView branch",
);
// `localDaemonReady` existed only to gate the canonical vault, which could be
// read on Cave's own host alone. The vault moved to the dedicated memory
// application and the flag went with it, so the Familiar scope no longer
// threads a readiness prop nothing consumes.
assert.doesNotMatch(
  surface,
  /localDaemonReady/,
  "the retired daemon-readiness gate is not threaded into the Familiar scope",
);

// --- chat-settings-view: reads and writes the policy through /api/config ------

assert.match(
  settingsView,
  /normalizeChatAutoArchivePolicy\(json\.config\?\.chatAutoArchive\)/,
  "settings view must normalize the stored policy (tolerates partial/corrupt config)",
);
assert.match(
  settingsView,
  /fetch\("\/api\/config", \{ cache: "no-store"/,
  "settings view loads the live config, never a cached copy",
);
assert.match(
  settingsView,
  /fetch\("\/api\/config", \{\s*method: "PATCH",[\s\S]*?body: JSON\.stringify\(patch\)/,
  "settings view persists partial policies through the config PATCH merge",
);

// Every policy field is editable from the tab — master switch, the event
// triggers (task completion, thread reflection, PR merge), and the two
// idle windows.
for (const field of [
  "enabled",
  "archiveOnTaskCompletion",
  "archiveOnReflection",
  "archiveOnPrMerge",
  "externalAfterDays",
  "idleAfterDays",
]) {
  assert.match(
    settingsView,
    new RegExp(`update\\(\\{ ${field} \\}\\)`),
    `settings view edits ${field}`,
  );
}
assert.match(
  settingsView,
  /<Switch\b[\s\S]*?checked=\{checked\}/,
  "policy toggles are accessible switches, matching the settings shell idiom",
);
assert.match(
  settingsView,
  /After thread reflection/,
  "the reflection auto-archive toggle is labeled for what it does",
);
assert.match(
  settingsView,
  /After PR merge/,
  "the merged-PR auto-archive toggle is labeled for what it does",
);

// A failed save must not lie about state: revert the optimistic change.
assert.match(
  settingsView,
  /persistPolicy\(\{ chatAutoArchive: patch \}, \(\) => setPolicy\(previous\)\);/,
  "failed PATCHes revert the optimistic policy update",
);

// --- chat-settings-view: auto-rename policy round-trips through /api/config ----
assert.match(
  settingsView,
  /normalizeChatAutoRenamePolicy\(json\.config\?\.chatAutoRename\)/,
  "settings view normalizes the stored auto-rename policy too",
);
assert.match(
  settingsView,
  /persistPolicy\(\{ chatAutoRename: patch \}, \(\) => setRenamePolicy\(previous\)\);/,
  "auto-rename edits persist through the same config PATCH merge",
);
for (const field of ["enabled", "everyTurns", "preserveManualTitles"]) {
  assert.match(
    settingsView,
    new RegExp(`updateRename\\(\\{ ${field} \\}\\)`),
    `settings view edits auto-rename ${field}`,
  );
}
assert.match(
  settingsView,
  /\.catch\(\(\) => \{\s*restore\(\);\s*setSaveState\("error"\);/,
  "failed auto-rename PATCHes revert the optimistic update",
);
assert.match(settingsView, /Auto-rename/, "the auto-rename card is labeled");
assert.match(
  settingsView,
  /Keep titles I set/,
  "the preserve-manual-titles toggle is labeled for what it does",
);

// --- chat-view: reflect flows react to a reflection-triggered archive ---------

assert.match(
  chatView,
  /report: ThreadSelfReport; archivedAt\?: string/,
  "reflect responses carry the optional archive timestamp",
);
const refreshOnArchive = chatView.match(/if \(json\.archivedAt\) onSessionsChanged\?\.\(\);/g) ?? [];
assert.equal(
  refreshOnArchive.length,
  2,
  "both manual reflect and auto self-report refresh the session list when the thread archived",
);

console.log("chat-settings-view.test.ts ok");
