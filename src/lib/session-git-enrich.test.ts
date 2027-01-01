/**
 * Tests for src/lib/session-git-enrich.ts (cave-n37w): the async replacement
 * for /api/sessions/list's execFileSync git enrichment.
 *
 * Covers, with a fake injectable git runner:
 *  1. branch + worktree context enrichment (semantics parity with the old
 *     sync version)
 *  2. detached-HEAD fallback (rev-parse --short HEAD)
 *  3. the is-inside-work-tree gate short-circuits non-repo dirs
 *  4. missing directories never spawn git at all
 *  5. per-root dedup — many sessions on one root probe git once
 *  6. GitHub origin normalization plus missing/malformed/non-GitHub/credential
 *     remote omission without losing branch/worktree context
 *  7. diffstat vs base ref + parseShortstat parsing
 *  8. MAX_DIFF_CALLS global cap
 *  9. failed base-ref resolution yields no diff and does not consume the cap
 * 10. root-level concurrency stays within ROOT_CONCURRENCY
 * 11. rows without a root pass through untouched
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  enrichSessionsWithGitContext,
  parseShortstat,
  MAX_DIFF_CALLS,
  ROOT_CONCURRENCY,
  createRootEnrichmentCache,
  type GitRunner,
} from "./session-git-enrich.ts";
import type { BranchPrCache, PrUrlCache } from "./branch-pr-context.ts";
import type { SessionPullRequestContext } from "./types.ts";
import { sessionRow } from "../../tests/fixtures/session-row.ts";

// Real directories: the lib stat-gates roots before probing git.
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "session-git-enrich-")));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
function makeRoot(name: string) {
  const dir = path.join(scratch, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function session(id: string, root: string) {
  return sessionRow({ id, project_root: root, harness: "codex", title: id });
}

/** A BranchPrCache that only answers reads: listing sessions must do nothing else. */
function prCacheReading(get: BranchPrCache["get"]): BranchPrCache {
  const refuse = (): never => { throw new Error("listing sessions only reads the PR cache"); };
  return { get, resolve: refuse, invalidate: refuse, invalidatePullRequest: refuse };
}

/**
 * Fake git runner scripted per argv key. Records every call. `script` maps a
 * space-joined argv prefix to a value (string | null) or function(root).
 */
type GitScript = Record<string, string | null | ((root: string, args: string[]) => string | null | Promise<string | null>)>;

function fakeGit(script: GitScript) {
  const calls: { root: string; args: string[] }[] = [];
  const answer: GitRunner = async (root, args) => {
    const key = args.join(" ");
    for (const [prefix, value] of Object.entries(script)) {
      if (key.startsWith(prefix)) {
        return typeof value === "function" ? value(root, args) : value;
      }
    }
    return null;
  };
  const runner: GitRunner = async (root, args) => {
    calls.push({ root, args });
    // Like real git, a multi-flag rev-parse prints one line per flag and fails
    // as a whole when any flag fails (#5608), so scripts stay per-flag.
    if (args[0] === "rev-parse" && args.length > 2 && args.slice(1).every((arg: string) => arg.startsWith("--"))) {
      const lines = [];
      for (const flag of args.slice(1)) {
        const line = await answer(root, ["rev-parse", flag]);
        if (line == null) return null;
        lines.push(line);
      }
      return lines.join("\n");
    }
    return answer(root, args);
  };
  return { runner, calls };
}

const REPO_SCRIPT = {
  "rev-parse --is-inside-work-tree": "true",
  "branch --show-current": "feat/thing",
  "rev-parse --show-toplevel": (root: string) => root,
  "rev-parse --git-dir": ".git",
  "rev-parse --git-common-dir": ".git",
  "config --get remote.origin.url": "git@github.com:acme/repo-a.git",
  "symbolic-ref --short refs/remotes/origin/HEAD": "origin/main",
  "diff origin/main...feat/thing --shortstat": " 3 files changed, 10 insertions(+), 2 deletions(-)",
};

// ── 1. branch + diff enrichment, semantics parity ───────────────────────────
{
  const rootA = makeRoot("repo-a");
  const { runner } = fakeGit(REPO_SCRIPT);
  const rows = await enrichSessionsWithGitContext([session("s1", rootA)], runner);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].git, {
    branch: "feat/thing",
    worktreeRoot: rootA,
    isWorktree: false,
    repositoryUrl: "https://github.com/acme/repo-a",
  });
  assert.deepEqual(rows[0].diff, { additions: 10, deletions: 2 });
}

