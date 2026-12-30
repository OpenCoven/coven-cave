import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("shared Group Chat persists and fences recovery by the original project grants", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-group-access-test-"));
  const previous = { ...process.env };
  process.env.COVEN_HOME = root;
  process.env.COVEN_CAVE_HOME = path.join(root, "cave");
  process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(root, "projects.json");
  process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE = path.join(root, "permissions.json");
  delete process.env.COVEN_CAVE_AUTH_TOKEN;

  const makeRequest = (options: { id?: string; body?: object; host?: string } = {}) =>
    new Request(`http://127.0.0.1/api/chat/groups${options.id ? "?id=" + options.id : ""}`, {
      method: options.body ? "POST" : "GET",
      body: options.body ? JSON.stringify(options.body) : undefined,
      headers: { host: options.host ?? "127.0.0.1", "content-type": "application/json" },
    });

  try {
    const { GET, POST } = await import("./route.ts");
    const { createProject } = await import("../../../../lib/cave-projects.ts");
    const { saveConversation } = await import("../../../../lib/cave-conversations.ts");
    const { claimGroupReply, GroupChatStoreError, recordGroupReplyRejection } = await import("../../../../lib/server/group-chat-store.ts");
    const { grantProjectToFamiliar, revokeProjectFromFamiliar } = await import("../../../../lib/project-permissions.ts");
    const projectRoot = path.join(root, "project");
    await mkdir(projectRoot);
    const project = await createProject({ name: "Group fixture", root: projectRoot });
    const now = new Date().toISOString();
    const group = {
      id: "group-one", name: "Amber and Birch", projectId: project.id, familiarIds: ["amber", "birch"],
      responseMode: "broadcast", createdAt: now, updatedAt: now,
    };
    const save = () => POST(makeRequest({ body: { action: "save-room", group, revision: null } }));
    await grantProjectToFamiliar({ familiarId: "amber", projectId: project.id, source: "human", access: "write" });
    assert.equal((await save()).status, 404);
    await grantProjectToFamiliar({ familiarId: "birch", projectId: project.id, source: "human", access: "read" });
    const saved = await save();
    assert.equal(saved.status, 200);
    const { revision } = await saved.json();
    const newTurn = {
      action: "reserve-turn", id: group.id, revision,
      user: { id: "turn-one", role: "user", text: "Shared fixture prompt", createdAt: now },
      recipients: [{ familiarId: "amber", replyId: "reply-a" }, { familiarId: "birch", replyId: "reply-b" }],
    };
    const reserved = await POST(makeRequest({ body: newTurn }));
    assert.equal(reserved.status, 200);
    const { replies } = await reserved.json();
    assert.equal((await POST(makeRequest({ body: newTurn }))).status, 409);
    const [amber, birch] = replies;
    const request = (familiar: string) => ({ prompt: `<roster for ${familiar}>\n\nShared fixture prompt`, attachmentCount: 0 });
    const claims = await Promise.allSettled([
      claimGroupReply(group.id, amber.runId, "amber", request("amber")),
      claimGroupReply(group.id, amber.runId, "amber", request("amber")),
    ]);
    assert.equal(claims.filter(item => item.status === "fulfilled").length, 1);
    const duplicate = claims.find(item => item.status === "rejected");
    assert.ok(duplicate?.reason instanceof GroupChatStoreError);
    assert.equal(duplicate.reason.status, 409);
    const claimed = claims.find(item => item.status === "fulfilled");
    assert.equal(claimed?.value.permissionMode, "read");
    await claimGroupReply(group.id, birch.runId, "birch", request("birch"));
    await saveConversation({
      sessionId: amber.sessionId, familiarId: "amber", title: "Fixture", harness: "codex",
      createdAt: now, updatedAt: now,
      turns: [
        { role: "user", id: "user", text: "wrapped", createdAt: now, attentionClearOperationId: amber.runId },
        { role: "assistant", id: "saved", parentId: "user", text: "Amber finished", createdAt: now },
      ],
    });
    const read = () => GET(makeRequest({ id: group.id }));
    const first = await (await read()).json();
    const second = await (await read()).json();
    assert.deepEqual(first, second);
    assert.deepEqual(first.transcript.map((turn: { status?: string }) => turn.status ?? "user"), ["user", "done", "streaming"]);
    assert.equal(first.transcript[1].text, "Amber finished");
    await recordGroupReplyRejection(group.id, birch.runId, "The runtime could not start this reply.");
    const refusal = await (await read()).json();
    assert.equal(refusal.transcript[2].status, "error");
    assert.equal(refusal.transcript[2].error, "The runtime could not start this reply.");
    assert.equal((await GET(makeRequest({ host: "elsewhere.invalid", id: group.id }))).status, 403);
    await revokeProjectFromFamiliar({ familiarId: "birch", projectId: project.id });
    const denied = await read();
    assert.equal(denied.status, 404);
    assert.doesNotMatch(await denied.text(), /Amber finished|Shared fixture prompt/);
    const listed = await (await GET(makeRequest())).json();
    assert.deepEqual(listed.rooms, []);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await rm(root, { recursive: true, force: true });
  }
});

