// Disposable real-Git fixtures and deterministic external evidence producers.
// Never imported by the production CLI.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ownershipTerms } from "./git.mjs";

export function fixtureGit(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }).trim();
}

export function lifecycleFixture(t) {
  const outer = realpathSync(mkdtempSync(path.join(tmpdir(), "lifecycle-e2e-")));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const root = path.join(outer, "repo"), remote = path.join(outer, "remote.git");
  mkdirSync(root);
  fixtureGit(root, "init", "-q", "-b", "main");
  fixtureGit(root, "config", "user.name", "Lifecycle Operator Fixture");
  fixtureGit(root, "config", "user.email", "fixture@example.invalid");
  fixtureGit(root, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(root, "README"), "owned source\n");
  writeFileSync(path.join(root, ".gitignore"), ".worktrees/\nignored\n");
  fixtureGit(root, "add", "."); fixtureGit(root, "commit", "-qm", "seed");
  fixtureGit(root, "init", "--bare", "-q", remote);
  fixtureGit(remote, "symbolic-ref", "HEAD", "refs/heads/main");
  fixtureGit(root, "remote", "add", "origin", remote);
  fixtureGit(root, "push", "-q", "origin", "main");
  const candidate = { path: path.join(root, ".worktrees", "unit"), branch: "feat/issue-17", head: fixtureGit(root, "rev-parse", "HEAD") };
  fixtureGit(root, "worktree", "add", "--no-track", "-b", candidate.branch, candidate.path, "HEAD");
  const scope = { issue: 17, owner: "maintainer", session: "fixture-cleanup", candidates: [candidate] };
  const source = {
    release: { repository: "Fixture/repo", issue: 17, owner: "maintainer", ownerSession: "fixture-owner", ...candidate, expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(), archiveRefs: [] },
    extraComments: [], sessions: [], claims: [], missing: false,
  };
  const github = {
    repository: "Fixture/repo", actor: () => ({ login: "maintainer", permission: "maintain" }),
    ownership(bound, unit) {
      const comments = [{ id: 7, user: { login: "maintainer" }, body: `<!-- cave-lifecycle-release:v1 -->\n\n${JSON.stringify(source.release)}` }, ...source.extraComments];
      return { repository: this.repository,
        queries: ownershipTerms(bound, unit).map(term => ({ term, total_count: 1, incomplete_results: false, numbers: [17] })),
        issues: [{ issue: { number: 17, state: "closed", html_url: "https://github.com/Fixture/repo/issues/17", comments: comments.length, body: "<!-- cave-work:v1:start -->\nowner: maintainer / fixture-owner\nunit: feat/issue-17 @ .worktrees/unit\n<!-- cave-work:v1:end -->" }, comments }],
        permissions: { maintainer: "maintain" } };
    },
    activity(unit, observed, bundle) {
      return { repository: this.repository, branch: unit.branch, heads: observed.heads, originPullRequests: [],
        associations: bundle?.associations ?? null, headSearch: bundle?.headSearch ?? null, details: [],
        workflows: [["branch", unit.branch], ...observed.heads.map(head => ["head_sha", head])].flatMap(([filter, value]) => ["queued", "in_progress", "requested", "waiting", "pending"].map(status => ({ repository: this.repository, filter, value, status, total_count: 0, workflow_runs: [] }))) };
    },
    comment(_issue, body) {
      const comment = { id: source.extraComments.length + 8, body, user: { login: "maintainer" } };
      source.extraComments.push(comment); return comment;
    },
  };
  const runtime = (_root, repository, unit, heads) => source.missing ? { available: false, missingSources: ["fixture-unavailable"] } : {
    available: true, missingSources: [], transport: { binary: "fixture-evidence-service", producer: { id: "fixture", version: "1" } },
    bundle: { schemaVersion: 1, producer: { id: "fixture", version: "1" }, scope: { repository, path: unit.path, branch: unit.branch, heads },
      runtime: { scope: { repository, path: unit.path }, missingSources: [], claims: source.claims, sessions: source.sessions, surfaceClaims: {}, processes: [], processRecordsObserved: 1 },
      associations: heads.map(oid => ({ oid, complete: true, pullRequests: [] })), headSearch: { total_count: 0, incomplete_results: false, pullRequests: [] } },
  };
  return { root, remote, outer, candidate, scope, github, runtime, source };
}
