import assert from "node:assert/strict";
import { test } from "node:test";

const candidate = { path: "/fixture/.worktrees/unit", branch: "feat/issue-17", head: "a".repeat(40) };
const scope = { repository: "Fixture/repo", issue: 17, owner: "maintainer", session: "cleanup-session" };
test("proof digests compare semantic object keys while retaining array order", async () => {
  const { digestEvidence } = await import("./evidence.mjs");
  assert.equal(digestEvidence({ a: 1, b: { c: 2, d: 3 } }), digestEvidence({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(digestEvidence([1, 2]), digestEvidence([2, 1]));
});
function owners() {
  const release = { ...candidate, repository: scope.repository, issue: 17, owner: "maintainer", ownerSession: "owner-session", expiresAt: "2099-01-01T00:00:00Z", archiveRefs: [] };
  return {
    repository: scope.repository,
    queries: [candidate.branch, candidate.path].map(term => ({ term, total_count: 1, incomplete_results: false, numbers: [17] })),
    issues: [{ issue: { number: 17, state: "closed", html_url: "https://github.com/Fixture/repo/issues/17", comments: 1, body: "<!-- cave-work:v1:start -->\nowner: maintainer / owner-session\nunit: feat/issue-17 @ .worktrees/unit\n<!-- cave-work:v1:end -->" }, comments: [{ id: 8, body: `<!-- cave-lifecycle-release:v1 -->\n\n${JSON.stringify(release)}`, user: { login: "maintainer" } }] }],
    permissions: { maintainer: "maintain" },
  };
}
function activity() {
  const statuses = ["queued", "in_progress", "requested", "waiting", "pending"];
  return {
    repository: scope.repository, branch: candidate.branch, heads: [candidate.head],
    originPullRequests: [],
    associations: [{ oid: candidate.head, complete: true, pullRequests: [] }],
    headSearch: { total_count: 0, incomplete_results: false, pullRequests: [] },
    workflows: ["branch", "head_sha"].flatMap(filter => statuses.map(status => ({ repository: scope.repository, filter, value: filter === "branch" ? candidate.branch : candidate.head, status, total_count: 0, workflow_runs: [] }))),
  };
}
function runtime() {
  return { scope: { repository: scope.repository, path: candidate.path }, missingSources: [], claims: [], sessions: [], surfaceClaims: {}, processes: [], processRecordsObserved: 1 };
}

test("strict machine approval bookkeeping never supersedes an owner release or hides human prose", async () => {
  const { proveOwnership } = await import("./evidence.mjs");
  const data = owners(), before = proveOwnership(data, scope, candidate);
  const record = { repository: scope.repository, issue: scope.issue, owner: "maintainer", session: "cleanup-session", manifest: "a".repeat(64), candidates: [candidate], expiresAt: "2099-01-01T00:00:00Z", profile: "manual-local-only" };
  const comment = { id: 9, user: { login: "maintainer" }, body: `<!-- cave-lifecycle-approval:v1 -->\n\n${JSON.stringify(record)}` };
  data.issues[0].comments.push(comment); data.issues[0].issue.comments++;
  assert.deepEqual(proveOwnership(data, scope, candidate), before);
  comment.body += "\nKeep this worktree.";
  assert.throws(() => proveOwnership(data, scope, candidate));
});

test("ownership proof requires exact current owner releases and complete bounded discovery", async () => {
  const { proveOwnership } = await import("./evidence.mjs");
  const result = proveOwnership(owners(), scope, candidate);
  assert.equal(result.issues[0].releaseComment, 8);
  assert.equal(result.authorizesDeletion, false);
  for (const mutate of [
    v => { v.queries[0].incomplete_results = true; },
    v => { v.queries[0].total_count = 2; },
    v => { v.queries = []; },
    v => { v.issues[0].comments = []; },
    v => { v.issues[0].comments[0].body = "Merged; probably idle."; },
    v => { v.issues[0].comments[0].body = v.issues[0].comments[0].body.replace(candidate.head, "b".repeat(40)); },
    v => { v.issues[0].comments[0].body = v.issues[0].comments[0].body.replace("2099-01-01", "2000-01-01"); },
    v => { v.permissions.maintainer = "read"; },
    v => { v.issues[0].comments.push({ id: 9, body: "Preserve this checkout for recovery.", user: { login: "maintainer" } }); v.issues[0].issue.comments++; },
  ]) {
    const data = owners(); mutate(data);
    assert.throws(() => proveOwnership(data, scope, candidate));
  }
});

test("PR and workflow evidence refuses missing cross-repository coverage, drafts and earlier-tip runs", async () => {
  const { proveActivity } = await import("./evidence.mjs");
  assert.equal(proveActivity(activity(), scope, candidate, { heads: [candidate.head], defaultRef: "refs/heads/main", redundantOnDefault: true }).authorizesDeletion, false);
  for (const mutate of [
    v => { v.associations = null; },
    v => { v.associations[0].complete = false; },
    v => { v.headSearch.incomplete_results = true; },
    v => { v.workflows.pop(); },
    v => { v.workflows[0].total_count = 1; v.workflows[0].workflow_runs = [{ head_sha: "b".repeat(40) }]; },
    v => { v.headSearch.pullRequests.push({ number: 3, state: "closed", draft: true, head: { sha: candidate.head, ref: candidate.branch, repo: { full_name: scope.repository } }, base: { repo: { full_name: scope.repository }, ref: "main" } }); v.headSearch.total_count = 1; },
  ]) {
    const data = activity(); mutate(data);
    assert.throws(() => proveActivity(data, scope, candidate, { heads: [candidate.head], defaultRef: "refs/heads/main", redundantOnDefault: true }));
  }
});

test("exact-head search base repositories require their own complete workflow evidence", async () => {
  const { proveActivity } = await import("./evidence.mjs");
  const data = activity();
  data.headSearch = { total_count: 1, incomplete_results: false, pullRequests: [{ number: 5, state: "closed", draft: false, head: { sha: candidate.head, ref: candidate.branch, repo: { full_name: scope.repository } }, base: { ref: "main", repo: { full_name: "Other/base" } } }] };
  const observed = { heads: [candidate.head], defaultRef: "refs/heads/main", redundantOnDefault: true };
  assert.throws(() => proveActivity(data, scope, candidate, observed), { code: "workflow-evidence-incomplete" });
  data.workflows.push(...data.workflows.map(query => ({ ...query, repository: "Other/base" })));
  assert.equal(proveActivity(data, scope, candidate, observed).authorizesDeletion, false);
  data.workflows.at(-1).total_count = 1;
  assert.throws(() => proveActivity(data, scope, candidate, observed), { code: "workflow-active" });
});

test("runtime evidence distinguishes empty scoped sources from unavailable and foreign inventories", async () => {
  const { proveRuntime } = await import("./evidence.mjs");
  assert.equal(proveRuntime(runtime(), scope, candidate).authorizesDeletion, false);
  for (const mutate of [
    v => { v.missingSources.push("repository-filtered-sessions"); },
    v => { v.sessions = null; },
    v => { v.scope.path = "/foreign"; },
    v => { v.processRecordsObserved = 0; },
    v => { v.processes.push({ pid: 123, cwd: candidate.path }); },
    v => { v.sessions.push({ id: "live", project_root: candidate.path, status: "running" }); },
    v => { v.sessions.push({ id: "foreign", project_root: "/foreign", status: "completed" }); },
    v => { v.claims.push({ branch: candidate.branch, agent_id: "other", state: "active", acquired_at: 1, expires_at: 999999999999, head: candidate.head }); },
    v => { v.surfaceClaims.owner = { surfaces: ["reader"], updated: "2026-11-17" }; },
  ]) {
    const data = runtime(); mutate(data);
    assert.throws(() => proveRuntime(data, scope, candidate));
  }
});

test("duplicate PR rows cannot satisfy search coverage and conflicting snapshots preserve the unit", async () => {
  const { proveActivity } = await import("./evidence.mjs");
  const pr = { number: 3, state: "closed", draft: false, head: { sha: candidate.head, ref: candidate.branch, repo: { full_name: scope.repository } }, base: { repo: { full_name: scope.repository }, ref: "main" } };
  const data = activity();
  data.headSearch = { total_count: 2, incomplete_results: false, pullRequests: [pr, structuredClone(pr)] };
  assert.throws(() => proveActivity(data, scope, candidate, { heads: [candidate.head], defaultRef: "refs/heads/main", redundantOnDefault: true }), /duplicate|coverage/i);
  const conflicting = activity();
  conflicting.originPullRequests = [pr];
  conflicting.headSearch = { total_count: 1, incomplete_results: false, pullRequests: [{ ...pr, head: { ...pr.head, sha: "b".repeat(40) } }] };
  assert.throws(() => proveActivity(conflicting, scope, candidate, { heads: [candidate.head], defaultRef: "refs/heads/main", redundantOnDefault: true }), /conflict|changed/i);
});