// #6700: every case below counts provider starts on its own, as successful
// claims, rather than trusting the store's view of what started.
type Fixture = {
  root: string;
  projectId: string;
  POST: (request: Request) => Promise<Response>;
  GET: (request: Request) => Promise<Response>;
  store: typeof import("../../../../lib/server/group-chat-store.ts");
  permissions: typeof import("../../../../lib/project-permissions.ts");
  saveConversation: typeof import("../../../../lib/cave-conversations.ts")["saveConversation"];
  makeRequest: (options?: { id?: string; body?: object }) => Request;
  saveRoom: (id: string, familiarIds: string[], revision: number | null) => Promise<Response>;
  reserve: (id: string, revision: number, turnId: string, text: string, familiarIds: string[]) =>
    Promise<{ revision: number; replies: { replyId: string; familiarId: string; runId: string; sessionId: string }[] }>;
  starts: () => number;
  claim: (id: string, runId: string, familiarId: string, payload?: { prompt: string; attachmentCount: number }) => Promise<unknown>;
  backdate: (id: string) => Promise<void>;
};

async function withGroupFixture(run: (fixture: Fixture) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "cave-group-6700-"));
  const previous = { ...process.env };
  process.env.COVEN_HOME = path.join(root, "coven");
  process.env.COVEN_CAVE_HOME = path.join(root, "cave");
  process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(root, "projects.json");
  process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE = path.join(root, "permissions.json");
  delete process.env.COVEN_CAVE_AUTH_TOKEN;
  try {
    await mkdir(process.env.COVEN_HOME, { recursive: true });
    const { GET, POST } = await import("./route.ts");
    const { createProject } = await import("../../../../lib/cave-projects.ts");
    const { saveConversation } = await import("../../../../lib/cave-conversations.ts");
    const store = await import("../../../../lib/server/group-chat-store.ts");
    const permissions = await import("../../../../lib/project-permissions.ts");
    const projectRoot = path.join(root, "project");
    await mkdir(projectRoot);
    const project = await createProject({ name: "Admission fixture", root: projectRoot });
    const makeRequest = (options: { id?: string; body?: object } = {}) =>
      new Request(`http://127.0.0.1/api/chat/groups${options.id ? "?id=" + options.id : ""}`, {
        method: options.body ? "POST" : "GET",
        body: options.body ? JSON.stringify(options.body) : undefined,
        headers: { host: "127.0.0.1", "content-type": "application/json" },
      });
    const now = new Date().toISOString();
    let started = 0;
    const fixture: Fixture = {
      root, projectId: project.id, GET, POST, store, permissions, saveConversation, makeRequest,
      saveRoom: (id, familiarIds, revision) => POST(makeRequest({ body: {
        action: "save-room", revision,
        group: { id, name: "Room", projectId: project.id, familiarIds, responseMode: "broadcast", createdAt: now, updatedAt: now },
      } })),
      async reserve(id, revision, turnId, text, familiarIds) {
        const response = await POST(makeRequest({ body: {
          action: "reserve-turn", id, revision,
          user: { id: turnId, role: "user", text, createdAt: now },
          recipients: familiarIds.map(familiarId => ({ familiarId, replyId: `${turnId}-${familiarId}` })),
        } }));
        assert.equal(response.status, 200);
        return response.json();
      },
      starts: () => started,
      async claim(id, runId, familiarId, payload) {
        const result = await store.claimGroupReply(id, runId, familiarId, payload ?? { prompt: "<framing>\n\nFixture request", attachmentCount: 0 });
        started += 1;
        return result;
      },
      // Move every reservation and claim past the admission grace period, as
      // if this process had restarted long after the attempt.
      async backdate(id) {
        const file = path.join(process.env.COVEN_CAVE_HOME!, "group-chat-rooms.json");
        const data = JSON.parse(await readFile(file, "utf8"));
        const old = new Date(Date.now() - 60 * 60_000).toISOString();
        for (const room of data.rooms) {
          if (room.metadata.id !== id) continue;
          for (const exchange of room.exchanges) {
            for (const reply of exchange.replies) {
              reply.createdAt = old;
              if (reply.claimedAt) reply.claimedAt = old;
            }
          }
        }
        await writeFile(file, JSON.stringify(data));
      },
    };
    for (const familiarId of ["amber", "birch", "cedar"]) {
      await permissions.grantProjectToFamiliar({ familiarId, projectId: project.id, source: "human", access: "write" });
    }
    await run(fixture);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await rm(root, { recursive: true, force: true });
  }
}