// ── 2. detached HEAD falls back to the short hash ───────────────────────────
{
  const root = makeRoot("repo-detached");
  const { runner, calls } = fakeGit({
    "rev-parse --is-inside-work-tree": "true",
    "branch --show-current": null,
    "rev-parse --short HEAD": "abc1234",
    "rev-parse --show-toplevel": (r) => r,
    "rev-parse --git-dir": ".git",
    "rev-parse --git-common-dir": ".git",
    "symbolic-ref --short refs/remotes/origin/HEAD": "origin/main",
    "diff origin/main...abc1234 --shortstat": " 1 file changed, 1 insertion(+)",
  });
  const rows = await enrichSessionsWithGitContext([session("s1", root)], runner);
  assert.equal(rows[0].git?.branch, "abc1234");
  assert.deepEqual(rows[0].diff, { additions: 1, deletions: 0 });
  assert.ok(calls.some((c) => c.args.join(" ") === "rev-parse --short HEAD"));
}

// ── 3. non-repo dirs stop at the is-inside-work-tree gate ──────────────────
{
  const root = makeRoot("not-a-repo");
  const { runner, calls } = fakeGit({ "rev-parse --is-inside-work-tree": null });
  const rows = await enrichSessionsWithGitContext([session("s1", root)], runner);
  assert.equal(rows[0].git, undefined);
  assert.equal(rows[0].diff, undefined);
  assert.equal(calls.length, 1, "only the gate probe may run for non-repo dirs");
}

// ── 4. missing directories never spawn git ──────────────────────────────────
{
  const { runner, calls } = fakeGit(REPO_SCRIPT);
  const rows = await enrichSessionsWithGitContext(
    [session("s1", path.join(scratch, "does-not-exist"))],
    runner,
  );
  assert.equal(rows[0].git, undefined);
  assert.equal(calls.length, 0, "stat gate must precede any git call");
}

// ── 5. sessions sharing a root share one probe set ──────────────────────────
{
  const root = makeRoot("repo-shared");
  const { runner, calls } = fakeGit(REPO_SCRIPT);
  const rows = await enrichSessionsWithGitContext(
    [session("s1", root), session("s2", root), session("s3", root)],
    runner,
  );
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.git?.branch, "feat/thing");
    assert.deepEqual(row.diff, { additions: 10, deletions: 2 });
  }
  const diffCalls = calls.filter((c) => c.args[0] === "diff");
  assert.equal(diffCalls.length, 1, "one diff per root, not per session");
  const gateCalls = calls.filter((c) => c.args[0] === "rev-parse" && c.args.includes("--is-inside-work-tree"));
  assert.equal(gateCalls.length, 1, "one context probe set per root");
  const originCalls = calls.filter((c) => c.args.join(" ") === "config --get remote.origin.url");
  assert.equal(originCalls.length, 1, "one origin probe per root, not per session");
}

// ── 6. repositoryUrl only reflects valid canonical GitHub origins ───────────
{
  const cases = [
    {
      name: "missing remote",
      remote: null,
    },
    {
      name: "malformed remote",
      remote: "not a remote",
    },
    {
      name: "non-GitHub remote",
      remote: "https://gitlab.com/acme/repo-a.git",
    },
    {
      name: "credential-bearing remote",
      remote: "https://token@github.com/acme/private.git",
    },
  ];

  for (const [index, testCase] of cases.entries()) {
    const root = makeRoot(`repo-remote-${index}`);
    const { runner, calls } = fakeGit({
      ...REPO_SCRIPT,
      "config --get remote.origin.url": testCase.remote,
    });
    const rows = await enrichSessionsWithGitContext([session(`s${index}`, root)], runner);
    assert.deepEqual(
      rows[0].git,
      {
        branch: "feat/thing",
        worktreeRoot: root,
        isWorktree: false,
      },
      `${testCase.name} must preserve branch/worktree context without repositoryUrl`,
    );
    assert.equal(
      calls.some((c) => c.args.join(" ") === "config --get remote.origin.url"),
      true,
      `${testCase.name} must still probe remote.origin.url`,
    );
  }
}

