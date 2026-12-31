import assert from "node:assert/strict";
import {
  DEFAULT_CHAT_AUTO_RENAME_POLICY,
  MAX_RENAME_TURNS,
  MIN_RENAME_TURNS,
  clampRenameTurns,
  isAutoOwnedTitle,
  isRenameDueAtTurn,
  normalizeChatAutoRenamePolicy,
  renameTitleFromLatestExchange,
  renameTitleFromRecentExchanges,
  hasMaterialTitleChange,
} from "./chat-auto-rename.ts";

// ── Defaults ─────────────────────────────────────────────────────────────────
// Enabled checkpoints evaluate whether the topic actually changed.
assert.equal(DEFAULT_CHAT_AUTO_RENAME_POLICY.enabled, true);
assert.equal(DEFAULT_CHAT_AUTO_RENAME_POLICY.everyTurns, 4);
assert.equal(DEFAULT_CHAT_AUTO_RENAME_POLICY.preserveManualTitles, true);

// ── Normalizer tolerates junk, clamps the cadence ────────────────────────────
assert.deepEqual(normalizeChatAutoRenamePolicy(null), DEFAULT_CHAT_AUTO_RENAME_POLICY);
assert.deepEqual(normalizeChatAutoRenamePolicy("nope" as never), DEFAULT_CHAT_AUTO_RENAME_POLICY);
assert.equal(normalizeChatAutoRenamePolicy({ everyTurns: 0 }).everyTurns, MIN_RENAME_TURNS);
assert.equal(normalizeChatAutoRenamePolicy({ everyTurns: 999 }).everyTurns, MAX_RENAME_TURNS);
assert.equal(normalizeChatAutoRenamePolicy({ everyTurns: 6.9 }).everyTurns, 6);
assert.equal(normalizeChatAutoRenamePolicy({ everyTurns: "x" as never }).everyTurns, 4);
assert.equal(normalizeChatAutoRenamePolicy({ enabled: true }).enabled, true);
assert.equal(
  normalizeChatAutoRenamePolicy({ preserveManualTitles: false }).preserveManualTitles,
  false,
);
assert.equal(clampRenameTurns(1, 4), MIN_RENAME_TURNS);
assert.equal(clampRenameTurns(NaN, 4), 4);

// ── Cadence: due at positive multiples of everyTurns, never before ───────────
assert.equal(isRenameDueAtTurn(1, 4), false, "turn 1 is the first-exchange name's job");
assert.equal(isRenameDueAtTurn(3, 4), false);
assert.equal(isRenameDueAtTurn(4, 4), true);
assert.equal(isRenameDueAtTurn(8, 4), true);
assert.equal(isRenameDueAtTurn(6, 4), false);
assert.equal(isRenameDueAtTurn(2, 2), true);
assert.equal(isRenameDueAtTurn(0, 4), false);
assert.equal(isRenameDueAtTurn(4.5, 4), false, "non-integer turn counts never fire");

// ── Ownership: manual titles are sacred (preserveManualTitles on) ────────────
const defaults = new Set(["New chat", "Fix the sync path"]);
assert.equal(
  isAutoOwnedTitle({ current: null, lastAutoTitle: null, autoDefaults: defaults, preserveManualTitles: true }),
  true,
  "no title yet → ours to set",
);
assert.equal(
  isAutoOwnedTitle({ current: "New chat", lastAutoTitle: null, autoDefaults: defaults, preserveManualTitles: true }),
  true,
  "still an auto default → replaceable",
);
assert.equal(
  isAutoOwnedTitle({ current: "Deploying to prod", lastAutoTitle: "Deploying to prod", autoDefaults: defaults, preserveManualTitles: true }),
  true,
  "we set it last → replaceable",
);
assert.equal(
  isAutoOwnedTitle({ current: "My hand-picked name", lastAutoTitle: "Deploying to prod", autoDefaults: defaults, preserveManualTitles: true }),
  false,
  "a human's title is never overwritten while preserve is on",
);
assert.equal(
  isAutoOwnedTitle({ current: "My hand-picked name", lastAutoTitle: null, autoDefaults: defaults, preserveManualTitles: false }),
  true,
  "preserve off → auto-rename may take over any title",
);

