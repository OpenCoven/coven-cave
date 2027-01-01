import assert from "node:assert/strict";
import { readChatSseEvents as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import http from "node:http";
import path from "node:path";
import { mkdir, rm } from "node:fs/promises";
import type { CaveTravelQueueItem } from "../../../../lib/cave-config.ts";

const previousEnv = {
  COVEN_HOME: process.env.COVEN_HOME,
  COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME,
  COVEN_SOCKET: process.env.COVEN_SOCKET,
  CAVE_PROJECTS_PATH_OVERRIDE: process.env.CAVE_PROJECTS_PATH_OVERRIDE,
};

const scratchRoot = path.join(process.cwd(), `.offline-queue-replay-${process.pid}`);
const covenHome = path.join(scratchRoot, "coven-home");
const caveHome = path.join(covenHome, "cave");
const projectRoot = path.join(scratchRoot, "project");

process.env.COVEN_HOME = covenHome;
process.env.COVEN_CAVE_HOME = caveHome;
delete process.env.COVEN_SOCKET;
delete process.env.CAVE_PROJECTS_PATH_OVERRIDE;

const sessionRequests: Array<Record<string, unknown>> = [];
let nextSession = 1;
let server: http.Server | null = null;

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) as Record<string, unknown> : {};
}

async function listenHub(port = 0): Promise<number> {
  server = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/api/v1/sessions") {
      sessionRequests.push(await readJson(req));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `hub-session-${nextSession++}`, status: "running" }));
      return;
    }
    if (req.method === "GET" && req.url === "/api/v1/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ apiVersion: "coven.daemon.v1", covenVersion: "test", daemon: { status: "ok" } }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
  });
  await new Promise<void>((resolve) => server!.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object" && typeof address.port === "number");
  return address.port;
}

async function closeHub(): Promise<void> {
  const closing = server;
  server = null;
  if (!closing?.listening) return;
  await new Promise<void>((resolve, reject) => closing.close((error) => (error ? reject(error) : resolve())));
}

/** What a queued chat saved to replay later; the app types it as unknown. */
function payloadOf(item: CaveTravelQueueItem): Record<string, unknown> {
  assert.ok(item.payload && typeof item.payload === "object", "a queued chat carries its payload");
  return { ...item.payload };
}