// ── 7. parseShortstat parsing ────────────────────────────────────────────────
{
  assert.deepEqual(parseShortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)"), {
    additions: 10,
    deletions: 2,
  });
  assert.deepEqual(parseShortstat(" 1 file changed, 1 insertion(+)"), {
    additions: 1,
    deletions: 0,
  });
  assert.deepEqual(parseShortstat(""), { additions: 0, deletions: 0 });
  assert.equal(parseShortstat(null), null);
}

// ── 8. the global diff cap holds across many roots ──────────────────────────
{
  const roots = Array.from({ length: MAX_DIFF_CALLS + 8 }, (_, i) => makeRoot(`repo-cap-${i}`));
  const { runner, calls } = fakeGit(REPO_SCRIPT);
  const rows = await enrichSessionsWithGitContext(
    roots.map((root, i) => session(`s${i}`, root)),
    runner,
  );
  const diffCalls = calls.filter((c) => c.args[0] === "diff");
  assert.equal(diffCalls.length, MAX_DIFF_CALLS, "diff calls must stop at MAX_DIFF_CALLS");
  // Every root still gets branch context even past the diff cap.
  for (const row of rows) assert.equal(row.git?.branch, "feat/thing");
  assert.equal(
    rows.filter((r) => r.diff).length,
    MAX_DIFF_CALLS,
    "rows beyond the cap carry no diff",
  );
}

// ── 9. missing base ref: no diff, and the cap is not consumed ───────────────
{
  const noBase = makeRoot("repo-no-base");
  const withBase = makeRoot("repo-with-base");
  const { runner, calls } = fakeGit({
    ...REPO_SCRIPT,
    "symbolic-ref --short refs/remotes/origin/HEAD": (root: string) =>
      root === noBase ? null : "origin/main",
    "rev-parse --verify --quiet": null,
  });
  const rows = await enrichSessionsWithGitContext(
    [session("s1", noBase), session("s2", withBase)],
    runner,
  );
  assert.equal(rows[0].diff, undefined, "no base ref -> no diff");
  assert.deepEqual(rows[1].diff, { additions: 10, deletions: 2 });
  const diffCalls = calls.filter((c) => c.args[0] === "diff");
  assert.equal(diffCalls.length, 1, "the failed-base root must not consume a diff slot");
}

// ── 10. root-level concurrency stays bounded ────────────────────────────────
{
  const roots = Array.from({ length: 12 }, (_, i) => makeRoot(`repo-conc-${i}`));
  let inFlight = 0;
  let peak = 0;
  const perRootActive = new Set();
  const runner: GitRunner = async (root, args) => {
    // Count distinct roots being probed at once (the unit of parallelism).
    if (!perRootActive.has(root)) {
      perRootActive.add(root);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
    }
    await new Promise((r) => setTimeout(r, 2));
    const key = args.join(" ");
    if (key === "rev-parse --is-inside-work-tree --show-toplevel --git-dir --git-common-dir") {
      return `true\n${root}\n.git\n.git`;
    }
    if (key === "branch --show-current") return "main";
    if (key === "rev-parse --show-toplevel") return root;
    if (key.startsWith("diff")) {
      // Last probe for the root — release its concurrency slot.
      perRootActive.delete(root);
      inFlight -= 1;
      return " 1 file changed, 1 insertion(+)";
    }
    if (key.startsWith("symbolic-ref")) return "origin/main";
    return ".git";
  };
  await enrichSessionsWithGitContext(
    roots.map((root, i) => session(`s${i}`, root)),
    runner,
  );
  assert.ok(
    peak <= ROOT_CONCURRENCY,
    `peak concurrent roots ${peak} must stay <= ROOT_CONCURRENCY (${ROOT_CONCURRENCY})`,
  );
  assert.ok(peak >= 2, "roots must actually be probed in parallel");
}

// ── 11. rootless rows pass through untouched ────────────────────────────────
{
  const { runner, calls } = fakeGit(REPO_SCRIPT);
  const bare = session("s1", "");
  const rows = await enrichSessionsWithGitContext([bare], runner);
  // Value equality (not identity): rootless rows now flow through the map so
  // transcript PR attribution can reach them (cave-u9wl) — but with no
  // chatPrUrl they must come out byte-identical and never touch git.
  assert.deepEqual(rows[0], bare, "rootless rows keep their content");
  assert.equal(calls.length, 0);
}

