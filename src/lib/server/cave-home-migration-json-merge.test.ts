import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CaveState, CaveTravelQueueItem } from "../cave-config.ts";

const roots: string[] = [];
const { migrateCaveHome } = await import("./cave-home-migration.ts");
const { caveHomeMigrationStatus } = await import("./cave-home-migration-status.ts");
const { createDefaultPreferences } = await import("../preferences-schema.ts");

async function home(name: string) {
  const root = await mkdtemp(path.join(tmpdir(), `cave-home-${name}-`));
  roots.push(root);
  process.env.COVEN_HOME = path.join(root, ".coven");
  delete process.env.COVEN_CAVE_HOME;
  delete process.env.COVEN_PREFERENCES_PATH;
  delete process.env.COVEN_THEME_PATH;
  delete process.env.COVEN_BACKDROP_PATH;
  await mkdir(process.env.COVEN_HOME, { recursive: true });
  return { root, coven: process.env.COVEN_HOME, cave: path.join(process.env.COVEN_HOME, "cave") };
}

async function json(target: string) {
  return JSON.parse(await readFile(target, "utf8"));
}

async function kind(target: string) {
  try {
    const value = await lstat(target);
    return value.isSymbolicLink() ? "symlink" : value.isDirectory() ? "dir" : "file";
  } catch {
    return "missing";
  }
}

async function denySymlink() {
  const error = new Error("Administrator privilege required") as NodeJS.ErrnoException;
  error.code = "EPERM";
  throw error;
}

async function migrationDetail(legacy: string) {
  const detail = (await caveHomeMigrationStatus()).details.find((entry) => entry.legacy === legacy);
  assert.ok(detail, `${legacy} has a migration detail`);
  return detail;
}

// A state file from an older Cave can lack the maps added since.
type SavedState = Partial<CaveState> & Required<Pick<CaveState,
  "sessionFamiliar" | "sessionArchived" | "sessionFlow" | "sessionFlowCompleted" | "sessionFlowAmbiguous" | "travel">>;

const baseState = (): SavedState => ({
  sessionFamiliar: {}, sessionTitles: {}, sessionArchived: {}, sessionSacrificed: {},
  sessionKeep: {}, sessionArchiveExtendedUntil: {}, sessionOwned: {}, mergedPrAutoArchived: {},
  sessionFlow: {}, sessionFlowCompleted: {}, sessionFlowAmbiguous: {},
  travel: {
    manualOffline: false, hubUnreachableSince: null, lastHubReachableAt: null,
    staleCache: false, localSubdaemonWakeRequestedAt: null, localBindHost: "127.0.0.1",
    offlineQueue: [],
  },
});