async function rejectsWith(promise: Promise<unknown>, status: number) {
  const { GroupChatStoreError } = await import("../../../../lib/server/group-chat-store.ts");
  await assert.rejects(promise, (error: unknown) => error instanceof GroupChatStoreError && error.status === status);
}

test("a claim carries its reserved request, and a mismatch leaves the reservation usable (#6700)", async () => {
  await withGroupFixture(async ({ saveRoom, reserve, claim, starts }) => {
    const { revision } = await (await saveRoom("room-bind", ["amber"], null)).json();
    const { replies: [reply] } = await reserve("room-bind", revision, "turn-bind", "Fixture request", ["amber"]);
    await rejectsWith(claim("room-bind", reply.runId, "amber", { prompt: "<framing>\n\nSomething else entirely", attachmentCount: 0 }), 409);
    await rejectsWith(claim("room-bind", reply.runId, "amber", { prompt: "<framing>\n\nNot the Fixture request", attachmentCount: 0 }), 409);
    await rejectsWith(claim("room-bind", reply.runId, "amber", { prompt: "<framing>\n\nFixture request", attachmentCount: 1 }), 409);
    assert.equal(starts(), 0, "no mismatched payload starts a provider");
    await claim("room-bind", reply.runId, "amber");
    assert.equal(starts(), 1, "the legitimate request still claims after the refusals");
    await rejectsWith(claim("room-bind", reply.runId, "amber"), 409);
    assert.equal(starts(), 1);
  });
});