// ── 12. PR attribution is per session, never per root-current-branch ────────
// (cave-9q24: stamping the root's checked-out branch's PR onto every session
// sharing the root let one merged PR mass-archive unrelated chats.)
{
  /** Fake BranchPrCache scripted per branch; records lookups. */
  function fakePrCache(byBranch: Record<string, SessionPullRequestContext>) {
    const lookups: { root: string; branch: string }[] = [];
    return {
      lookups,
      ...prCacheReading((root, branch) => {
        lookups.push({ root, branch });
        return byBranch[branch] ?? null;
      }),
    };
  }
  const mergedPr = (branch: string) => ({
    repo: "acme/app",
    number: 189,
    url: "https://github.com/acme/app/pull/189",
    state: "merged",
    branch,
  });

  // 11a. Shared (non-worktree) checkout: rows WITHOUT a recorded workBranch
  // get NO PR context, even though the root's current branch has a merged PR.
  {
    const root = makeRoot("repo-shared-checkout");
    const { runner } = fakeGit(REPO_SCRIPT); // current branch: feat/thing, isWorktree false
    const prCache = fakePrCache({ "feat/thing": mergedPr("feat/thing") });
    const rows = await enrichSessionsWithGitContext(
      [session("unrelated-1", root), session("unrelated-2", root)],
      runner,
      prCache,
    );
    assert.equal(rows[0].pullRequest, undefined, "no recorded branch → no PR attribution");
    assert.equal(rows[1].pullRequest, undefined);
    assert.equal(prCache.lookups.length, 0, "unattributable rows must not probe the PR cache");
  }

  // 11b. A row's recorded workBranch drives its PR lookup — not the root's
  // current branch; rows without one still get nothing.
  {
    const root = makeRoot("repo-workbranch");
    const { runner } = fakeGit(REPO_SCRIPT); // root currently on feat/thing
    const prCache = fakePrCache({
      "feat/mine": mergedPr("feat/mine"),
      "feat/thing": mergedPr("feat/thing"),
    });
    const rows = await enrichSessionsWithGitContext(
      [
        { ...session("mine", root), workBranch: "feat/mine" },
        session("bystander", root),
      ],
      runner,
      prCache,
    );
    assert.deepEqual(rows[0].pullRequest, { ...mergedPr("feat/mine"), attribution: "branch" });
    assert.equal(rows[1].pullRequest, undefined, "bystander in the same root stays unstamped");
    assert.deepEqual(prCache.lookups, [{ root, branch: "feat/mine" }]);
  }

  // 11c. Worktree roots are branch-stable, so daemon-only rows (no recorded
  // branch) may fall back to the root's branch there.
  {
    const root = makeRoot("repo-worktree");
    const { runner } = fakeGit({
      ...REPO_SCRIPT,
      "rev-parse --git-dir": path.join(root, ".git/worktrees/feat-thing"),
      "rev-parse --git-common-dir": path.join(root, ".git"),
    });
    const prCache = fakePrCache({ "feat/thing": mergedPr("feat/thing") });
    const rows = await enrichSessionsWithGitContext([session("wt", root)], runner, prCache);
    assert.equal(rows[0].git?.isWorktree, true);
    assert.equal(rows[0].git?.repositoryRoot, root);
    assert.deepEqual(rows[0].pullRequest, { ...mergedPr("feat/thing"), attribution: "branch" });
  }
}