try {
  await rm(scratchRoot, { recursive: true, force: true });
  await mkdir(projectRoot, { recursive: true });

  const port = await listenHub();
  const hubUrl = `http://127.0.0.1:${port}`;

  const { POST } = await import("./route.ts");
  const config = await import("@/lib/cave-config");
  const conversations = await import("@/lib/cave-conversations");
  const replay = await import("@/lib/travel-offline-replay.ts");
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar, revokeProjectFromFamiliar } = await import("@/lib/project-permissions");
  const {
    applyChatAttentionProjections,
    chatAttentionProjectionScopeKey,
    createChatAttentionProjectionState,
    recordChatAttentionClear,
    settleChatAttentionClear,
  } = await import("@/lib/chat-attention-projection.ts");
  const { mergeSessionRows } = await import("@/lib/session-list-merge.ts");
  const { caveState } = await import("../../../../../tests/fixtures/cave-state.ts");

  await config.saveConfig({
    defaults: { harness: "codex", model: "openai/gpt-5.6-sol" },
    familiars: { sage: { harness: "codex" } },
    multiHost: { mode: "hub", hubUrl, executorUrls: [] },
  });

  const project = await createProject({ name: "Offline replay fixture", root: projectRoot });
  await grantProjectToFamiliar({ familiarId: "sage", projectId: project.id, source: "human", access: "write" });
  await config.recordTravelHubReachability(false, new Date("2026-06-30T12:00:00.000Z"));

  const response = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      familiarId: "sage",
      prompt: "queued during travel mode",
      projectRoot,
      sessionId: "offline-chat-1",
      runId: " run-offline-1 ",
      parentTurnId: null,
      attachments: [{
        name: "queue-context.txt",
        type: "text/plain",
        size: 11,
        text: "queue proof",
      }],
    }),
  }));
  const queuedEvents = await readSse(response);
  assert.equal(queuedEvents.find((event) => event.kind === "session")?.sessionId, "offline-chat-1");
  assert.equal(queuedEvents.findLast((event) => event.kind === "done")?.isError, false);

  const queuedState = await config.loadState();
  const queuedItem = queuedState.travel.offlineQueue[0];
  assert.ok(queuedItem, "offline chat send should queue one travel item");
  const queuedPayload = payloadOf(queuedItem);
  assert.equal(queuedPayload.sessionId, "offline-chat-1");
  assert.equal(queuedPayload.runId, "run-offline-1");
  assert.equal(typeof queuedPayload.userTurnId, "string");
  assert.equal(queuedPayload.parentTurnId, null);
  assert.deepEqual(queuedPayload.attachments, [{
    name: "queue-context.txt",
    type: "text/plain",
    size: 11,
    text: "queue proof",
  }]);
  assert.equal("replaySessionId" in queuedPayload, false);
  assert.equal("daemonSessionId" in queuedPayload, false);
  assert.equal("conversationId" in queuedPayload, false);

  const queuedConversation = await conversations.loadConversation("offline-chat-1");
  assert.equal(queuedConversation?.turns.length, 1, "queue acceptance should persist the original user turn");
  assert.equal(queuedConversation?.turns[0]?.role, "user");
  assert.equal(queuedConversation?.turns[0]?.id, queuedPayload.userTurnId);
  assert.equal(queuedConversation?.turns[0]?.parentId, null);
  assert.deepEqual(queuedConversation?.turns[0]?.attachments, [{
    name: "queue-context.txt",
    type: "text/plain",
    size: 11,
    text: "queue proof",
  }]);
  assert.equal(queuedConversation?.turns[0]?.attentionClearOperationId, "run-offline-1");
  assert.equal(
    queuedConversation?.pendingUserTurnId,
    undefined,
    "queued offline chats are accepted, not left as pending first-turn stubs",
  );

  const queuedSummary = (await conversations.listConversations()).find((conv) => conv.sessionId === "offline-chat-1");
  assert.deepEqual(queuedSummary?.attentionEvidence, {
    latestCompletedTurn: { role: "user", at: queuedItem.createdAt },
    latestUserTurnAt: queuedItem.createdAt,
    attentionAfterOperationId: "run-offline-1",
    attentionOperationLineage: ["run-offline-1"],
    request: null,
  });

  await config.recordTravelHubReachability(true, new Date("2026-06-30T12:02:00.000Z"));
  const replayResult = await replay.syncOfflineTravelQueue(await config.loadConfig(), { maxItems: 1 });
  assert.deepEqual(replayResult, { attempted: 1, synced: 1, failed: 0, errors: [] });
  assert.equal(sessionRequests.length, 1, "the first replay should spawn exactly one daemon session");
  assert.match(String(sessionRequests[0]?.prompt), /queued during travel mode/);
  assert.match(String(sessionRequests[0]?.prompt), /queue-context\.txt/);
  assert.equal(sessionRequests[0]?.harness, "codex");
  assert.equal("conversation" in (sessionRequests[0] ?? {}), false);
  assert.equal("conversationId" in (sessionRequests[0] ?? {}), false);

  const syncedState = await config.loadState();
  const syncedItem = syncedState.travel.offlineQueue[0];
  assert.equal(syncedItem?.status, "synced");
  assert.equal(
    payloadOf(syncedItem).harnessSessionId,
    "hub-session-1",
    "successful replay should durably record the daemon session id for retries",
  );

  const replayedConversation = await conversations.loadConversation("offline-chat-1");
  assert.equal(replayedConversation?.harnessSessionId, "hub-session-1");
  assert.equal(
    replayedConversation?.turns.length,
    1,
    "successful replay should not duplicate the already persisted offline user turn",
  );
  assert.equal(replayedConversation?.turns[0]?.id, queuedPayload.userTurnId);
  assert.equal(replayedConversation?.turns[0]?.attentionClearOperationId, "run-offline-1");

  const merged = mergeSessionRows({
    daemonSessions: [
      {
        id: "hub-session-1",
        project_root: projectRoot,
        harness: "codex",
        title: "daemon replay row",
        status: "completed",
        exit_code: 0,
        archived_at: null,
        created_at: queuedItem.createdAt,
        updated_at: "2026-06-30T12:02:05.000Z",
      },
    ],
    localConversations: await conversations.listConversations(),
    state: caveState(),
    includeArchived: false,
  });
  assert.equal(merged[0]?.id, "offline-chat-1");
  assert.equal(merged[0]?.attentionAfterOperationId, "run-offline-1");
  assert.equal(merged[0]?.status, "completed");

  const projection = createChatAttentionProjectionState();
  const scopeKey = chatAttentionProjectionScopeKey(null);
  const baselineAttention = {
    state: "awaiting-human" as const,
    since: "2026-06-30T11:59:00.000Z",
    reason: "approval" as const,
  };
  assert.equal(
    recordChatAttentionClear(projection, "offline-chat-1", "run-offline-1", scopeKey, baselineAttention).recorded,
    true,
  );
  settleChatAttentionClear(projection, "offline-chat-1", "run-offline-1", "persisted", 1);
  const projectedRows = applyChatAttentionProjections(projection, merged, 1, scopeKey);
  assert.equal(projectedRows[0]?.attentionAfterOperationId, "run-offline-1");
  assert.equal(
    projection.has("offline-chat-1"),
    false,
    "once the flushed row carries the original operation id, the optimistic projection retires",
  );

  await config.failOfflineTravelItem(queuedItem.id, "force retry");
  const retryResult = await replay.syncOfflineTravelQueue(await config.loadConfig(), { maxItems: 1 });
  assert.deepEqual(retryResult, { attempted: 1, synced: 1, failed: 0, errors: [] });
  assert.equal(
    sessionRequests.length,
    1,
    "retrying a replay after the daemon session id was recorded must not spawn a second daemon session",
  );
  assert.equal((await conversations.loadConversation("offline-chat-1"))?.turns.length, 1);

  const discussionId = "offline-flow-discussion";
  const seededAt = new Date().toISOString();
  await conversations.saveConversation({
    sessionId: discussionId, familiarId: "sage", harness: "codex", origin: "chat",
    flowDiscussion: { sessionId: "source-execution", flowId: "flow", runId: "source-run" },
    createdAt: seededAt, updatedAt: seededAt,
    turns: [{ id: "seed", role: "assistant", text: "Source evidence: teal comet", createdAt: seededAt }],
    activeLeafId: "seed",
  });
  await config.recordTravelHubReachability(false, new Date("2026-06-30T12:03:00.000Z"));
  for (const prompt of ["First queued discussion question", "Second queued discussion question"]) {
    await readSse(await POST(new Request("http://localhost/api/chat/send", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId: "sage", sessionId: discussionId, projectRoot, prompt }),
    })));
  }
  assert.equal((await conversations.loadConversation(discussionId))?.turns.length, 3);
  await config.recordTravelHubReachability(true);
  await revokeProjectFromFamiliar({ familiarId: "sage", projectId: project.id });
  const deniedReplay = await replay.syncOfflineTravelQueue(await config.loadConfig(), { maxItems: 1 });
  assert.equal(deniedReplay.failed, 1, "a discussion replay must recheck grants at launch time");
  assert.equal(sessionRequests.length, 1, "source provenance cannot authorize a revoked project");
  await grantProjectToFamiliar({ familiarId: "sage", projectId: project.id, source: "human", access: "write" });
  assert.equal((await replay.syncOfflineTravelQueue(await config.loadConfig(), { maxItems: 1 })).synced, 1);
  const firstDiscussionPrompt = String(sessionRequests[1]?.prompt);
  assert.match(firstDiscussionPrompt, /Source evidence: teal comet/);
  assert.equal(firstDiscussionPrompt.split("First queued discussion question").length - 1, 1);
  assert.doesNotMatch(firstDiscussionPrompt, /Second queued discussion question/);
  assert.equal(sessionRequests[1]?.projectRoot, projectRoot, "replay uses ordinary authorized project selection");
  assert.equal((await conversations.loadConversation(discussionId))?.harnessSessionId, "hub-session-2");
  assert.equal((await replay.syncOfflineTravelQueue(await config.loadConfig(), { maxItems: 1 })).synced, 1);
  const secondDiscussionPrompt = String(sessionRequests[2]?.prompt);
  assert.match(secondDiscussionPrompt, /Source evidence: teal comet/);
  assert.equal(secondDiscussionPrompt.split("First queued discussion question").length - 1, 1);
  assert.equal(secondDiscussionPrompt.split("Second queued discussion question").length - 1, 1);
  const discussion = await conversations.loadConversation(discussionId);
  assert.equal(discussion?.turns.length, 3, "replay does not append queued user turns a second time");
  assert.equal(discussion?.harnessSessionId, "hub-session-3");
  assert.equal(discussion?.flowDiscussion?.sessionId, "source-execution");
  assert.equal(discussion?.origin, "chat");

  await config.recordTravelHubReachability(false, new Date("2026-06-30T12:03:00.000Z"));
  const archive = Buffer.from("PK durable source bundle");
  const archiveResponse = await POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      familiarId: "sage",
      prompt: "inspect the queued source bundle",
      projectRoot,
      sessionId: "offline-chat-attachment",
      attachments: [{
        name: "design-handoff.zip",
        type: "application/zip",
        mimeType: "application/zip",
        size: archive.byteLength,
        dataUrl: `data:application/zip;base64,${archive.toString("base64")}`,
      }],
    }),
  }));
  const archiveEvents = await readSse(archiveResponse);
  assert.equal(archiveEvents.findLast((event) => event.kind === "done")?.isError, false);
  const archiveItem = (await config.loadState()).travel.offlineQueue.find(
    (item) => payloadOf(item).sessionId === "offline-chat-attachment",
  );
  assert.ok(archiveItem, "the attachment-bearing chat should remain durably queued");
  const { attachments: archiveAttachments } = payloadOf(archiveItem);
  const queuedArchive = Array.isArray(archiveAttachments) ? archiveAttachments[0] : null;
  assert.equal(typeof queuedArchive?.storedId, "string");
  assert.equal("dataUrl" in (queuedArchive ?? {}), false);

  await config.recordTravelHubReachability(true, new Date("2026-06-30T12:04:00.000Z"));
  const archiveReplay = await replay.syncOfflineTravelQueue(await config.loadConfig(), { maxItems: 1 });
  assert.equal(archiveReplay.attempted, 1);
  assert.equal(archiveReplay.synced, 0);
  assert.equal(archiveReplay.failed, 1);
  assert.match(
    archiveReplay.errors[0]?.error ?? "",
    /queued file attachments cannot be replayed through the current hub session contract/,
  );
  assert.equal(
    sessionRequests.length,
    3,
    "an attachment-bearing replay must fail before spawning a lossy hub session",
  );
  assert.equal(
    (await config.loadState()).travel.offlineQueue.find((item) => item.id === archiveItem.id)?.status,
    "failed",
  );

  console.log("offline-queue-replay.integration.test.ts: ok");
} finally {
  await closeHub();
  await rm(scratchRoot, { recursive: true, force: true });
  if (previousEnv.COVEN_HOME === undefined) delete process.env.COVEN_HOME;
  else process.env.COVEN_HOME = previousEnv.COVEN_HOME;
  if (previousEnv.COVEN_CAVE_HOME === undefined) delete process.env.COVEN_CAVE_HOME;
  else process.env.COVEN_CAVE_HOME = previousEnv.COVEN_CAVE_HOME;
  if (previousEnv.COVEN_SOCKET === undefined) delete process.env.COVEN_SOCKET;
  else process.env.COVEN_SOCKET = previousEnv.COVEN_SOCKET;
  if (previousEnv.CAVE_PROJECTS_PATH_OVERRIDE === undefined) delete process.env.CAVE_PROJECTS_PATH_OVERRIDE;
  else process.env.CAVE_PROJECTS_PATH_OVERRIDE = previousEnv.CAVE_PROJECTS_PATH_OVERRIDE;
}