test("an ambiguous claimed attempt stays unresolved until durable terminal evidence (#6700)", async () => {
  await withGroupFixture(async ({ saveRoom, reserve, claim, starts, backdate, POST, GET, makeRequest, store, saveConversation }) => {
    let { revision } = await (await saveRoom("room-retry", ["amber", "birch"], null)).json();
    let reserved = await reserve("room-retry", revision, "turn-lost", "Fixture request", ["amber", "birch"]);
    revision = reserved.revision;
    const [amber, birch] = reserved.replies;
    await claim("room-retry", amber.runId, "amber");
    await claim("room-retry", birch.runId, "birch");
    // Process loss: no run buffer, and the grace period has long passed.
    await backdate("room-retry");
    const retry = (replyId: string, runId: string) =>
      POST(makeRequest({ body: { action: "reserve-retry", id: "room-retry", revision, replyId, runId } }));
    const unresolved = await retry(amber.replyId, amber.runId);
    assert.equal(unresolved.status, 409);
    assert.match((await unresolved.json()).error, /outcome isn't known yet/);
    const room = await (await GET(makeRequest({ id: "room-retry" }))).json();
    assert.equal(room.transcript[1].runId, amber.runId, "the original operation keeps its run id for a late reply");
    await rejectsWith(claim("room-retry", amber.runId, "amber"), 409);
    assert.equal(starts(), 2, "no additional start while the attempt is unresolved");

    // A saved terminal error for this exact run is durable evidence.
    const now = new Date().toISOString();
    await saveConversation({
      sessionId: amber.sessionId, familiarId: "amber", title: "Fixture", harness: "codex", createdAt: now, updatedAt: now,
      turns: [
        { role: "user", id: "u", text: "wrapped", createdAt: now, attentionClearOperationId: amber.runId },
        { role: "assistant", id: "a", parentId: "u", text: "", isError: true, createdAt: now },
      ],
    });
    const afterError = await retry(amber.replyId, amber.runId);
    assert.equal(afterError.status, 200);
    revision = (await afterError.json()).revision;

    // A definite refusal is the positive control for explicit retry.
    await store.recordGroupReplyRejection("room-retry", birch.runId, "The runtime could not start this reply.");
    const afterRefusal = await retry(birch.replyId, birch.runId);
    assert.equal(afterRefusal.status, 200);
    const retried = await afterRefusal.json();
    revision = retried.revision;
    await claim("room-retry", retried.reply.runId, "birch");
    assert.equal(starts(), 3);

    // Delayed admission: a reservation whose send never arrived can be retried,
    // and the late send for the old run id then starts nothing.
    reserved = await reserve("room-retry", revision, "turn-late", "Fixture request", ["amber"]);
    revision = reserved.revision;
    const [late] = reserved.replies;
    await backdate("room-retry");
    const lateRetry = await retry(late.replyId, late.runId);
    assert.equal(lateRetry.status, 200);
    await rejectsWith(claim("room-retry", late.runId, "amber"), 404);
    assert.equal(starts(), 3, "the delayed send for the replaced run id starts nothing");
  });
});

test("launch re-checks the room and the exchange's original grants (#6700)", async () => {
  await withGroupFixture(async ({ saveRoom, reserve, claim, store, permissions, projectId, root, GET, makeRequest }) => {
    let { revision } = await (await saveRoom("room-launch", ["amber", "birch"], null)).json();
    const reserved = await reserve("room-launch", revision, "turn-launch", "Fixture request", ["amber", "birch"]);
    revision = reserved.revision;
    const [amber, birch] = reserved.replies;
    const projectRoot = path.join(root, "project");
    const claimed = await claim("room-launch", amber.runId, "amber") as { permissionMode: string; project: { root: string } };
    assert.equal(claimed.permissionMode, "full");
    const launch = { projectRoot: claimed.project.root, permissionMode: "full" as const };
    assert.equal(await store.revalidateGroupReplyLaunch("room-launch", amber.runId, "amber", launch), null);

    // Read downgrade during admission: a write launch is refused and recorded.
    await permissions.grantProjectToFamiliar({ familiarId: "birch", projectId, source: "human", access: "read" });
    assert.match(await store.revalidateGroupReplyLaunch("room-launch", amber.runId, "amber", launch) ?? "", /changed to Read/);
    const shown = await (await GET(makeRequest({ id: "room-launch" }))).json();
    assert.equal(shown.transcript[1].status, "error", "the refusal is a definite outcome the room shows");

    // The read claim for Birch launches read-only; losing the grant refuses it.
    const birchClaim = await claim("room-launch", birch.runId, "birch") as { permissionMode: "read" | "full"; project: { root: string } };
    assert.equal(birchClaim.permissionMode, "read");
    const birchLaunch = { projectRoot: birchClaim.project.root, permissionMode: birchClaim.permissionMode };
    assert.equal(await store.revalidateGroupReplyLaunch("room-launch", birch.runId, "birch", birchLaunch), null);
    await permissions.revokeProjectFromFamiliar({ familiarId: "amber", projectId });
    assert.match(await store.revalidateGroupReplyLaunch("room-launch", birch.runId, "birch", birchLaunch) ?? "", /access changed/);
    assert.ok(projectRoot);
  });
});

test("the exchange's original roster still gates launch after a roster change (#6700)", async () => {
  await withGroupFixture(async ({ saveRoom, reserve, claim, store, permissions, projectId }) => {
    let { revision } = await (await saveRoom("room-roster", ["amber", "birch"], null)).json();
    const reserved = await reserve("room-roster", revision, "turn-roster", "Fixture request", ["amber"]);
    revision = reserved.revision;
    const [amber] = reserved.replies;
    const claimed = await claim("room-roster", amber.runId, "amber") as { project: { root: string } };
    const launch = { projectRoot: claimed.project.root, permissionMode: "full" as const };
    // Birch leaves the room, then loses the grant. The current roster is fine;
    // the exchange was authorised with Birch in it, so it no longer is.
    const saved = await saveRoom("room-roster", ["amber", "cedar"], revision);
    assert.equal(saved.status, 200);
    assert.equal(await store.revalidateGroupReplyLaunch("room-roster", amber.runId, "amber", launch), null);
    await permissions.revokeProjectFromFamiliar({ familiarId: "birch", projectId });
    assert.match(await store.revalidateGroupReplyLaunch("room-roster", amber.runId, "amber", launch) ?? "", /access changed/);
  });
});

test("a restore fences archived reservations and stale revisions (#6700)", async () => {
  await withGroupFixture(async ({ saveRoom, reserve, claim, starts, POST, GET, makeRequest }) => {
    const { buildBackupArchive, restoreBackupArchive } = await import("../../../../lib/server/backup-archive.ts");
    const passphrase = "correct horse battery staple fixture";
    let { revision } = await (await saveRoom("room-restore", ["amber", "birch"], null)).json();
    const reserved = await reserve("room-restore", revision, "turn-restore", "Fixture request", ["amber", "birch"]);
    revision = reserved.revision;
    const [amber, birch] = reserved.replies;
    const { archive } = await buildBackupArchive(passphrase);

    // After the backup: Amber starts live, and a second room appears.
    await claim("room-restore", amber.runId, "amber");
    const other = await (await saveRoom("room-after", ["amber"], null)).json();
    assert.equal(starts(), 1);

    // Birch's archived reservation races the restore.
    const [restoredResult, birchClaim] = await Promise.allSettled([
      restoreBackupArchive(archive, passphrase),
      claim("room-restore", birch.runId, "birch"),
    ]);
    assert.equal(restoredResult.status, "fulfilled");
    const birchStarted = birchClaim.status === "fulfilled";

    // A consumed reservation stays consumed; an unstarted one can't be claimed.
    await rejectsWith(claim("room-restore", amber.runId, "amber"), 409);
    await rejectsWith(claim("room-restore", birch.runId, "birch"), 409);
    assert.equal(starts(), birchStarted ? 2 : 1, "the restore revives no reservation");

    // Pre-restore revisions are stale; the room the archive lacks is gone.
    const stale = await saveRoom("room-restore", ["amber", "birch"], revision);
    assert.equal(stale.status, 409);
    assert.equal((await saveRoom("room-after", ["amber"], other.revision)).status, 404);
    assert.equal((await GET(makeRequest({ id: "room-after" }))).status, 404);

    // Restored history stays readable under current grants, and an unstarted
    // reply explains itself and can be retried.
    const room = await (await GET(makeRequest({ id: "room-restore" }))).json();
    assert.equal(room.transcript[0].text, "Fixture request");
    const birchReply = room.transcript.find((turn: { familiarId?: string }) => turn.familiarId === "birch");
    if (!birchStarted) {
      assert.equal(birchReply.status, "error");
      assert.match(birchReply.error, /hadn't started when the backup was made/);
      const retried = await POST(makeRequest({ body: {
        action: "reserve-retry", id: "room-restore", revision: room.revision, replyId: birch.replyId, runId: birch.runId,
      } }));
      assert.equal(retried.status, 200);
      const { reply } = await retried.json();
      await claim("room-restore", reply.runId, "birch");
      assert.equal(starts(), 2);
    }
  });
});

test("an archive from before shared rooms leaves the live room store alone (#6700)", async () => {
  await withGroupFixture(async ({ saveRoom, reserve, claim, starts }) => {
    const { buildBackupArchive, restoreBackupArchive } = await import("../../../../lib/server/backup-archive.ts");
    const passphrase = "correct horse battery staple fixture";
    const { archive, manifest } = await buildBackupArchive(passphrase);
    assert.ok(!manifest.entries.some((entry: { path: string }) => entry.path === "group-chat-rooms.json"));
    const { revision } = await (await saveRoom("room-live", ["amber"], null)).json();
    const { replies: [reply] } = await reserve("room-live", revision, "turn-live", "Fixture request", ["amber"]);
    await restoreBackupArchive(archive, passphrase);
    await claim("room-live", reply.runId, "amber");
    assert.equal(starts(), 1);
  });
});

test("the send route binds the payload and re-checks group authority at every spawn (#6700)", async () => {
  const route = [
    await readFile(new URL("../send/route.ts", import.meta.url), "utf8"),
    await readFile(new URL("../send/chat-send-attempt.ts", import.meta.url), "utf8"),
    await readFile(new URL("../send/openclaw-chat-response.ts", import.meta.url), "utf8"),
  ].join("\n");
  assert.match(route,
    /claimGroupReply\(body\.groupRoomId, body\.runId, body\.familiarId, \{\s*prompt: typeof body\.prompt === "string" \? body\.prompt : "",\s*attachmentCount: attachments\.length,\s*\}\)/,
    "the claim carries the exact prompt and attachment count");
  const check = route.match(/const assertLaunchFoldersUnchanged = async \(\) => \{[\s\S]*?if \(sshRuntime\) return;/)?.[0] ?? "";
  assert.match(check, /if \(groupLaunch\) \{[\s\S]*revalidateGroupReplyLaunch\(groupLaunch\.roomId, groupLaunch\.runId, body\.familiarId/,
    "the shared pre-spawn assertion re-checks the room before any harness starts, SSH included");
  assert.match(check, /throw new ChatProjectLaunchError\("project_access_denied", 403, refusal\)/,
    "a refusal stops the spawn through the existing launch-error paths");
  assert.ok((route.match(/await (?:args\.)?assertLaunchFoldersUnchanged\(\)/g) ?? []).length >= 5,
    "every spawn path still runs the shared assertion");
});