// 13. Transcript fallback (cave-u9wl): a chat that reported a PR URL in a
// reply gets URL-resolved PR context tagged attribution:"transcript" — even
// with no project root — and branch attribution always wins when present.
{
  /** Fake PrUrlCache scripted per URL; records lookups. */
  function fakeUrlCache(byUrl: Record<string, SessionPullRequestContext>): PrUrlCache & { lookups: string[] } {
    const lookups: string[] = [];
    return {
      lookups,
      get(url) {
        lookups.push(url);
        return byUrl[url] ?? null;
      },
    };
  }
  const url = "https://github.com/acme/app/pull/77";
  const transcriptPr = { repo: "acme/app", number: 77, url, state: "merged" };
  const noGit = async () => null;
  const noPrCache = prCacheReading(() => null);

  // 12a. Rootless chat with a reported PR URL → transcript-attributed badge.
  {
    const urlCache = fakeUrlCache({ [url]: transcriptPr });
    const rows = await enrichSessionsWithGitContext(
      [{ ...session("familiar-chat", ""), chatPrUrl: url }],
      noGit,
      noPrCache,
      urlCache,
    );
    assert.deepEqual(rows[0].pullRequest, { ...transcriptPr, attribution: "transcript" });
    assert.deepEqual(urlCache.lookups, [url]);
  }

  // 12b. Rooted chat whose branch attribution found nothing falls back too.
  {
    const root = makeRoot("repo-transcript-fallback");
    const { runner } = fakeGit(REPO_SCRIPT);
    const urlCache = fakeUrlCache({ [url]: transcriptPr });
    const rows = await enrichSessionsWithGitContext(
      [{ ...session("chat", root), chatPrUrl: url }],
      runner,
      noPrCache,
      urlCache,
    );
    assert.equal(rows[0].pullRequest?.attribution, "transcript");
  }

  // 12c. Branch attribution wins over the transcript URL.
  {
    const root = makeRoot("repo-branch-beats-transcript");
    const { runner } = fakeGit(REPO_SCRIPT);
    const branchPr = { repo: "acme/app", number: 9, url: "https://github.com/acme/app/pull/9", state: "open", branch: "feat/mine" };
    const urlCache = fakeUrlCache({ [url]: transcriptPr });
    const rows = await enrichSessionsWithGitContext(
      [{ ...session("chat", root), workBranch: "feat/mine", chatPrUrl: url }],
      runner,
      prCacheReading((_root, branch) => (branch === "feat/mine" ? branchPr : null)),
      urlCache,
    );
    assert.deepEqual(rows[0].pullRequest, { ...branchPr, attribution: "branch" });
    assert.equal(urlCache.lookups.length, 0, "branch-attributed rows never probe the URL cache");
  }

  // 12d. No reported URL → URL cache untouched.
  {
    const urlCache = fakeUrlCache({});
    const rows = await enrichSessionsWithGitContext(
      [session("plain", "")],
      noGit,
      noPrCache,
      urlCache,
    );
    assert.equal(rows[0].pullRequest, undefined);
    assert.equal(urlCache.lookups.length, 0);
  }
}

// ── 13. per-root cache between computes (#5448) ─────────────────────────────
{
  const noPrs = prCacheReading(() => null);
  const noUrls = { get: () => null };
  const scripted = (root: string, fingerprint: { value: string }, now: { value: number }) => {
    const { runner, calls } = fakeGit(REPO_SCRIPT);
    const cache = createRootEnrichmentCache({
      now: () => now.value,
      fingerprint: () => fingerprint.value,
    });
    const run = () => enrichSessionsWithGitContext([session("s", root)], runner, noPrs, noUrls, cache);
    return { run, calls, cache };
  };

  // 13a. An unchanged root is served from cache with no git process.
  {
    const root = makeRoot("cache-hit");
    const fingerprint = { value: "f1" };
    const now = { value: 0 };
    const { run, calls } = scripted(root, fingerprint, now);
    const first = await run();
    const spawned = calls.length;
    assert.ok(spawned > 0);
    const second = await run();
    assert.equal(calls.length, spawned, "a cache hit must not spawn git");
    assert.deepEqual(second[0].git, first[0].git);
    assert.deepEqual(second[0].diff, first[0].diff);
  }

  // 13b. A changed fingerprint (branch switch, commit, fetch) re-reads.
  {
    const root = makeRoot("cache-fingerprint");
    const fingerprint = { value: "f1" };
    const now = { value: 0 };
    const { run, calls } = scripted(root, fingerprint, now);
    await run();
    const spawned = calls.length;
    fingerprint.value = "f2";
    await run();
    assert.ok(calls.length > spawned, "a changed fingerprint must re-read git");
  }

  // 13c. The TTL bounds an entry even when the fingerprint is unchanged.
  {
    const root = makeRoot("cache-ttl");
    const fingerprint = { value: "f1" };
    const now = { value: 0 };
    const { run, calls, cache } = scripted(root, fingerprint, now);
    await run();
    const spawned = calls.length;
    now.value = cache.ttlMs;
    await run();
    assert.ok(calls.length > spawned, "an expired entry must re-read git");
  }

  // 13d. A diff skipped for budget is not cached, so a later compute fills it.
  {
    const roots = Array.from({ length: MAX_DIFF_CALLS + 1 }, (_, index) => makeRoot(`cache-budget-${index}`));
    const { runner } = fakeGit(REPO_SCRIPT);
    const cache = createRootEnrichmentCache({ fingerprint: () => "stable" });
    const rows = roots.map((root, index) => session(`b${index}`, root));
    const first = await enrichSessionsWithGitContext(rows, runner, noPrs, noUrls, cache);
    const skipped = first.filter((row) => !row.diff).map((row) => row.project_root);
    assert.equal(skipped.length, 1, "exactly one root exceeds the diff budget");
    const second = await enrichSessionsWithGitContext(rows, runner, noPrs, noUrls, cache);
    assert.ok(
      second.find((row) => row.project_root === skipped[0])?.diff,
      "the budget-skipped root is re-read and gets its diff on the next compute",
    );
  }

  // 13e. A change during the read is served but not cached.
  {
    const root = makeRoot("cache-race");
    let reads = 0;
    const { runner, calls } = fakeGit(REPO_SCRIPT);
    const cache = createRootEnrichmentCache({ fingerprint: () => `f${reads++}` });
    await enrichSessionsWithGitContext([session("r", root)], runner, noPrs, noUrls, cache);
    assert.equal(cache.get(root), undefined, "a fingerprint that moved during the read must not be cached");
    const spawned = calls.length;
    await enrichSessionsWithGitContext([session("r", root)], runner, noPrs, noUrls, cache);
    assert.ok(calls.length > spawned);
  }

  // 13f. An injected runner gets no implicit shared cache.
  {
    const root = makeRoot("cache-injected");
    const { runner, calls } = fakeGit(REPO_SCRIPT);
    await enrichSessionsWithGitContext([session("i", root)], runner);
    const spawned = calls.length;
    await enrichSessionsWithGitContext([session("i", root)], runner);
    assert.equal(calls.length, spawned * 2, "without a cache every compute re-reads");
  }
}

