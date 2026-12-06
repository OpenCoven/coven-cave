import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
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
    const claims = await Promise.allSettled([
      claimGroupReply(group.id, amber.runId, "amber"),
      claimGroupReply(group.id, amber.runId, "amber"),
    ]);
    assert.equal(claims.filter(item => item.status === "fulfilled").length, 1);
    const duplicate = claims.find(item => item.status === "rejected");
    assert.ok(duplicate?.reason instanceof GroupChatStoreError);
    assert.equal(duplicate.reason.status, 409);
    const claimed = claims.find(item => item.status === "fulfilled");
    assert.equal(claimed?.value.permissionMode, "read");
    await claimGroupReply(group.id, birch.runId, "birch");
    await saveConversation({
      sessionId: amber.sessionId, familiarId: "amber", title: "Fixture", harness: "codex",
      createdAt: now, updatedAt: now,
      turns: [
        { role: "user", id: "user", text: "wrapped", createdAt: now, attentionClearOperationId: amber.runId },
        { role: "assistant", id: "saved", parentId: "user", text: "Amber finished", createdAt: now },
      ],
    });
    const request = () => GET(makeRequest({ id: group.id }));
    const first = await (await request()).json();
    const second = await (await request()).json();
    assert.deepEqual(first, second);
    assert.deepEqual(first.transcript.map((turn: { status?: string }) => turn.status ?? "user"), ["user", "done", "streaming"]);
    assert.equal(first.transcript[1].text, "Amber finished");
    await recordGroupReplyRejection(group.id, birch.runId, "The runtime could not start this reply.");
    const refusal = await (await request()).json();
    assert.equal(refusal.transcript[2].status, "error");
    assert.equal(refusal.transcript[2].error, "The runtime could not start this reply.");
    assert.equal((await GET(makeRequest({ host: "elsewhere.invalid", id: group.id }))).status, 403);
    await revokeProjectFromFamiliar({ familiarId: "birch", projectId: project.id });
    const denied = await request();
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
