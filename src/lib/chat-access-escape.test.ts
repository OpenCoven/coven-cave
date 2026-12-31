import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReachNote,
  accessRefusalActions,
  chatBuildAccessFor,
  claudeBuildUnavailable,
  GrantChangeError,
  grantProjectAccess,
  isAccessRefusalCode,
  modeRuledOutBy,
  parseChatBuildAccess,
  planReadyFromTools,
  readChatAccessOverride,
  undoProjectGrant,
  writeChatAccessOverride,
  refusalAccessFix,
} from "./chat-access-escape.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

test("build access parses only a well-formed server report", () => {
  assert.deepEqual(parseChatBuildAccess({ access: { build: { available: true } } }), { available: true });
  assert.deepEqual(
    parseChatBuildAccess({ access: { build: { available: false, code: "scoped_write_unavailable", message: " Needs a newer Coven. " } } }),
    { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven." },
  );
  // The way on, when the server names one (#7104); anything else is dropped.
  assert.deepEqual(
    parseChatBuildAccess({ access: { build: { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven.", fix: "update-coven" } } }),
    { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven.", fix: "update-coven" },
  );
  assert.deepEqual(
    parseChatBuildAccess({ access: { build: { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven.", fix: "rm -rf" } } }),
    { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven." },
  );
  // An unavailable report without a reason would hide Build with nothing to say: unknown instead.
  assert.equal(parseChatBuildAccess({ access: { build: { available: false } } }), null);
  assert.equal(parseChatBuildAccess({ ok: true }), null);
  assert.equal(parseChatBuildAccess(null), null);
});

test("a finished Claude plan is recognized from its tool trail, not from ordinary tools", () => {
  // Claude Code 2.1.322 `-p` plan mode: plan file, then a search for ExitPlanMode.
  assert.equal(planReadyFromTools([
    { name: "Read", input: "/repo/note.txt" },
    { name: "Write", input: "/Users/val/.claude/plans/rename-helper.md" },
    { name: "ToolSearch", input: "select:ExitPlanMode" },
  ]), true);
  assert.equal(planReadyFromTools([{ name: "ExitPlanMode", input: "" }]), true);
  assert.equal(planReadyFromTools([{ name: "Write", input: "C:\\Users\\val\\.claude\\plans\\fix.md" }]), true);
  assert.equal(planReadyFromTools([{ name: "Write", input: "/repo/docs/plans/fix.md" }]), false);
  assert.equal(planReadyFromTools([{ name: "Read", input: "/Users/val/.claude/plans/old.md" }]), false);
  assert.equal(planReadyFromTools([]), false);
  assert.equal(planReadyFromTools(undefined), false);
});

test("each refusal maps to actions that can clear it, and never a Build that cannot run", () => {
  const base = { requested: "full" as const, buildAccess: { available: true } as const, projectAccess: "write" as const, canGrant: true };
  assert.deepEqual(accessRefusalActions({ ...base, code: "project_write_access_required", projectAccess: "read" }), ["grant-write-retry", "retry-explore"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "project_write_access_required", projectAccess: "read", canGrant: false }), ["retry-explore"]);
  // A grant can't make Build run on a runtime that can't apply it: the retry
  // would be refused again, so only Explore is offered.
  assert.deepEqual(accessRefusalActions({
    ...base, code: "project_write_access_required", projectAccess: "read",
    buildAccess: { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven." },
  }), ["retry-explore"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "project_write_access_required", projectAccess: "read", buildAccess: null }), ["grant-write-retry", "retry-explore"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "read_only_unavailable", requested: "read" }), ["retry-build"]);
  // A runtime that can't run Explore, on a project that is read only for this
  // familiar: Build alone is refused too, so the way on is the grant, which
  // retries with Build (#7104).
  assert.deepEqual(accessRefusalActions({ ...base, code: "read_only_unavailable", requested: "read", projectAccess: "read" }), ["grant-write-retry", "open-project-access"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "read_only_unavailable", requested: "read", projectAccess: "read", canGrant: false }), ["open-project-access"]);
  assert.deepEqual(accessRefusalActions({
    ...base, code: "read_only_unavailable", requested: "read",
    buildAccess: { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven." },
  }), ["choose-runtime", "open-setup"]);
  // Neither mode runs: a runtime that can, or the repair. An update is the repair when it is known.
  assert.deepEqual(accessRefusalActions({
    ...base, code: "read_only_unavailable", requested: "read",
    buildAccess: { available: false, code: "scoped_write_unavailable", message: "Needs a newer Coven.", fix: "update-coven" },
  }), ["update-coven", "choose-runtime"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "runtime_write_scope_unavailable", exploreUnavailable: true }), ["choose-runtime", "open-setup"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "project_write_access_required", projectAccess: "read", exploreUnavailable: true }), ["grant-write-retry"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "project_write_access_required", projectAccess: "read", canGrant: false, exploreUnavailable: true }), ["open-project-access", "choose-runtime"]);
  // A Coven too old for write scope: Update Coven first, then Explore still works (#7104).
  assert.deepEqual(accessRefusalActions({ ...base, code: "scoped_write_unavailable", fix: "update-coven" }), ["update-coven", "retry-explore"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "scoped_write_unavailable", fix: "update-coven", requested: "read" }), ["update-coven", "choose-runtime"]);
  assert.deepEqual(accessRefusalActions({ ...base, code: "write_scope_profile_unqualified", fix: "update-coven" }), ["update-coven", "retry-explore"]);
  for (const code of ["scoped_write_unavailable", "runtime_write_scope_unavailable", "write_scope_aliases_unsupported", "write_scope_profile_unqualified"] as const) {
    assert.deepEqual(accessRefusalActions({ ...base, code }), ["retry-explore"], code);
    assert.deepEqual(accessRefusalActions({ ...base, code, requested: "read" }), ["choose-runtime", "open-setup"], `${code} in Explore`);
  }
  assert.deepEqual(accessRefusalActions({ ...base, code: "write_permission_denied" }), ["open-project-access"]);
  // A runtime's refusal of any action (#7104). Its record picks the buttons;
  // without one, Projects is still a way to look.
  assert.equal(isAccessRefusalCode("action_refused"), true);
  assert.deepEqual(accessRefusalActions({ ...base, code: "action_refused" }), ["open-project-access"]);
  assert.equal(isAccessRefusalCode("project_write_access_required"), true);
  assert.equal(isAccessRefusalCode("project_access_denied"), false, "a revoked project keeps its own recovery");
  assert.equal(isAccessRefusalCode(undefined), false);
});

test("per-chat access round-trips, clears, ignores bad data and stays bounded", () => {
  const storage = memoryStorage();
  assert.equal(readChatAccessOverride(storage, "s1"), null);
  writeChatAccessOverride(storage, "s1", "full");
  writeChatAccessOverride(storage, "s2", "read");
  assert.equal(readChatAccessOverride(storage, "s1"), "full");
  assert.equal(readChatAccessOverride(storage, "s2"), "read");
  writeChatAccessOverride(storage, "s1", null);
  assert.equal(readChatAccessOverride(storage, "s1"), null);
  assert.equal(readChatAccessOverride(storage, null), null);
  writeChatAccessOverride(storage, null, "full");
  storage.data.set("cave:chat-access-overrides:v1", JSON.stringify([["s3", "admin"], ["", "full"], "junk", ["s4", "full"]]));
  assert.equal(readChatAccessOverride(storage, "s3"), null);
  assert.equal(readChatAccessOverride(storage, "s4"), "full");
  storage.data.set("cave:chat-access-overrides:v1", "{not json");
  assert.equal(readChatAccessOverride(storage, "s4"), null);
  for (let index = 0; index < 120; index += 1) writeChatAccessOverride(storage, `chat-${index}`, "full");
  assert.equal(readChatAccessOverride(storage, "chat-0"), null, "the oldest chats fall off");
  assert.equal(readChatAccessOverride(storage, "chat-119"), "full");
  assert.equal(JSON.parse(storage.data.get("cave:chat-access-overrides:v1")!).length, 100);
});

// Mirrors /api/project-grants: an `expectedAccess` precondition that no longer
// matches the current direct grant is refused whole with 409 grant_changed.
function grantServer(initial: Array<{ familiarId: string; projectId: string; access: string }>) {
  let grants = [...initial];
  const calls: Array<{ method: string; body: unknown }> = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET") return new Response(JSON.stringify({ ok: true, grants }));
    const body = JSON.parse(String(init?.body));
    calls.push({ method, body });
    const current = grants.find((grant) => grant.familiarId === body.targetFamiliarId && grant.projectId === body.projectId)?.access ?? null;
    if ("expectedAccess" in body && body.expectedAccess !== current) {
      return new Response(JSON.stringify({ ok: false, code: "grant_changed", error: "access changed after it was shown", current }), { status: 409 });
    }
    grants = grants.filter((grant) => !(grant.familiarId === body.targetFamiliarId && grant.projectId === body.projectId));
    if (method === "POST") grants.push({ familiarId: body.targetFamiliarId, projectId: body.projectId, access: body.access });
    return new Response(JSON.stringify({ ok: true }));
  }) as typeof fetch;
  return { fetchImpl, calls, set: (next: typeof initial) => { grants = [...next]; }, grants: () => grants };
}

const TARGET = { familiarId: "nova", familiarName: "Nova", projectId: "p1", projectName: "Coven Cave" };

test("a grant from Chat records the previous direct grant, and Undo restores it exactly", async () => {
  const fromRead = grantServer([{ familiarId: "nova", projectId: "p1", access: "read" }, { familiarId: "sage", projectId: "p1", access: "write" }]);
  const undo = await grantProjectAccess(fromRead.fetchImpl, TARGET, "write");
  assert.equal(undo.previous, "read");
  assert.equal(undo.granted, "write");
  await undoProjectGrant(fromRead.fetchImpl, undo);
  // Each change names the grant it expects to replace.
  assert.deepEqual(fromRead.calls, [
    { method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "write", expectedAccess: "read" } },
    { method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "read", expectedAccess: "write" } },
  ]);

  // No direct grant before (for example, read through an access group): Undo revokes.
  const fromGroup = grantServer([]);
  const groupUndo = await grantProjectAccess(fromGroup.fetchImpl, TARGET, "write");
  assert.equal(groupUndo.previous, null);
  await undoProjectGrant(fromGroup.fetchImpl, groupUndo);
  assert.deepEqual(fromGroup.calls[0], { method: "POST", body: { targetFamiliarId: "nova", projectId: "p1", access: "write", expectedAccess: null } });
  assert.deepEqual(fromGroup.calls.at(-1), { method: "DELETE", body: { targetFamiliarId: "nova", projectId: "p1", expectedAccess: "write" } });
});

test("a stale Undo is refused and leaves the newer grant in place", async () => {
  const server = grantServer([{ familiarId: "nova", projectId: "p1", access: "read" }]);
  const undo = await grantProjectAccess(server.fetchImpl, TARGET, "write");
  // Someone else lowers the grant after Chat's change; Undo must not overwrite it.
  server.set([{ familiarId: "nova", projectId: "p1", access: "read" }]);
  await assert.rejects(undoProjectGrant(server.fetchImpl, undo), (error: unknown) =>
    error instanceof GrantChangeError && error.code === "grant_changed" && error.status === 409);
  assert.deepEqual(server.grants(), [{ familiarId: "nova", projectId: "p1", access: "read" }]);
  // Revoked elsewhere: an Undo that would revoke is refused too.
  const fresh = grantServer([]);
  const revokeUndo = await grantProjectAccess(fresh.fetchImpl, TARGET, "write");
  fresh.set([]);
  await assert.rejects(undoProjectGrant(fresh.fetchImpl, revokeUndo), /changed after it was shown/);
});

test("a refused grant change surfaces the server's reason and changes nothing locally", async () => {
  const refused = (async (_url: string, init?: RequestInit) => (init?.method ?? "GET") === "GET"
    ? new Response(JSON.stringify({ ok: true, grants: [] }))
    : new Response(JSON.stringify({ ok: false, error: "grant changes must be confirmed from the local desktop" }), { status: 403 })) as typeof fetch;
  await assert.rejects(grantProjectAccess(refused, TARGET, "write"), /confirmed from the local desktop/);
  const unreadable = (async () => new Response("nope", { status: 500 })) as typeof fetch;
  await assert.rejects(grantProjectAccess(unreadable, TARGET, "write"), /couldn't read project access/);
});

test("only a local Claude binding without Coven write scope reports Build unavailable", () => {
  const claude = { harness: "claude", localBinding: true, writeScopeSupported: false, permissionForwarding: true, onMac: true };
  // Coven 0.4.10 runs Explore but can't apply write scope; 0.5.0 and later can,
  // so on a Mac the update is the way on (#6393).
  const update = chatBuildAccessFor(claude);
  assert.deepEqual(update, { available: false, code: "scoped_write_unavailable", ...claudeBuildUnavailable({ permissionForwarding: true, onMac: true }) });
  assert.equal(update.available === false && update.fix, "update-coven");
  assert.match(update.available === false ? update.message : "", /Update Coven/);
  // Coven applies write scope on a Mac only, so elsewhere no update helps.
  const elsewhere = claudeBuildUnavailable({ permissionForwarding: true, onMac: false });
  assert.equal(elsewhere.fix, undefined);
  assert.match(elsewhere.message, /only on a Mac/);
  assert.match(elsewhere.message, /Explore still works/);
  assert.doesNotMatch(elsewhere.message, /Update Coven/);
  // A Coven too old for Explore as well: updating it is the first step anywhere (#7104).
  for (const onMac of [true, false]) {
    assert.equal(claudeBuildUnavailable({ permissionForwarding: false, onMac }).fix, "update-coven");
  }
  assert.deepEqual(chatBuildAccessFor({ ...claude, writeScopeSupported: true }), { available: true });
  assert.deepEqual(chatBuildAccessFor({ ...claude, localBinding: false }), { available: true }, "SSH bindings keep the send route's own decision");
  assert.deepEqual(chatBuildAccessFor({ ...claude, harness: "codex" }), { available: true });
});

test("a refusal record picks Chat's buttons: a grant for the refused project, then ways on (#7104)", () => {
  const readOnly = { runtime: "Claude Code", ended: false, actions: [{ operation: "change" as const, reason: "read-only" as const, projectId: "p1", projectName: "Ledger" }] };
  assert.deepEqual(refusalAccessFix(readOnly, { buildRunnable: true }), {
    actions: ["grant-write-retry", "continue-without", "open-project-access"],
    grant: { projectId: "p1", projectName: "Ledger", access: "write" },
  });
  const read = { ...readOnly, actions: [{ operation: "read" as const, reason: "no-access" as const, projectId: "p3", projectName: "Q4" }] };
  assert.deepEqual(refusalAccessFix(read, { buildRunnable: false }).grant, { projectId: "p3", projectName: "Q4", access: "read" });
  const sandbox = { runtime: "Codex", ended: false, actions: [{ operation: "change" as const, reason: "runtime-sandbox" as const }] };
  assert.deepEqual(refusalAccessFix(sandbox, { buildRunnable: true }), { actions: ["sandbox-guide", "continue-without"], grant: null });
  const explore = { ...readOnly, actions: [{ operation: "change" as const, reason: "explore" as const }] };
  assert.deepEqual(refusalAccessFix(explore, { buildRunnable: true }).actions, ["retry-build", "continue-without"]);
});

test("a refusal rules out a mode only when the runtime, not the project, is the reason (#7104)", () => {
  assert.equal(modeRuledOutBy("read_only_unavailable"), "read");
  assert.equal(modeRuledOutBy("runtime_write_scope_unavailable"), "full");
  assert.equal(modeRuledOutBy("scoped_write_unavailable"), "full");
  for (const code of ["project_write_access_required", "write_permission_denied", "action_refused"] as const) assert.equal(modeRuledOutBy(code), null, code);
});

// Confirming Build must not promise a limit Cave can't keep (#7179 review).
test("Build says when Cave can't hold the runtime to the familiar's projects", () => {
  for (const harness of ["claude", "agy", "copilot"]) assert.equal(buildReachNote({ harness, remote: false }), null, harness);
  assert.equal(buildReachNote({ harness: "grok", remote: false }),
    "Cave can’t hold Grok Build to that: in Build it runs without a sandbox or permission checks, so it can change any file you can.");
  for (const [harness, name] of [["codex", "Codex"], ["hermes", "Hermes"], ["opencode", "OpenCode"], ["openclaw", "OpenClaw"]] as const) {
    assert.equal(buildReachNote({ harness, remote: false }),
      `Cave can’t hold ${name} to that: ${name}’s own settings decide what else it can change.`, harness);
  }
  // Claude's write limit is applied on this computer only.
  assert.equal(buildReachNote({ harness: "claude", remote: true }),
    "Cave can’t hold Claude Code to that on another computer: its settings there decide what else it can change.");
  assert.equal(buildReachNote({ harness: null, remote: false }), null);
});

test("a project holding Cave's private state offers another runtime first (#7179 review)", () => {
  const input = { code: "read_only_unavailable", requested: "read", buildAccess: { available: true }, projectAccess: "read", canGrant: false } as const;
  assert.deepEqual(accessRefusalActions({ ...input, projectPrivateState: true }), ["choose-runtime", "open-project-access"]);
  assert.deepEqual(accessRefusalActions(input), ["open-project-access"]);
});