// ── 15. a plain shared origin needs no spawn; base probes are shared (#5608)
{
  const common = makeRoot("shared-repo-common");
  writeFileSync(path.join(common, "config"), '[remote "origin"]\n\turl = git@github.com:acme/repo-a.git\n');
  const roots = [makeRoot("shared-wt-a"), makeRoot("shared-wt-b"), makeRoot("shared-wt-c")];
  const { runner, calls } = fakeGit({
    ...REPO_SCRIPT,
    "rev-parse --git-dir": (root: string) => path.join(common, "worktrees", path.basename(root)),
    "rev-parse --git-common-dir": common,
  });
  const rows = await enrichSessionsWithGitContext(roots.map((root, i) => session(`w${i}`, root)), runner);
  for (const row of rows) {
    assert.equal(row.git?.isWorktree, true);
    assert.equal(row.git?.repositoryUrl, "https://github.com/acme/repo-a");
    assert.deepEqual(row.diff, { additions: 10, deletions: 2 });
  }
  const count = (prefix: string) => calls.filter((c) => c.args.join(" ").startsWith(prefix)).length;
  assert.equal(count("config --get remote.origin.url"), 0, "the plain shared origin is read without spawning git");
  assert.equal(count("symbolic-ref"), 1, "one base-ref probe per repository");
  assert.equal(count("diff"), 3, "diffs stay per worktree");
  assert.equal(count("rev-parse --is-inside-work-tree"), 3, "one location probe per root");
}

