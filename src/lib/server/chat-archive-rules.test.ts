/**
 * Every auto-archive rule, end to end (#7104 part 3): what files a chat away,
 * and what must hold it back. Runs the real sweeps, routes and state writes
 * against a scratch home and a stand-in daemon, because each rule was correct
 * on its own while the callers around it dropped a hold.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { ReflectionTrigger } from "../chat-auto-archive.ts";
import type { MergedAutoArchiveRow } from "../merged-chat-auto-archive.ts";
import type { SessionOrigin, SessionRow } from "../types.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "car-")));
const covenHome = path.join(root, "h");
process.env.COVEN_HOME = covenHome;
delete process.env.COVEN_CAVE_HOME;
delete process.env.COVEN_SOCKET;
process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(root, "projects.json");
process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE = path.join(root, "permissions.json");
await mkdir(path.join(covenHome, "cave"), { recursive: true });
await writeFile(process.env.CAVE_PROJECTS_PATH_OVERRIDE, JSON.stringify({ version: 1, projects: [] }));

const daemonRows: Omit<SessionRow, "attention">[] = [];
const daemon = createServer((req, res) => {
  const list = req.url === "/api/v1/sessions";
  res.writeHead(list ? 200 : 404, { "content-type": "application/json" });
  res.end(JSON.stringify(list ? daemonRows : { ok: false }));
});
await new Promise<void>((resolve) => daemon.listen(0, "127.0.0.1", resolve));
const address = daemon.address();
assert.ok(address && typeof address === "object");

const POLICY = {
  enabled: true,
  archiveOnTaskCompletion: true,
  archiveOnReflection: true,
  archiveOnPrMerge: true,
  externalAfterDays: 7,
  idleAfterDays: 30,
};
await writeFile(
  path.join(covenHome, "cave", "config.json"),
  JSON.stringify({
    version: 1,
    defaults: { harness: "codex", model: "openai/gpt-5.6-sol" },
    familiars: {},
    roles: [],
    multiHost: { mode: "hub", hubUrl: `http://127.0.0.1:${address.port}`, executorUrls: [] },
    remoteHosts: [],
    chatAutoArchive: POLICY,
  }),
);

// The review a familiar writes when a person presses Enhance on the board.
const reviewer = path.join(root, "coven-stand-in");
await writeFile(reviewer, `#!/bin/sh\necho '{"status":"done","lifecycle":"completed","lifecycleReason":"The work landed"}'\n`, { mode: 0o755 });
process.env.COVEN_BIN = reviewer;

const config = await import("../cave-config.ts");
const conversations = await import("../cave-conversations.ts");
const board = await import("../cave-board.ts");
const { loadInbox } = await import("../cave-inbox.ts");
const { computeSessionsList } = await import("./sessions-list.ts");
const { sweepMergedPrAutoArchive, sweepAutoArchive } = await import("../chat-auto-archive-sweep.ts");
const { registerChatRun, unregisterChatRun } = await import("./chat-stop-registry.ts");
const boardRoute = await import("../../app/api/board/[id]/route.ts");
const lifecycleRoute = await import("../../app/api/board/[id]/lifecycle/route.ts");
const enhanceRoute = await import("../../app/api/board/enrich-steps/route.ts");
const sessionRoute = await import("../../app/api/sessions/[id]/route.ts");

after(async () => {
  await conversations.flushConversationSummaryIndex();
  await new Promise((resolve) => daemon.close(resolve));
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

async function chat(sessionId: string, { days = 60, waiting = false, origin }: { days?: number; waiting?: boolean; origin?: SessionOrigin } = {}) {
  const at = daysAgo(days);
  await conversations.saveConversation({
    sessionId,
    familiarId: "nova",
    harness: "claude",
    title: sessionId,
    ...(origin ? { origin } : {}),
    createdAt: at,
    updatedAt: at,
    turns: [
      { id: `${sessionId}-u`, role: "user", text: "Tidy the parser", createdAt: at, parentId: null },
      {
        id: `${sessionId}-a`,
        role: "assistant",
        text: waiting ? "Which of the two should I keep?" : "Done.",
        createdAt: at,
        parentId: `${sessionId}-u`,
        ...(waiting ? {
          responseMetadata: {
            familiarId: "nova", harness: "claude", model: "anthropic/claude-opus-4-6", runtime: "local",
            attentionRequest: { sessionId, turnId: `${sessionId}-a`, reason: "decision", requestedAt: at },
          },
        } : {}),
      },
    ],
    activeLeafId: `${sessionId}-a`,
  });
  const file = path.join(covenHome, "cave", "conversations", `${sessionId}.json`);
  const saved = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...saved, createdAt: at, updatedAt: at }));
  conversations.clearConversationListMetadataCache();
  return sessionId;
}

const archived = async (id: string) => Boolean((await config.loadState()).sessionArchived[id]);
const poll = () => computeSessionsList(false, null, false, { enrichGit: false });
const listed = async (id: string) => (await poll()).payload.sessions.some((row) => row.id === id);
const nudged = async (id: string) => (await loadInbox()).items.some((item) =>
  item.status !== "done" && JSON.stringify(item).includes(id));
type PatchRoute = { PATCH(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> };
const patch = (route: PatchRoute, id: string, body: Record<string, unknown>) => route.PATCH(
  new Request("http://127.0.0.1/api", { method: "PATCH", headers: { "content-type": "application/json", host: "127.0.0.1" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id }) },
);
const complete = (id: string) => lifecycleRoute.POST(
  new Request("http://127.0.0.1/api", { method: "POST", body: JSON.stringify({ to: "completed" }) }),
  { params: Promise.resolve({ id }) },
);
async function task(sessionId: string) {
  const card = await board.createCard({ title: `Task for ${sessionId}`, status: "running", familiarId: "nova", sessionId });
  return card.id;
}

// --- Idle and outside chats -------------------------------------------------

test("an idle chat archives, a recent one does not", async () => {
  await chat("idle-old");
  await chat("idle-new", { days: 2 });
  await poll();
  assert.equal(await archived("idle-old"), true);
  assert.equal(await archived("idle-new"), false);
});

test("a chat opened outside Chat archives after its own shorter wait", async () => {
  await chat("outside-old", { days: 10, origin: "cron" });
  await poll();
  assert.equal(await archived("outside-old"), true);
});

for (const [hold, apply] of [
  ["kept", (id: string) => config.setSessionKeepLocal(id, true)],
  ["pinned", (id: string) => config.setSessionPinnedLocal(id, true)],
  ["given more time", (id: string) => config.extendSessionAutoArchiveLocal(id, new Date(Date.now() + DAY).toISOString())],
] as const) {
  test(`an idle chat that is ${hold} stays`, async () => {
    const id = `idle-${hold.split(" ")[0]}`;
    await chat(id);
    await apply(id);
    await poll();
    assert.equal(await archived(id), false);
  });

  test(`a chat ${hold} after the sweep read its state still stays`, async () => {
    const id = `race-${hold.split(" ")[0]}`;
    await chat(id);
    const before = await config.loadState();
    await apply(id);
    const row = { id, status: "completed", archived_at: null, updated_at: daysAgo(60) };
    assert.equal((await sweepAutoArchive([row], before)).size, 0, "idle sweep");
    const merged = { ...row, pullRequest: { repo: "o/r", number: 1, state: "merged" } };
    assert.equal((await sweepMergedPrAutoArchive([merged], before)).size, 0, "merged sweep");
    assert.equal(await archived(id), false);
    assert.equal((await config.loadState()).mergedPrAutoArchived[id], undefined, "the merge is not used up");
  });
}

test("a chat waiting on a person stays, however long ago it asked", async () => {
  await chat("idle-waiting", { waiting: true });
  const { payload } = await computeSessionsList(true, null, false, { sweepArchives: false, enrichGit: false });
  assert.equal(payload.sessions.find((row) => row.id === "idle-waiting")?.attention.state, "overdue-human", "the fixture really waits");
  await poll();
  assert.equal(await archived("idle-waiting"), false);
});

test("a chat that starts a reply after the sweep read its rows stays", async () => {
  await chat("race-running");
  const run = registerChatRun(["race-running"], () => {});
  try {
    const row = { id: "race-running", status: "completed", archived_at: null, updated_at: daysAgo(60) };
    assert.equal((await sweepAutoArchive([row], await config.loadState())).size, 0);
    await poll();
    assert.equal(await archived("race-running"), false);
  } finally {
    unregisterChatRun(run);
  }
});

// --- Merged pull requests ---------------------------------------------------

test("a merged pull request archives its chat once", async () => {
  await chat("pr-done", { days: 1 });
  const row = { id: "pr-done", status: "completed", archived_at: null, pullRequest: { repo: "o/r", number: 7, state: "merged" } };
  assert.equal((await sweepMergedPrAutoArchive([row], await config.loadState())).size, 1);
  await config.summonSessionLocal("pr-done");
  const later = new Date(Date.now() + 30 * DAY);
  assert.equal((await sweepMergedPrAutoArchive([row], await config.loadState(), later)).size, 0, "a restored chat stays");
});

for (const hold of ["pinned", "waiting"]) {
  test(`a merged pull request leaves a chat that is ${hold}`, async () => {
    const id = `pr-${hold}`;
    await chat(id, { days: 1 });
    if (hold === "pinned") await config.setSessionPinnedLocal(id, true);
    const row: MergedAutoArchiveRow = {
      id, status: "completed", archived_at: null,
      pullRequest: { repo: "o/r", number: 8, state: "merged" },
      attention: { state: hold === "waiting" ? "awaiting-human" : "none", since: null, reason: null },
    };
    assert.equal((await sweepMergedPrAutoArchive([row], await config.loadState())).size, 0);
    assert.equal(await archived(id), false);
  });
}

// --- Finished tasks ---------------------------------------------------------

test("a finished task archives its chat", async () => {
  await chat("task-done", { days: 0 });
  await complete(await task("task-done"));
  assert.equal(await archived("task-done"), true);
});

test("a task moved to Done on the board archives its chat too", async () => {
  await chat("task-board", { days: 0 });
  const response = await patch(boardRoute, await task("task-board"), { status: "done" });
  assert.equal(response.status, 200);
  assert.equal(await archived("task-board"), true);
});

test("a task that Enhance finds finished archives its chat too", async () => {
  await chat("task-enhance", { days: 0 });
  const id = await task("task-enhance");
  const response = await enhanceRoute.POST(new Request("http://127.0.0.1/api", {
    method: "POST",
    headers: { "content-type": "application/json", "x-coven-cave-intent": "board-enrich-steps" },
    body: JSON.stringify({ intent: "board-enrich-steps", familiarId: "nova", cardIds: [id] }),
  }));
  assert.match(await response.text(), /"kind":"done"/);
  assert.equal(await archived("task-enhance"), true);
});

test("editing a task that is already done does not archive a restored chat again", async () => {
  await chat("task-edit", { days: 0 });
  const id = await task("task-edit");
  await patch(boardRoute, id, { status: "done" });
  await config.summonSessionLocal("task-edit");
  await patch(boardRoute, id, { title: "New title" });
  assert.equal(await archived("task-edit"), false);
});

test("with the setting off, closing your own task archives nothing and adds nothing to the Inbox", async () => {
  await chat("task-off", { days: 0 });
  await config.saveConfig({ chatAutoArchive: { ...POLICY, archiveOnTaskCompletion: false } });
  try {
    await patch(boardRoute, await task("task-off"), { status: "done" });
    assert.equal(await archived("task-off"), false);
    assert.equal(await nudged("task-off"), false);
  } finally {
    await config.saveConfig({ chatAutoArchive: POLICY });
  }
});

for (const [hold, options, apply] of [
  ["kept", {}, (id: string) => config.setSessionKeepLocal(id, true)],
  ["pinned", {}, (id: string) => config.setSessionPinnedLocal(id, true)],
  ["waiting", { waiting: true }, async () => {}],
] as const) {
  test(`a finished task only offers to archive a chat that is ${hold}`, async () => {
    const id = `task-${hold}`;
    await chat(id, { days: 0, ...options });
    await apply(id);
    await complete(await task(id));
    assert.equal(await archived(id), false);
    assert.equal(await nudged(id), true, "the Inbox still offers it");
  });
}

test("a task finished mid-reply archives its chat when the reply ends", async () => {
  await chat("task-running", { days: 0 });
  const run = registerChatRun(["task-running"], () => {});
  await complete(await task("task-running"));
  assert.equal(await archived("task-running"), false, "not while it is replying");
  await poll();
  assert.equal(await archived("task-running"), false, "still not while it is replying");
  unregisterChatRun(run);
  await poll();
  assert.equal(await archived("task-running"), true);
  assert.equal(await nudged("task-running"), false, "nothing is left to answer in the Inbox");
});

test("a chat pinned before that reply ends stays", async () => {
  await chat("task-late-pin", { days: 0 });
  const run = registerChatRun(["task-late-pin"], () => {});
  await complete(await task("task-late-pin"));
  await config.setSessionPinnedLocal("task-late-pin", true);
  unregisterChatRun(run);
  await poll();
  assert.equal(await archived("task-late-pin"), false);
  assert.equal(await nudged("task-late-pin"), true);
});

// --- Reflections ------------------------------------------------------------

const reflect = (id: string, trigger: ReflectionTrigger = "manual", lastActivityAt = daysAgo(1)) =>
  config.autoArchiveReflectedSessionLocal(id, { trigger, policy: POLICY, lastActivityAt });

test("a reflection a person asks for archives the chat", async () => {
  await chat("reflect-done", { days: 1 });
  assert.ok(await reflect("reflect-done"));
});

for (const [hold, options, apply] of [
  ["pinned", {}, (id: string) => config.setSessionPinnedLocal(id, true)],
  ["waiting", { waiting: true }, async () => {}],
] as const) {
  test(`a reflection leaves a chat that is ${hold}`, async () => {
    const id = `reflect-${hold}`;
    await chat(id, { days: 1, ...options });
    await apply(id);
    assert.equal(await reflect(id), null);
  });
}

test("a reflection leaves a chat that is replying", async () => {
  await chat("reflect-running", { days: 1 });
  const run = registerChatRun(["reflect-running"], () => {});
  try {
    assert.equal(await reflect("reflect-running"), null);
  } finally {
    unregisterChatRun(run);
  }
});

test("an automatic reflection respects more time, a requested one does not need to", async () => {
  await chat("reflect-extended", { days: 1 });
  await config.extendSessionAutoArchiveLocal("reflect-extended", new Date(Date.now() + DAY).toISOString());
  assert.equal(await reflect("reflect-extended", "auto"), null);
  assert.ok(await reflect("reflect-extended", "manual"));
});

// An automatic reflection lands seconds after a reply, long before the chat is
// idle, so it is remembered and the list read files the chat once it is.
const MINUTE = 60_000;
const minutes = (count: number) => count / 1440;

async function reflectedChat(id: string, options = {}) {
  await chat(id, { days: minutes(1), ...options });
  assert.equal(await reflect(id, "auto", daysAgo(minutes(1))), null, "not idle yet");
}
const later = async (id: string, count: number) => {
  const row = (await poll()).payload.sessions.find((session) => session.id === id);
  assert.ok(row, `${id} is listed for the sweep`);
  await sweepAutoArchive([row], await config.loadState(), new Date(Date.now() + count * MINUTE));
};

test("an automatic reflection archives its chat once it has been idle for 30 minutes", async () => {
  await reflectedChat("auto-idle");
  await later("auto-idle", 20);
  assert.equal(await archived("auto-idle"), false, "still inside the wait");
  await later("auto-idle", 31);
  assert.equal(await archived("auto-idle"), true);
});

test("a chat with no reflection does not archive after 30 minutes", async () => {
  await chat("auto-none", { days: minutes(1) });
  await later("auto-none", 60);
  assert.equal(await archived("auto-none"), false);
});

for (const [change, apply] of [
  ["a new message", (id: string) => config.recordChatSendLocal(id)],
  ["a pin, even one taken off again", async (id: string) => {
    await config.setSessionPinnedLocal(id, true);
    await config.setSessionPinnedLocal(id, false);
  }],
  ["a keep, even one taken off again", async (id: string) => {
    await config.setSessionKeepLocal(id, true);
    await config.setSessionKeepLocal(id, false);
  }],
  ["more time, even once it has run out", (id: string) => config.extendSessionAutoArchiveLocal(id, new Date(Date.now() + MINUTE).toISOString())],
  ["a restore, even after its week of grace", (id: string) => config.summonSessionLocal(id)],
] as const) {
  test(`${change} cancels an automatic reflection's wait`, async () => {
    const id = `auto-cancel-${change.split(" ")[1]}`;
    await reflectedChat(id);
    await apply(id);
    await later(id, 8 * 24 * 60);
    assert.equal(await archived(id), false);
  });
}

for (const [reason, request, options] of [
  ["asks a person for something", { requiresHumanAction: true }, {}],
  ["is only a check part-way through", { trigger: "periodic" }, {}],
  ["landed with the setting off", { policy: { ...POLICY, archiveOnReflection: false } }, {}],
  ["landed on a chat that is waiting on a person", {}, { waiting: true }],
] as const) {
  test(`a reflection that ${reason} never archives later`, async () => {
    const id = `auto-never-${reason.split(" ").at(-1)}-${reason.length}`;
    await chat(id, { days: minutes(1), ...options });
    await config.autoArchiveReflectedSessionLocal(id, {
      trigger: "auto", policy: POLICY, lastActivityAt: daysAgo(minutes(1)), ...request,
    });
    await later(id, 60);
    assert.equal(await archived(id), false);
  });
}

test("a reflection that lands while a new reply is being written does not count", async () => {
  await chat("auto-replying", { days: minutes(1) });
  const run = registerChatRun(["auto-replying"], () => {});
  assert.equal(await reflect("auto-replying", "auto", daysAgo(minutes(1))), null);
  unregisterChatRun(run);
  await later("auto-replying", 60);
  assert.equal(await archived("auto-replying"), false);
});

test("turning the setting off stops a reflected chat from archiving", async () => {
  await reflectedChat("auto-off");
  const saved = await config.loadConfig();
  await config.saveConfig({ ...saved, chatAutoArchive: { ...POLICY, archiveOnReflection: false } });
  await later("auto-off", 60);
  assert.equal(await archived("auto-off"), false);
  await config.saveConfig({ ...saved, chatAutoArchive: POLICY });
});

// --- Restore ----------------------------------------------------------------

test("a restored chat is listed again and is not swept straight back", async () => {
  await chat("restore-local");
  await poll();
  assert.equal(await listed("restore-local"), false);
  assert.equal((await patch(sessionRoute, "restore-local", { archived: false })).status, 200);
  assert.equal(await listed("restore-local"), true);
});

test("a chat Coven archived can be restored, and archived again", async () => {
  await chat("restore-daemon", { days: 1 });
  daemonRows.push({
    id: "restore-daemon", project_root: root, harness: "claude", title: "Restore me", status: "completed",
    exit_code: 0, archived_at: daysAgo(1), created_at: daysAgo(2), updated_at: daysAgo(1),
  });
  assert.equal(await listed("restore-daemon"), false);
  await patch(sessionRoute, "restore-daemon", { archived: false });
  assert.equal(await listed("restore-daemon"), true, "restored");
  await patch(sessionRoute, "restore-daemon", { archived: true });
  assert.equal(await listed("restore-daemon"), false, "archived again");
});

test("a message sent to an archived chat brings it back, whoever archived it", async () => {
  await chat("send-local", { days: 1 });
  await patch(sessionRoute, "send-local", { archived: true });
  assert.equal(await listed("send-local"), false);
  await config.recordChatSendLocal("send-local");
  assert.equal(await listed("send-local"), true);

  await chat("send-daemon", { days: 1 });
  daemonRows.push({
    id: "send-daemon", project_root: root, harness: "claude", title: "Write to me", status: "completed",
    exit_code: 0, archived_at: daysAgo(1), created_at: daysAgo(2), updated_at: daysAgo(1),
  });
  assert.equal(await listed("send-daemon"), false);
  await config.recordChatSendLocal("send-daemon");
  assert.equal(await listed("send-daemon"), true);
});

test("a message sent to an ordinary chat gives it no extra time", async () => {
  await chat("send-ordinary", { days: 1 });
  await config.recordChatSendLocal("send-ordinary");
  assert.equal((await config.loadState()).sessionArchiveExtendedUntil["send-ordinary"], undefined);
});