try {
  // Inbox records present in both snapshots merge by stable ID; the newer
  // revision/timestamp wins.
  {
    const { coven, cave } = await home("inbox");
    await mkdir(cave, { recursive: true });
    await writeFile(path.join(coven, "cave-inbox.json"), JSON.stringify({ version: 1, items: [
      { id: "shared", title: "newer", revision: 2, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-03-01T00:00:00Z" },
    ] }));
    await writeFile(path.join(cave, "inbox.json"), JSON.stringify({ version: 1, items: [
      { id: "shared", title: "older", revision: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-02-01T00:00:00Z" },
    ] }));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.deepEqual(result.errors, []);
    const merged = await json(path.join(cave, "inbox.json"));
    assert.deepEqual(merged.items.map((item: { id: string }) => item.id), ["shared"]);
    assert.equal(merged.items.find((item: { id: string }) => item.id === "shared").title, "newer");
    assert.equal((await caveHomeMigrationStatus()).migrated, true);
  }

  // Inbox deletion removes an ID without leaving a tombstone. A one-sided
  // item may therefore be either a new item or one deleted from the other
  // snapshot, so automatic union must leave both files for explicit review.
  {
    const { coven, cave } = await home("inbox-ambiguous-deletion");
    await mkdir(cave, { recursive: true });
    const deleted = { id: "deleted", title: "Removed", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
    await writeFile(path.join(coven, "cave-inbox.json"), JSON.stringify({ version: 1, items: [deleted] }));
    await writeFile(path.join(cave, "inbox.json"), JSON.stringify({ version: 1, items: [] }));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-inbox.json"));
    assert.deepEqual((await json(path.join(cave, "inbox.json"))).items, [], "deleted canonical item is not resurrected");
    assert.equal((await caveHomeMigrationStatus()).conflicts.includes("cave-inbox.json"), true);
  }

  // Duplicate IDs inside one snapshot are malformed. Collapsing them through
  // a Map would silently discard one record during automatic reconciliation.
  {
    const { coven, cave } = await home("inbox-duplicate-id");
    await mkdir(cave, { recursive: true });
    const first = { id: "duplicate", title: "first", revision: 1, updatedAt: "2026-01-01T00:00:00Z" };
    const second = { id: "duplicate", title: "second", revision: 2, updatedAt: "2026-02-01T00:00:00Z" };
    await writeFile(path.join(coven, "cave-inbox.json"), JSON.stringify({ version: 1, items: [first, second] }));
    await writeFile(path.join(cave, "inbox.json"), JSON.stringify({ version: 1, items: [first] }));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-inbox.json"));
    assert.deepEqual((await json(path.join(cave, "inbox.json"))).items, [first]);
  }

  // Append-only state maps and queued work are unioned without dropping
  // legacy-only keys.
  {
    const { coven, cave } = await home("state");
    await mkdir(cave, { recursive: true });
    const legacy = baseState();
    legacy.sessionFamiliar.legacy = "nova";
    legacy.sessionFlow.legacy = { flowId: "flow", runId: "legacy-run" };
    legacy.sessionFlowCompleted.legacy = false;
    legacy.sessionFlowAmbiguous.uncertain = true;
    legacy.travel.offlineQueue.push({ id: "legacy-work", kind: "job", summary: "Legacy", createdAt: "2026-01-01T00:00:00Z", status: "pending" });
    const canonical = baseState();
    canonical.sessionFamiliar.current = "salem";
    canonical.sessionFlow.current = { flowId: "flow", runId: "current-run" };
    canonical.sessionFlowCompleted.current = true;
    canonical.travel.offlineQueue.push({ id: "current-work", kind: "job", summary: "Current", createdAt: "2026-02-01T00:00:00Z", status: "pending" });
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    await migrateCaveHome({ createSymlink: denySymlink });
    const merged = await json(path.join(cave, "state.json"));
    assert.deepEqual(Object.keys(merged.sessionFamiliar).sort(), ["current", "legacy"]);
    assert.deepEqual(merged.sessionFlow, { ...legacy.sessionFlow, ...canonical.sessionFlow });
    assert.deepEqual(merged.sessionFlowCompleted, { legacy: false, current: true });
    assert.deepEqual(merged.sessionFlowAmbiguous, { uncertain: true });
    assert.deepEqual(merged.travel.offlineQueue.map((item: { id: string }) => item.id).sort(), ["current-work", "legacy-work"]);
  }

  // Title revisions are monotonic counters rather than competing state.
  // Reconcile matching title ownership first, then retain the greatest
  // observed revision while preserving equal and one-sided legacy counters.
  {
    const { coven, cave } = await home("state-title-revisions");
    await mkdir(cave, { recursive: true });
    const legacy = baseState();
    legacy.sessionTitles = { divergent: "Shared title", equal: "Equal title" };
    legacy.sessionTitleAuto = {};
    legacy.sessionTitleManual = { divergent: true, equal: true };
    legacy.sessionTitleRevision = { divergent: 7, equal: 4, legacyOnly: 2 };
    const canonical = baseState();
    canonical.sessionTitles = { divergent: "Shared title", equal: "Equal title" };
    canonical.sessionTitleAuto = {};
    canonical.sessionTitleManual = { divergent: true, equal: true };
    canonical.sessionTitleRevision = { divergent: 9, equal: 4, canonicalOnly: 3 };
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.deepEqual(result.errors, []);
    assert.deepEqual((await json(path.join(cave, "state.json"))).sessionTitleRevision, {
      divergent: 9,
      equal: 4,
      legacyOnly: 2,
      canonicalOnly: 3,
    });
  }

  // Invalid revisions must not enter canonical state through reconciliation.
  for (const [name, invalid] of [
    ["negative", -1],
    ["fractional", 1.5],
    ["string", "2"],
    ["unsafe", Number.MAX_SAFE_INTEGER + 1],
  ]) {
    const { coven, cave } = await home(`state-title-revision-${name}`);
    await mkdir(cave, { recursive: true });
    const legacy = baseState();
    // @ts-expect-error a damaged or hand-edited state file can hold a revision of any type
    legacy.sessionTitleRevision = { invalid };
    const canonical = baseState();
    canonical.sessionTitleRevision = {};
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-state.json"));
    assert.deepEqual((await json(path.join(cave, "state.json"))).sessionTitleRevision, {});
    assert.match(
      (await migrationDetail("cave-state.json")).summary,
      /sessionTitleRevision.*malformed/,
    );
  }

  // Identical snapshots bypass mergeState, so canonical validation must reject
  // malformed title-revision values and non-record map shapes on that path too.
  for (const [name, sessionTitleRevision] of [
    ["negative-value", { invalid: -1 }],
    ["array", []],
    ["null", null],
    ["string", "invalid"],
  ]) {
    const { coven, cave } = await home(`state-identical-title-revision-${name}`);
    await mkdir(cave, { recursive: true });
    const state = baseState();
    // @ts-expect-error a damaged or hand-edited state file can hold a map of any shape
    state.sessionTitleRevision = sessionTitleRevision;
    const snapshot = JSON.stringify(state);
    await writeFile(path.join(coven, "cave-state.json"), snapshot);
    await writeFile(path.join(cave, "state.json"), snapshot);
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.equal(
      result.errors.some((error) => error.legacy === "cave-state.json"),
      true,
      `${name} must fail canonical validation`,
    );
    assert.deepEqual((await json(path.join(cave, "state.json"))).sessionTitleRevision, sessionTitleRevision);
    assert.equal(await kind(path.join(coven, "cave-state.json")), "file");
  }

  // A larger revision cannot choose between genuinely conflicting titles or
  // ownership. Those conflicts must remain available for explicit review.
  for (const [name, mutateLegacy, expectedConflict] of [
    ["title", (state: SavedState) => {
      state.sessionTitles = { shared: "Legacy title" };
      state.sessionTitleManual = { shared: true };
    }, "sessionTitles"],
    ["ownership", (state: SavedState) => {
      state.sessionTitles = { shared: "Shared title" };
      state.sessionTitleManual = { shared: true };
    }, "sessionTitleManual"],
  ] as const) {
    const { coven, cave } = await home(`state-title-revision-conflicting-${name}`);
    await mkdir(cave, { recursive: true });
    const legacy = baseState();
    mutateLegacy(legacy);
    legacy.sessionTitleRevision = { shared: 9 };
    const canonical = baseState();
    canonical.sessionTitles = { shared: name === "title" ? "Canonical title" : "Shared title" };
    canonical.sessionTitleManual = {};
    canonical.sessionTitleRevision = { shared: 2 };
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-state.json"));
    assert.deepEqual((await json(path.join(cave, "state.json"))).sessionTitleRevision, { shared: 2 });
    assert.match(
      (await migrationDetail("cave-state.json")).summary,
      new RegExp(expectedConflict),
    );
  }

  // Session titles, archive markers, and keep markers delete keys during
  // ordinary user actions. A one-sided key cannot be distinguished from a
  // later deletion, so preserve both snapshots for explicit review.
  {
    const { coven, cave } = await home("state-ambiguous-deleted-key");
    await mkdir(cave, { recursive: true });
    const legacy = baseState();
    legacy.sessionArchived.session = "2026-01-01T00:00:00Z";
    const canonical = baseState();
    canonical.sessionFamiliar.current = "salem";
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-state.json"));
    assert.deepEqual((await json(path.join(cave, "state.json"))).sessionArchived, {});
    assert.equal((await caveHomeMigrationStatus()).conflicts.includes("cave-state.json"), true);
  }

  // Queue statuses have no revision and can move from failed back to syncing
  // on retry, so divergent snapshots must not be ranked as if monotonic.
  {
    const { coven, cave } = await home("state-ambiguous-queue-status");
    await mkdir(cave, { recursive: true });
    const item = { id: "shared-work", kind: "job", summary: "Shared", createdAt: "2026-01-01T00:00:00Z" } as const;
    const legacy = baseState();
    legacy.travel.offlineQueue.push({ ...item, status: "failed", lastError: "old failure" });
    const canonical = baseState();
    canonical.travel.offlineQueue.push({ ...item, status: "syncing" });
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-state.json"));
    assert.equal((await json(path.join(cave, "state.json"))).travel.offlineQueue[0].status, "syncing");
    assert.equal((await caveHomeMigrationStatus()).conflicts.includes("cave-state.json"), true);
  }

  // A duplicate queue ID within one snapshot is likewise ambiguous and must
  // not be deduplicated as though it were the same item from both snapshots.
  {
    const { coven, cave } = await home("state-duplicate-queue-id");
    await mkdir(cave, { recursive: true });
    const item: CaveTravelQueueItem = { id: "duplicate", kind: "job", summary: "Duplicate", createdAt: "2026-01-01T00:00:00Z", status: "pending" };
    const legacy = baseState();
    legacy.travel.offlineQueue.push(item, { ...item, status: "failed" });
    const canonical = baseState();
    canonical.travel.offlineQueue.push(item);
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-state.json"));
    assert.deepEqual((await json(path.join(cave, "state.json"))).travel.offlineQueue, canonical.travel.offlineQueue);
  }

  // Travel mode can transition in both directions. Without a transition
  // revision, an older true value must not override a newer return-online
  // snapshot during an otherwise mergeable state reconciliation.
  {
    const { coven, cave } = await home("state-ambiguous-travel-mode");
    await mkdir(cave, { recursive: true });
    const legacy = baseState();
    legacy.travel.manualOffline = true;
    legacy.travel.staleCache = true;
    const canonical = baseState();
    await writeFile(path.join(coven, "cave-state.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "state.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-state.json"));
    assert.equal((await json(path.join(cave, "state.json"))).travel.manualOffline, false);
    assert.equal((await caveHomeMigrationStatus()).conflicts.includes("cave-state.json"), true);
  }

  // Theme selection can merge independently because it has its own revision
  // and timestamp.
  {
    const { coven, cave } = await home("preferences");
    await mkdir(cave, { recursive: true });
    const legacy = createDefaultPreferences(true);
    legacy.revision = 2;
    legacy.updatedAt = "2026-01-01T00:00:00Z";
    legacy.appearance.theme.id = "claymorphism";
    legacy.appearance.theme.selectionRevision = 9;
    legacy.appearance.theme.updatedAt = "2026-04-01T00:00:00Z";
    const canonical = createDefaultPreferences(true);
    canonical.revision = 8;
    canonical.updatedAt = "2026-03-01T00:00:00Z";
    await writeFile(path.join(coven, "cave-preferences.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "preferences.json"), JSON.stringify(canonical));
    await migrateCaveHome({ createSymlink: denySymlink });
    const merged = await json(path.join(cave, "preferences.json"));
    assert.equal(merged.appearance.theme.id, "claymorphism", "newer independent theme selection wins");
    assert.equal(merged.revision, 9);
  }

  // A file-wide revision cannot establish which side owns independent
  // section edits. Leave both snapshots reviewable instead of letting the
  // larger revision silently discard a unique change from the other side.
  {
    const { coven, cave } = await home("preferences-ambiguous-sections");
    await mkdir(cave, { recursive: true });
    const legacy = createDefaultPreferences(true);
    legacy.revision = 2;
    legacy.updatedAt = "2026-01-01T00:00:00Z";
    legacy.general.stopPhrase = "legacy stop";
    const canonical = createDefaultPreferences(true);
    canonical.revision = 8;
    canonical.updatedAt = "2026-03-01T00:00:00Z";
    canonical.general.celebrations = false;
    await writeFile(path.join(coven, "cave-preferences.json"), JSON.stringify(legacy));
    await writeFile(path.join(cave, "preferences.json"), JSON.stringify(canonical));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-preferences.json"));
    assert.equal((await caveHomeMigrationStatus()).conflicts.includes("cave-preferences.json"), true);
    assert.equal((await json(path.join(coven, "cave-preferences.json"))).general.stopPhrase, "legacy stop");
    assert.equal((await json(path.join(cave, "preferences.json"))).general.celebrations, false);
  }

  // Divergent board copies never auto-merge (conservative philosophy from
  // cave-5ax2): a one-sided card is ambiguous, so startup reconciliation
  // leaves both files and the durable summary advertises the explicit
  // card-id merge alongside the whole-file choices (cave-6z41).
  {
    const { coven, cave } = await home("board-no-auto");
    await mkdir(cave, { recursive: true });
    await writeFile(path.join(coven, "cave-board.json"), JSON.stringify({ version: 1, cards: [
      { id: "legacy-only", title: "Legacy card", status: "backlog", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z" },
    ] }));
    await writeFile(path.join(cave, "board.json"), JSON.stringify({ version: 1, cards: [
      { id: "canonical-only", title: "Canonical card", status: "backlog", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-03T00:00:00Z" },
    ] }));
    const result = await migrateCaveHome({ createSymlink: denySymlink });
    assert.deepEqual(result.errors, []);
    assert.ok(result.skipped.includes("cave-board.json"), "board conflict must not auto-resolve");
    assert.deepEqual((await json(path.join(cave, "board.json"))).cards.map((card: { id: string }) => card.id), ["canonical-only"], "canonical copy untouched without an explicit choice");
    const status = await caveHomeMigrationStatus();
    assert.equal(status.conflicts.includes("cave-board.json"), true);
    const detail = status.details.find((entry) => entry.legacy === "cave-board.json");
    assert.ok(detail);
    assert.equal(detail.strategy, "board");
    assert.deepEqual(detail.actions, ["merge", "keep-canonical", "recover-legacy", "defer"], "the card-id merge is offered first among the resolutions");
    assert.match(detail.summary, /card-id merge/, "the conflict summary suggests the lossless merge");

    // The explicit merge unions by card id: every one-sided card from BOTH
    // copies is kept — the whole point after the near-loss incident.
    const merged = await migrateCaveHome({ legacy: "cave-board.json", action: "merge", createSymlink: denySymlink });
    assert.deepEqual(merged.errors, []);
    assert.ok(merged.resolved.includes("cave-board.json"));
    const board = await json(path.join(cave, "board.json"));
    assert.deepEqual(board.cards.map((card: { id: string }) => card.id), ["canonical-only", "legacy-only"], "canonical order first, recovered legacy cards appended");
    assert.equal((await caveHomeMigrationStatus()).migrated, true);
  }

  // A card present in both copies resolves to the newest per-card updatedAt,
  // and the file version keeps the larger of the two.
  {
    const { coven, cave } = await home("board-newest-wins");
    await mkdir(cave, { recursive: true });
    await writeFile(path.join(coven, "cave-board.json"), JSON.stringify({ version: 3, cards: [
      { id: "shared", title: "newer legacy edit", status: "review", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-03-01T00:00:00Z" },
    ] }));
    await writeFile(path.join(cave, "board.json"), JSON.stringify({ version: 2, cards: [
      { id: "shared", title: "older canonical edit", status: "backlog", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-02-01T00:00:00Z" },
    ] }));
    const result = await migrateCaveHome({ legacy: "cave-board.json", action: "merge", createSymlink: denySymlink });
    assert.deepEqual(result.errors, []);
    assert.ok(result.resolved.includes("cave-board.json"));
    const board = await json(path.join(cave, "board.json"));
    assert.equal(board.cards.length, 1);
    assert.equal(board.cards[0].title, "newer legacy edit");
    assert.equal(board.version, 3);
  }

  // A shared card whose copies differ at the same updatedAt has no safe
  // winner; the explicit merge refuses instead of guessing.
  {
    const { coven, cave } = await home("board-ambiguous-edit");
    await mkdir(cave, { recursive: true });
    await writeFile(path.join(coven, "cave-board.json"), JSON.stringify({ version: 1, cards: [
      { id: "shared", title: "legacy words", status: "backlog", updatedAt: "2026-02-01T00:00:00Z" },
    ] }));
    await writeFile(path.join(cave, "board.json"), JSON.stringify({ version: 1, cards: [
      { id: "shared", title: "canonical words", status: "backlog", updatedAt: "2026-02-01T00:00:00Z" },
    ] }));
    const result = await migrateCaveHome({ legacy: "cave-board.json", action: "merge", createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-board.json"));
    assert.equal((await json(path.join(cave, "board.json"))).cards[0].title, "canonical words", "canonical copy untouched by the refused merge");
    const detail = await migrationDetail("cave-board.json");
    assert.match(detail.summary, /without a usable updatedAt order/);
  }

  // Duplicate card ids inside one copy are malformed: a Map union would
  // silently discard one of the records, so the merge refuses.
  {
    const { coven, cave } = await home("board-duplicate-id");
    await mkdir(cave, { recursive: true });
    await writeFile(path.join(coven, "cave-board.json"), JSON.stringify({ version: 1, cards: [
      { id: "duplicate", title: "first", updatedAt: "2026-01-01T00:00:00Z" },
      { id: "duplicate", title: "second", updatedAt: "2026-02-01T00:00:00Z" },
    ] }));
    await writeFile(path.join(cave, "board.json"), JSON.stringify({ version: 1, cards: [] }));
    const result = await migrateCaveHome({ legacy: "cave-board.json", action: "merge", createSymlink: denySymlink });
    assert.ok(result.skipped.includes("cave-board.json"));
    assert.match(
      (await migrationDetail("cave-board.json")).summary,
      /duplicate card ID/,
    );
  }

  console.log("cave-home-migration-json-merge.test.ts: ok");
} finally {
  for (const root of roots) await rm(root, { recursive: true, force: true });
}