// Real Git resolves inherited config and worktree-dependent fallbacks. Keep
// the fixture independent of the user's global/system Git configuration.
{
  const exec = promisify(execFile);
  const globalConfig = path.join(scratch, "global.gitconfig");
  writeFileSync(globalConfig, '[remote "origin"]\n\turl = git@github.com:acme/inherited.git\n');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" };
  const run = async (root: string, ...args: string[]) => (await exec("git", args, { cwd: root, env })).stdout.trim();
  const runner: GitRunner = async (root, args) => {
    try { return (await run(root, ...args)) || null; } catch { return null; }
  };
  const root = makeRoot("config-real");
  await run(root, "init", "-q", "-b", "main");
  await run(root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "fixture");
  const sibling = path.join(scratch, "config-sibling");
  await run(root, "worktree", "add", "-q", "-b", "sibling", sibling);
  await run(root, "config", "extensions.worktreeConfig", "true");
  await run(root, "config", "--worktree", "remote.origin.url", "git@github.com:acme/primary.git");
  await run(sibling, "config", "--worktree", "remote.origin.url", "git@github.com:acme/sibling.git");
  const noPrs = prCacheReading(() => null);
  const noUrls = { get: () => null };
  const enrich = (roots: string[]) => enrichSessionsWithGitContext(roots.map((dir, i) => session(`real-${i}`, dir)), runner, noPrs, noUrls);
  for (const roots of [[root, sibling], [sibling, root]]) {
    const rows = await enrich(roots);
    for (const [i, dir] of roots.entries()) {
      assert.equal(rows[i].git?.repositoryUrl, dir === root ? "https://github.com/acme/primary" : "https://github.com/acme/sibling", "each worktree uses its own Git config regardless of row order");
    }
  }

  // A conditional include can differ by worktree even without config.worktree.
  await run(root, "config", "--worktree", "--unset", "remote.origin.url");
  await run(sibling, "config", "--worktree", "--unset", "remote.origin.url");
  await run(root, "config", "--unset", "extensions.worktreeConfig");
  rmSync(path.join(root, ".git", "config.worktree"));
  const siblingGitDir = path.resolve(sibling, await run(sibling, "rev-parse", "--git-dir"));
  rmSync(path.join(siblingGitDir, "config.worktree"));
  const include = path.join(scratch, "sibling.gitconfig");
  writeFileSync(include, '[remote "origin"]\n\turl = git@github.com:acme/conditional.git\n');
  await run(root, "config", `includeIf.gitdir:${siblingGitDir}.path`, include);
  assert.equal(await run(sibling, "config", "--get", "remote.origin.url"), "git@github.com:acme/conditional.git");
  const rows = await enrich([root, sibling]);
  assert.equal(rows[0].git?.repositoryUrl, "https://github.com/acme/inherited", "a missing local origin inherits the global value");
  assert.equal(rows[1].git?.repositoryUrl, "https://github.com/acme/conditional", "the sibling's includeIf overrides the inherited origin");

  await run(root, "config", "--remove-section", `includeIf.gitdir:${siblingGitDir}`);
  assert.equal((await enrich([root]))[0].git?.repositoryUrl, "https://github.com/acme/inherited", "plain local config without an origin still asks Git");
  await run(root, "config", "remote.origin.url", "");
  assert.equal(await run(root, "config", "--get", "remote.origin.url"), "");
  const [emptied] = await enrich([root]);
  assert.ok(emptied.git);
  assert.equal(emptied.git.repositoryUrl, undefined, "explicitly empty local config suppresses the inherited origin");
}

// ── 14. deadline: a slow root never holds the list (#5608) ─────────────────
{
  const noPrs = prCacheReading(() => null);
  const noUrls = { get: () => null };
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  let slow = true;
  const { runner } = fakeGit({
    ...REPO_SCRIPT,
    "rev-parse --is-inside-work-tree": async () => {
      if (slow) await gate;
      return "true";
    },
  });

  // 14a. First start: nothing cached, so the row is served without git context
  // at the deadline and the late probe is reported when it lands.
  {
    const root = makeRoot("deadline-cold");
    const cache = createRootEnrichmentCache({ fingerprint: () => "stable" });
    let late = 0;
    const lateLanded = new Promise((resolve) => {
      const started = Date.now();
      const rowsPromise = enrichSessionsWithGitContext([session("d", root)], runner, noPrs, noUrls, cache, {
        deadlineMs: 20,
        onLateEnrichment: () => {
          late += 1;
          resolve(undefined);
        },
      });
      rowsPromise.then((rows) => {
        assert.ok(Date.now() - started < 1_000, "the deadline, not the probe, decides when rows return");
        assert.equal(rows[0].git, undefined, "no cached context yet: served without badges");
        assert.equal(late, 0, "the probe is still running");
        release();
      });
    });
    await lateLanded;
    assert.equal(late, 1);
    assert.equal(cache.get(root)?.enrichment.gitContext?.branch, "feat/thing", "the late probe filled the cache");
    const warm = await enrichSessionsWithGitContext([session("d", root)], runner, noPrs, noUrls, cache, { deadlineMs: 20 });
    assert.equal(warm[0].git?.branch, "feat/thing", "the next compute carries the badges");
  }

  // 14b. A root that already showed badges keeps them while it is re-probed.
  {
    slow = false;
    const root = makeRoot("deadline-stale");
    const fingerprint = { value: "f1" };
    const cache = createRootEnrichmentCache({ fingerprint: () => fingerprint.value });
    await enrichSessionsWithGitContext([session("s", root)], runner, noPrs, noUrls, cache);
    fingerprint.value = "f2";
    const { promise: gateAgain, resolve: releaseAgain } = Promise.withResolvers<void>();
    const { runner: slowRunner } = fakeGit({
      ...REPO_SCRIPT,
      "rev-parse --is-inside-work-tree": async () => {
        await gateAgain;
        return "true";
      },
    });
    const rows = await enrichSessionsWithGitContext([session("s", root)], slowRunner, noPrs, noUrls, cache, {
      deadlineMs: 20,
    });
    assert.equal(rows[0].git?.branch, "feat/thing", "the stale cached context is served, never erased");
    assert.deepEqual(rows[0].diff, { additions: 10, deletions: 2 });
    releaseAgain();
  }

  // 14c. Without a deadline every root is awaited, as before.
  {
    const root = makeRoot("deadline-none");
    const rows = await enrichSessionsWithGitContext([session("n", root)], runner, noPrs, noUrls, null);
    assert.equal(rows[0].git?.branch, "feat/thing");
  }
}