// ── P1: explicit manual ownership wins over text equality ────────────────────
// When the cave-config state carries an explicit sessionTitleManual marker,
// isAutoOwnedTitle must return false regardless of text match with autoDefaults.
// This prevents provenance inference from falsely reclaiming a user-chosen
// title that happens to equal "New chat" or a first-prompt summary default.
assert.equal(
  isAutoOwnedTitle({
    current: "New chat",
    lastAutoTitle: null,
    autoDefaults: defaults,
    preserveManualTitles: true,
    explicitlyManual: true,
  }),
  false,
  "explicitly manual 'New chat' is never auto-owned, even though it equals an autoDefault",
);
assert.equal(
  isAutoOwnedTitle({
    current: "Fix the sync path",
    lastAutoTitle: null,
    autoDefaults: defaults,
    preserveManualTitles: true,
    explicitlyManual: true,
  }),
  false,
  "explicitly manual first-prompt summary is never auto-owned, even though it equals an autoDefault",
);
// explicitlyManual wins over lastAutoTitle match too.
assert.equal(
  isAutoOwnedTitle({
    current: "Deploying to prod",
    lastAutoTitle: "Deploying to prod",
    autoDefaults: defaults,
    preserveManualTitles: true,
    explicitlyManual: true,
  }),
  false,
  "explicitly manual title wins even when current equals lastAutoTitle",
);
// explicitlyManual with preserveManualTitles: false — preserve flag is off so
// manual marker is not consulted; caller explicitly opted out of protection.
assert.equal(
  isAutoOwnedTitle({
    current: "New chat",
    lastAutoTitle: null,
    autoDefaults: defaults,
    preserveManualTitles: false,
    explicitlyManual: true,
  }),
  true,
  "preserve off — auto-rename may take over any title including explicitly manual ones",
);
// Auto-set "New chat" without explicitlyManual remains replaceable.
assert.equal(
  isAutoOwnedTitle({
    current: "New chat",
    lastAutoTitle: null,
    autoDefaults: defaults,
    preserveManualTitles: true,
    explicitlyManual: false,
  }),
  true,
  "auto-set 'New chat' without explicit manual marker remains replaceable",
);


assert.equal(
  renameTitleFromLatestExchange({ userText: "help me migrate the auth service to OAuth", assistantText: "" }),
  "Migrate auth service",
);
assert.equal(renameTitleFromLatestExchange({ userText: "", assistantText: "" }), null);
assert.equal(
  renameTitleFromLatestExchange({ userText: null, assistantText: "## Rollback plan\nsteps…" }),
  "Rollback plan",
  "falls back to an assistant heading when the user turn is empty",
);

// ── renameTitleFromLatestExchange inherits the ≤40 char / ≤4 word contract ───
{
  const title = renameTitleFromLatestExchange({ userText: "help me migrate the auth service to OAuth", assistantText: "" });
  assert.ok(title !== null, "yields a title");
  assert.ok(title.length <= 40, `≤40 chars: "${title}" (${title.length})`);
  const wc = title.replace(/…$/, "").trimEnd().split(/\s+/).length;
  assert.ok(wc <= 7, `≤4 words: "${title}" (${wc})`);
}

// ── Long/over-limit inputs: ≤40 chars, ≤4 words, differs from raw input ──────
{
  const overLimitText =
    "I need you to help me carefully investigate and fix the session synchronization and cache " +
    "invalidation issues causing slow performance in our distributed application infrastructure today";
  const title = renameTitleFromLatestExchange({ userText: overLimitText, assistantText: "" });
  assert.ok(title !== null, "over-limit text yields a title");
  assert.ok(title.length <= 40, `≤40 chars: "${title}" (${title.length})`);
  const wc = title.replace(/…$/, "").trimEnd().split(/\s+/).length;
  assert.ok(wc <= 7, `≤4 words: "${title}" (${wc})`);
  assert.notEqual(title, overLimitText, "output differs from raw input");
}

assert.equal(hasMaterialTitleChange("Database migration plan", "Database migration tests"), false);
assert.equal(hasMaterialTitleChange("DATABASE migration", "Database migration"), false);
assert.equal(hasMaterialTitleChange("Database migration", "Thanks"), false);
assert.equal(hasMaterialTitleChange("Database migration", "Continue please"), false);
assert.equal(hasMaterialTitleChange("Database migration plan", "Keychain recovery testing"), true);
assert.equal(hasMaterialTitleChange("Fix database migrations", "Update database migrations"), false);
assert.equal(hasMaterialTitleChange(null, "Database migration plan"), true);
assert.equal(hasMaterialTitleChange("New chat", "Database migration plan"), true);
assert.equal(hasMaterialTitleChange("Database migration", ""), false);
assert.equal(hasMaterialTitleChange("Cafe\u0301 database plan", "Caf\u00e9 database tests"), false);

// A go-ahead names nothing; the request it answers still does (#7104).
assert.equal(
  renameTitleFromRecentExchanges([
    { userText: "yes do that", assistantText: "Done." },
    { userText: "Add a CSV export to the billing report", assistantText: "Shall I?" },
  ]),
  "Add CSV export",
);
assert.equal(renameTitleFromRecentExchanges([{ userText: "thanks!", assistantText: "Any time." }]), null, "nothing to name it after");

console.log("chat-auto-rename.test.ts ok");
