import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  classifyFamiliarWorkspaceSessions,
  collapseFamiliarWorkspaceSessions,
  isFamiliarWorkspaceRoot,
} from "./familiar-workspace-sessions.ts";
import type { SessionRow } from "./types.ts";

const WS_ROOT = "/home/test/.coven/workspaces/familiars";

function row(id: string, projectRoot: string): SessionRow {
  return {
    id,
    project_root: projectRoot,
    harness: "chat",
    title: id,
    status: "completed",
    exit_code: 0,
    archived_at: null,
    created_at: "2026-07-21T00:00:00Z",
    updated_at: "2026-07-21T00:00:00Z",
    familiarId: null,
    origin: "chat",
  } as SessionRow;
}

describe("isFamiliarWorkspaceRoot", () => {
  it("matches the workspace root itself", () => {
    assert.equal(isFamiliarWorkspaceRoot(`${WS_ROOT}/nova`, WS_ROOT), true);
  });

  it("matches nested subdirs (notes/, memory/)", () => {
    assert.equal(isFamiliarWorkspaceRoot(`${WS_ROOT}/sage/notes`, WS_ROOT), true);
  });

  it("tolerates trailing slashes on either side", () => {
    assert.equal(isFamiliarWorkspaceRoot(`${WS_ROOT}/cody/`, `${WS_ROOT}/`), true);
  });

  it("does NOT match real project roots", () => {
    assert.equal(
      isFamiliarWorkspaceRoot("/home/test/Documents/GitHub/OpenCoven/coven-cave", WS_ROOT),
      false,
    );
  });

  it("does NOT match a sibling path that only shares a string prefix", () => {
    // `${WS_ROOT}-archive` must not be treated as inside `${WS_ROOT}`.
    assert.equal(isFamiliarWorkspaceRoot(`${WS_ROOT}-archive/x`, WS_ROOT), false);
  });

  it("treats empty/rootless project as not-a-familiar-workspace", () => {
    assert.equal(isFamiliarWorkspaceRoot("", WS_ROOT), false);
    assert.equal(isFamiliarWorkspaceRoot(null, WS_ROOT), false);
    assert.equal(isFamiliarWorkspaceRoot(undefined, WS_ROOT), false);
  });

  it("matches declared (relocated) workspace roots too", () => {
    const declared = ["/opt/coven/nova-ws"];
    assert.equal(isFamiliarWorkspaceRoot("/opt/coven/nova-ws", WS_ROOT, declared), true);
    assert.equal(isFamiliarWorkspaceRoot("/opt/coven/nova-ws/notes", WS_ROOT, declared), true);
  });
});

describe("collapseFamiliarWorkspaceSessions", () => {
  it("keeps explicitly untagged chats when collapsing familiar workspace activity", () => {
    const chat = { ...row("untagged", ""), noProject: true as const, familiarWorkspace: true };
    assert.deepEqual(collapseFamiliarWorkspaceSessions([chat], WS_ROOT), [chat]);
  });

  it("drops familiar-workspace sessions but keeps project + rootless ones", () => {
    const sessions = [
      row("journal-nova", `${WS_ROOT}/nova`),
      row("journal-sage", `${WS_ROOT}/sage/notes`),
      row("real-project", "/home/test/Documents/GitHub/OpenCoven/coven-cave"),
      row("rootless", ""),
    ];
    const kept = collapseFamiliarWorkspaceSessions(sessions, WS_ROOT);
    assert.deepEqual(
      kept.map((s) => s.id),
      ["real-project", "rootless"],
    );
  });

  it("is a no-op when nothing is a familiar workspace", () => {
    const sessions = [row("a", "/repo/a"), row("b", "")];
    assert.equal(collapseFamiliarWorkspaceSessions(sessions, WS_ROOT).length, 2);
  });

  it("drops trusted familiar-workspace rows even after project_root degrades to empty", () => {
    const kept = collapseFamiliarWorkspaceSessions(
      [
        { ...row("degraded-local", ""), familiarWorkspace: true },
        row("real-project", "/repo/a"),
        row("rootless", ""),
      ],
      WS_ROOT,
    );
    assert.deepEqual(
      kept.map((session) => session.id),
      ["real-project", "rootless"],
    );
  });

  it("keeps a person's own chats in a familiar workspace and folds the automated runs (#6588)", () => {
    // Charm's real chats run in Charm's workspace. Chat mode lists the
    // collapsed result, so dropping them left the Chats rail empty while one
    // of those chats was open.
    const kept = collapseFamiliarWorkspaceSessions(
      [
        { ...row("charm-post", `${WS_ROOT}/charm`), familiarId: "charm", hasLocalConversation: true },
        { ...row("charm-trusted", ""), familiarId: "charm", familiarWorkspace: true, hasLocalConversation: true },
        { ...row("charm-journal", `${WS_ROOT}/charm`), familiarId: "charm", origin: "journal", hasLocalConversation: true },
        { ...row("charm-enhance", `${WS_ROOT}/charm`), familiarId: "charm", origin: "enhance", hasLocalConversation: true },
        { ...row("charm-dispatch", `${WS_ROOT}/charm`), familiarId: "charm", generated: true },
        { ...row("charm-generated-saved", `${WS_ROOT}/charm`), familiarId: "charm", generated: true, hasLocalConversation: true },
        row("charm-daemon-only", `${WS_ROOT}/charm`),
        row("real-project", "/repo/a"),
      ],
      WS_ROOT,
    );
    assert.deepEqual(
      kept.map((session) => session.id),
      ["charm-post", "charm-trusted", "real-project"],
    );
  });
});

describe("classifyFamiliarWorkspaceSessions", () => {
  it("annotates root, nested, relocated, normal-project, and rootless rows", () => {
    const classified = classifyFamiliarWorkspaceSessions(
      [
        row("workspace-root", `${WS_ROOT}/nova`),
        row("workspace-nested", `${WS_ROOT}/nova/notes`),
        row("workspace-relocated", "/opt/coven/nova-ws/memory"),
        row("project", "/home/test/Documents/GitHub/OpenCoven/coven-cave"),
        row("rootless", ""),
      ],
      WS_ROOT,
      ["/opt/coven/nova-ws"],
    );
    assert.deepEqual(
      classified.map(({ id, familiarWorkspace }) => ({ id, familiarWorkspace })),
      [
        { id: "workspace-root", familiarWorkspace: true },
        { id: "workspace-nested", familiarWorkspace: true },
        { id: "workspace-relocated", familiarWorkspace: true },
        { id: "project", familiarWorkspace: false },
        { id: "rootless", familiarWorkspace: false },
      ],
    );
  });

  it("preserves an earlier true mark when a later pass no longer has the original cwd", () => {
    const [classified] = classifyFamiliarWorkspaceSessions(
      [{ ...row("degraded-local", ""), familiarWorkspace: true }],
      WS_ROOT,
    );
    assert.equal(
      classified?.familiarWorkspace,
      true,
      "metadata-only reclassification must not overwrite a trusted true mark with false",
    );
  });
});