// ── 15. A branch the desk made is its chat's (#5795) ───────────────────────
// The desk's commit from main checks out a new `cave/` branch, and the chat's
// recorded branch stays main until its next turn, so the PR opened from the
// desk branch was never attributed.
{
  const lookupsOf = (byBranch: Record<string, SessionPullRequestContext>) => {
    const lookups: string[] = [];
    return { lookups, ...prCacheReading((_root, branch) => (lookups.push(branch), byBranch[branch] ?? null)) };
  };
  const deskPr = { repo: "acme/app", number: 77, url: "https://github.com/acme/app/pull/77", state: "open", branch: "cave/fix-the-widget-mh2x" };
  const mainPr = { repo: "acme/app", number: 5, url: "https://github.com/acme/app/pull/5", state: "open", branch: "main" };
  const script = { ...REPO_SCRIPT, "branch --show-current": "cave/fix-the-widget-mh2x" };
  const row = (id: string, workBranch: string, updatedAt: string) => ({ ...session(id, root), workBranch, updated_at: updatedAt });
  const root = makeRoot("repo-desk-branch");

  // 15a. The chat most recently active on main gets the desk branch's PR.
  {
    const prs = lookupsOf({ "cave/fix-the-widget-mh2x": deskPr, main: mainPr });
    const rows = await enrichSessionsWithGitContext(
      [
        row("desk", "main", "2026-10-04T10:00:00Z"),
        row("earlier", "main", "2026-10-03T10:00:00Z"),
        row("feature", "feat/other", "2026-10-04T11:00:00Z"),
      ],
      fakeGit(script).runner,
      prs,
    );
    assert.deepEqual(rows[0].pullRequest, { ...deskPr, attribution: "branch" });
    assert.notEqual(rows[1].pullRequest?.number, 77, "one chat gets it, not every chat that ran on main (cave-9q24)");
    assert.equal(rows[2].pullRequest, undefined, "a chat on its own branch keeps its own");
  }

  // 15b. Before the desk branch has a PR, main's own PR isn't the chat's.
  {
    const prs = lookupsOf({ main: mainPr });
    const rows = await enrichSessionsWithGitContext([row("desk", "main", "2026-10-04T10:00:00Z")], fakeGit(script).runner, prs);
    assert.equal(rows[0].pullRequest, undefined);
    assert.deepEqual(prs.lookups, ["cave/fix-the-widget-mh2x"], "only the desk branch is looked up");
  }

  // 15c. A root on main itself, or on another branch, attributes as before.
  {
    const prs = lookupsOf({ "feat/thing": deskPr });
    const rows = await enrichSessionsWithGitContext([row("chat", "main", "2026-10-04T10:00:00Z")], fakeGit(REPO_SCRIPT).runner, prs);
    assert.equal(rows[0].pullRequest, undefined, "feat/thing isn't a desk branch");
    assert.deepEqual(prs.lookups, ["main"]);
  }
}

console.log("session-git-enrich.test.ts: all assertions passed");
