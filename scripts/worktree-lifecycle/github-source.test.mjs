import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createGithub } from "./github.mjs";

function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "lifecycle-github-")));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  execFileSync("git", ["-C", root, "init", "-q"]);
  execFileSync("git", ["-C", root, "remote", "add", "origin", "https://github.com/Fixture/repo.git"]);
  return root;
}

test("ownership producer scopes every branch/path search and reads every discovered issue/comment page", (t) => {
  const root = fixture(t), requests = [];
  const source = createGithub(root, { read(endpoint, options) {
    requests.push({ endpoint, options });
    if (endpoint.startsWith("search/issues?")) return [{ total_count: 1, incomplete_results: false, items: [{ number: 17 }] }];
    if (endpoint.endsWith("/issues/17")) return { number: 17, comments: 1 };
    if (endpoint.includes("/issues/17/comments?")) return [[{ id: 2, user: { login: "maintainer" }, body: "release" }]];
    if (endpoint.endsWith("/collaborators/maintainer/permission")) return { permission: "maintain" };
    throw Error(`Unexpected source read ${endpoint}`);
  } });
  const candidate = { path: path.join(root, ".worktrees", "unit"), branch: "feat/issue-17", head: "a".repeat(40) };
  const result = source.ownership({ issue: 17, primary: root }, candidate);
  assert.equal(result.issues.length, 1);
  assert.equal(result.permissions.maintainer, "maintain");
  assert.equal(result.queries.length, 3);
  for (const request of requests.filter(r => r.endpoint.startsWith("search/issues?"))) {
    const query = new URLSearchParams(request.endpoint.split("?")[1]).get("q");
    assert.ok(query.includes("repo:Fixture/repo is:issue"));
    assert.equal(request.options.paginate, true);
  }
  assert.ok(requests.some(r => r.endpoint.includes("/comments?") && r.options.paginate));
});

test("origin PR/workflow reads stay exact and missing cross-repository coverage stays missing", (t) => {
  const root = fixture(t), requests = [];
  const source = createGithub(root, { read(endpoint, options) {
    requests.push({ endpoint, options });
    if (endpoint.includes("/pulls?")) return [[]];
    if (endpoint.includes("/actions/runs?")) return { total_count: 0, workflow_runs: [] };
    throw Error(`Unexpected source read ${endpoint}`);
  } });
  const candidate = { path: path.join(root, ".worktrees", "unit"), branch: "feat/issue-17", head: "a".repeat(40) };
  const result = source.activity(candidate, { heads: [candidate.head], defaultRef: "refs/heads/main", redundantOnDefault: true }, null);
  assert.equal(result.associations, null);
  assert.equal(result.headSearch, null);
  assert.equal(result.workflows.length, 10);
  for (const request of requests) assert.ok(request.endpoint.startsWith("repos/Fixture/repo/"));
  const filters = requests.filter(r => r.endpoint.includes("/actions/runs?")).map(r => new URLSearchParams(r.endpoint.split("?")[1]));
  assert.equal(filters.filter(q => q.get("branch") === candidate.branch).length, 5);
  assert.equal(filters.filter(q => q.get("head_sha") === candidate.head).length, 5);
});

test("workflow producer includes base repositories discovered only by exact-head search", t => {
  const root = fixture(t), requests = [];
  const source = createGithub(root, { read(endpoint) {
    requests.push(endpoint);
    if (endpoint.includes("/pulls?")) return [[]];
    if (endpoint.includes("/actions/runs?")) return { total_count: 0, workflow_runs: [] };
    throw Error("Unexpected scoped read");
  } });
  const candidate = { path: path.join(root, ".worktrees/unit"), branch: "feat/issue-17", head: "a".repeat(40) };
  const bundle = { scope: { repository: "Fixture/repo", ...candidate, heads: [candidate.head] }, associations: [{ oid: candidate.head, complete: true, pullRequests: [] }], headSearch: { total_count: 1, incomplete_results: false, pullRequests: [{ base: { repo: { full_name: "Other/base" } } }] } };
  const result = source.activity(candidate, { heads: [candidate.head], redundantOnDefault: true }, bundle);
  assert.equal(result.workflows.filter(query => query.repository === "Other/base").length, 10);
});
