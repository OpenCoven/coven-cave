// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./route.ts", import.meta.url), "utf8");
assert.match(source, /const staticAllowed = resolveAllowedProjectSubpath\(candidate\)[\s\S]*?resolveSessionRootSubpath\(candidate, sessionRoots\)/,
  "Changes keeps the trusted root and relative path for both allow-lists");
assert.match(source, /const relative = path\.relative\(\/\* turbopackIgnore: true \*\/ root, resolved\);\s*if \(relative === "\.\." \|\| relative\.startsWith\("\.\." \+ path\.sep\) \|\| path\.isAbsolute\(relative\)\) return null;\s*return path\.join\(\/\* turbopackIgnore: true \*\/ root, relative\) as TrustedRepoRoot;/,
  "Changes rebuilds a branded working directory only after canonical containment passes");
assert.match(source, /const allowedTop = await allowedDirectory\(fs\.realpathSync\(\/\* turbopackIgnore: true \*\/ top\)\);\s*const repoRoot = allowedTop && canonicalRepoDirectory\(allowedTop\);/,
  "Git's repository toplevel must pass the same containment check as the requested directory");
assert.match(source, /await stampChangedFiles\(files, containedMetadata\(repoRoot\)\)/, "metadata reads are awaited through the bounded, failure-isolated helper");
// One real path per folder per pass over the list (#5795), not one per file.
assert.match(source, /function containedMetadata\(repoRoot: string\)[\s\S]{0,200}const realpaths = new Map<string, Promise<string>>\(\);\s*return \(relPath\) => resolveContainedFileMetadata\(repoRoot, relPath, realpaths\);/);


assert.match(
  source,
  /function gitDiff[\s\S]*\["--no-optional-locks", "-c", "diff\.autoRefreshIndex=false", "--literal-pathspecs", "diff", \.\.\.PATCH_DIFF_ARGS, \.\.\.args\]/,
  "git diff calls must disable external diff helpers and textconv filters, read paths literally (#5756), ignore colour and prefix config (#5781), and never rewrite the index (#5795)",
);
// Revert and the tracked check read paths literally (#5756): a bracketed
// path was a glob that also matched, and reverted, its siblings.
for (const command of ['"checkout", "HEAD", "--", body.path', '"rm", "-f", "--", body.path', '"clean", "-f", "--", body.path', '"ls-files", "--error-unmatch", "--", relPath']) {
  assert.ok(source.includes(`["--literal-pathspecs", ${command}]`), `literal pathspecs for ${command}`);
}
// A revert re-stamps its file after the safety checkpoint (#5795): a write
// that landed while it was taken was reverted and in no checkpoint.
assert.match(source, /checkpointPath = \(await checkpointChanges\(root\.repoRoot\)\)\.path;[\s\S]{0,400}if \(\(await stamp\(\)\) !== decided\) return changedSinceReview\(\);\s*switch \(plan\.action\)/);
// Create PR names its repository and head (#5795): gh picked a fork, or an
// upstream remote where the branch was never pushed.
assert.match(source, /const target = await resolvePrTarget\(root\.repoRoot\);\s*const prArgs = prCreateArgs\(target, \{ base: def, branch, title, body: prBody \}\);/);
assert.match(source, /await ghCli\(root\.repoRoot, prArgs\)/);
// A refused or failed commit rolls back staging and any branch it made (#5756).
assert.match(source, /: await captureCommitStart\(root\.repoRoot, cur, verified\?\.indexTree\);/);
// A reviewed commit is built in a private index, so the rollback has no
// index to put back (#5795).
assert.match(source, /const start = privateIndex\s*\? \{ \.\.\.\(await captureCommitStart\(root\.repoRoot, cur, verified\?\.indexTree\)\), index: null \}/);
assert.match(source, /"--pathspec-file-nul"\],\s*paths\.join\("\\0"\),\s*privateIndex\?\.env,\s*\);/, "the reviewed files are staged in the private index");
assert.match(source, /\["commit", "-S", "-m", message\],\s*privateIndex\?\.env,/, "and committed from it");
assert.match(source, /restamped\.some[\s\S]{0,200}await rollback\(\);\s*return staleCommit\(\);/, "the stale refusal rolls back");
assert.match(
  source,
  /const landed = await deskCommitLanded\(root\.repoRoot, start, \{ indexEnv: privateIndex\?\.env, message \}\);\s*if \(landed\) \{[\s\S]{0,400}\} else \{[\s\S]{0,200}await rollback\(\);/,
  "a failed commit rolls back, unless the desk's own commit landed (#5781, #5795)",
);
// Every step between capture and commit rolls back on failure (#5775 review).
assert.match(source, /checkout", "-b", branch\][\s\S]{0,2000}\} catch \(err\) \{\s*const left = await rollback\(\);\s*throw left \? new Error\(`\$\{stderrOf\(err\)\}\$\{left\}`\) : err;\s*\}\s*let warning: string \| undefined;\s*try \{\s*await gitLong\(/, "a failed add or re-stamp rolls back before the commit is tried, and says what it couldn't undo (#5795)");
// More than the desk can name in one commit gets its own 413 (#5756), and the
// verified paths are staged through stdin, past the OS argument limit.
assert.match(source, /if \(raw\.length > MAX_EXPECTED_CHANGES\) return "too-many";/);
assert.match(source, /expectedChanges === "too-many"[\s\S]{0,400}status: 413/);
assert.match(source, /\["--literal-pathspecs", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"\],\s*paths\.join\("\\0"\)/);
// An empty list reads as no pathspec, and `add -A` would stage everything
// (#5781): it is refused before staging.
assert.match(source, /if \(paths\.length === 0\) \{\s*await rollback\(\);\s*return NextResponse\.json\(\{ ok: false, error: "nothing to commit[^"]*" \}, \{ status: 400 \}\);\s*\}\s*await gitWithInput\(/, "an empty verified list is refused");
// Create PR's refusals because the branch moved are marked stale (#5756).
assert.equal((source.match(/\{ ok: false, stale: true, error: (?:`the project moved|"the branch changed after the commit)/g) ?? []).length, 2);

assert.doesNotMatch(
  source,
  /git\(repoRoot, \["diff"/,
  "changes route should use gitDiff for every git diff invocation",
);

for (const action of ["switch-branch", "create-worktree"] as const) {
  assert.match(
    source,
    new RegExp(`if \\(action === "${action}"\\)[\\s\\S]*?return withRepositoryMutation\\(root\\.repoRoot`),
    `${action} must share the repository mutation lock`,
  );
}
assert.match(
  source,
  /action === "restore-checkpoint"[\s\S]*?return await withRepositoryMutation\(root\.repoRoot[\s\S]*?restoreCheckpoint/,
  "checkpoint restore must share the repository mutation lock and preserve the surrounding error handler",
);
assert.match(
  source,
  /return withRepositoryMutation\(root\.repoRoot, async \(\) => \{\s*if \(typeof body\.path !== "string"\)/,
  "file revert must share the repository mutation lock",
);

assert.match(
  source,
  /function gitStatus[\s\S]*\["--no-optional-locks", "-c", "core\.fsmonitor=false", "status", \.\.\.args\]/,
  "git status calls must disable repository-configured fsmonitor commands, and the index refresh that takes the index lock (#5795)",
);

assert.match(
  source,
  /gitStatus\(repoRoot, \["--porcelain=v1", "-z", "--untracked-files=all"\]\)/,
  "change-list status polling must use the hardened gitStatus helper",
);


// The status GET carries the current branch (Projects hub Git section) and
// the worktree name from one rev-parse (#5795), falling back to the existing
// currentBranch() helper before the first commit.
assert.match(
  source,
  /\["rev-parse", "--git-dir", "--git-common-dir", "--abbrev-ref", "HEAD"\][\s\S]{0,600}const branch = await currentBranch\(repoRoot\)\.catch\(\(\) => null\);/,
  "listChanges resolves the current branch via the shared helper",
);
assert.match(
  source,
  /return \{\s*ok: true,\s*repo: true,\s*repoRoot,\s*branch,\s*worktree,\s*githubOrigin,\s*head: head\?\.oid \?\? null,\s*headSubject: head\?\.subject \?\? null,\s*files,[\s\S]{0,200}totalFiles: changed\.length,\s*totals,\s*truncated,\s*\};/,
  "the change-list response includes the branch and worktree fields, whether origin is on GitHub (#5795), the head commit, and the list's totals and cut (#5807)",
);
assert.match(
  source,
  /return NextResponse\.json\(await sharedChangeSummary\(repoRoot, \(\) => readChanges\(repoRoot\)\)\);/,
  "the change list is one shared read per repository (#5795)",
);

// Linked-worktree detection compares --git-dir with --git-common-dir (they
// only differ in a `git worktree` checkout) — never a path-name heuristic.
assert.match(
  source,
  /\["rev-parse", "--git-dir", "--git-common-dir"\]/,
  "worktreeName resolves worktree-ness from git itself",
);

// PR context (?pr=1) comes from the chat list's REST branch->PR cache
// (#5619; its runner is execFile, no shell), never a per-request GraphQL
// `gh pr view`, and the PR's URL must match the pinned github.com PR shape
// before it is returned.
assert.match(
  source,
  /branchPrCache\.resolve\(repoRoot, branch\)/,
  "branchPr reads the branch PR through the shared branch->PR cache",
);
assert.doesNotMatch(source, /"pr", "view"/, "branchPr never spends GraphQL quota per chat open");
assert.match(
  source,
  /PR_URL_RE\.test\(pr\.url\)/,
  "branchPr validates the PR URL shape before returning it",
);

// ── Branch menu (?branches=1, switch-branch, create-worktree) ────────────────

// Every user-supplied branch name is gated by the shared strict allow-list
// BEFORE it can reach a git argv — both actions, plus the client mirrors it.
assert.match(
  source,
  /if \(action === "switch-branch"\) \{[\s\S]*?if \(!isSafeBranchName\(branch\)\) \{/,
  "switch-branch validates the branch name with the shared strict rule",
);
assert.match(
  source,
  /if \(action === "create-worktree"\) \{[\s\S]*?if \(!isSafeBranchName\(branch\)\) \{/,
  "create-worktree validates the branch name with the shared strict rule",
);

// switch-branch requires the ref to already exist (local or origin) and uses
// `git switch` — carrying edits when safe, surfacing git's refusal otherwise —
// never a forced checkout.
assert.match(
  source,
  /refExists\(root\.repoRoot, `refs\/heads\/\$\{branch\}`\)/,
  "switch-branch checks for the local ref before switching",
);
assert.match(
  source,
  /refExists\(root\.repoRoot, `refs\/remotes\/origin\/\$\{branch\}`\)/,
  "switch-branch accepts an origin-only branch (git switch dwims the tracking branch)",
);
assert.match(
  source,
  /await git\(root\.repoRoot, \["switch", branch\]\);/,
  "the switch is a plain `git switch` via the argv helper (no shell, no -f)",
);
assert.doesNotMatch(
  source,
  /"switch", "-f"|"switch", "--force"|"checkout", "-f"/,
  "branch switching must never force-discard local state",
);

// create-worktree delegates to the shared provisioning lib (containment under
// .worktrees/, idempotent reuse, origin/main base) rather than reimplementing.
assert.match(
  source,
  /provisionBranchWorktree\(\s*root\.repoRoot,\s*branch,/,
  "create-worktree provisions through the shared issue-worktree-provision lib",
);

// Branch rows carry the absolute path of the worktree that has each branch
// checked out, so the client can offer "open a chat in that worktree" instead
// of a dead disabled row (cave-tmst).
assert.match(
  source,
  /worktree: worktreeDir \? path\.basename\(worktreeDir\) : null,\s*\n\s*worktreePath: worktreeDir,/,
  "branch rows expose both the worktree basename (display) and absolute path (jump target)",
);

// The branch listing marks the current branch and which worktree holds each
// checked-out branch, so the menu can disable non-switchable rows.
assert.match(
  source,
  /\["for-each-ref", "refs\/heads", "--sort=-committerdate", "--format=%\(refname:short\)"\]/,
  "listBranches reads local branches newest-first via for-each-ref",
);
assert.match(
  source,
  /\["worktree", "list", "--porcelain"\]/,
  "listBranches maps branches to their checkouts from the porcelain worktree list",
);
assert.match(
  source,
  /if \(wantBranches !== null\) return await listBranches\(root\.repoRoot\);/,
  "the GET handler routes ?branches=1 to the branch listing",
);
assert.match(
  source,
  /if \(\/\^__\.\*__\$\/\.test\(name\)\) continue;/,
  "tool-internal dunder refs (beads' __dolt_remote_info__) stay out of the menu",
);

assert.match(
  source,
  /function changedEntry[\s\S]*?gitStatus\(repoRoot, \["--porcelain=v1", "-z", "--untracked-files=all"\]\)[\s\S]*?parsePorcelainZ/,
  "direct diff/revert requests must be authorized against git status from the hardened gitStatus helper (fsmonitor disabled), not guessed ignored files",
);
assert.match(
  source,
  /const entry = await changedEntry\(root\.repoRoot, filePath\);\s*if \(!entry\) return pathNotAllowed\(\);\s*return await diffFile\(root\.repoRoot, entry\);/,
  "single-file diff requests should only serve paths present in git status",
);
assert.match(
  source,
  /const entry = await changedEntry\(root\.repoRoot, body\.path\);[\s\S]{0,200}if \(!entry\) \{\s*return NextResponse\.json\(\{ ok: false, stale: true, error: "this file no longer has changes" \}, \{ status: 409 \}\);/,
  "revert requests should only operate on paths present in git status; one no longer there is stale (#5795)",
);

// remote=1 — read-only origin probe powering the project-setup modal's GitHub
// prefill. Must ride the same resolveRepoRoot containment as every other GET
// mode and go through execFile argv (no shell); an absent origin is a normal
// state (null), never an error. The returned URL is normalized server-side
// (via normalizeGitHubRepoUrl) so credential-bearing or non-GitHub remotes
// never reach the client.
assert.match(
  source,
  /if \(wantRemote !== null\) return await originRemoteUrl\(root\.repoRoot\);/,
  "remote=1 resolves through the shared resolveRepoRoot containment",
);
assert.match(
  source,
  /\["config", "--get", "remote\.origin\.url"\]/,
  "the origin probe reads git config through argv, not a shell",
);
assert.match(
  source,
  /normalizeGitHubRepoUrl\(remoteUrl\)/,
  "the raw origin URL is normalized server-side before returning to the client",
);
assert.match(
  source,
  /NextResponse\.json\(\{ ok: true, remoteUrl: normalizeGitHubRepoUrl\(remoteUrl\) \}\)/,
  "absent or non-GitHub remotes resolve to remoteUrl: null after normalization",
);
assert.match(
  source,
  /catch[\s\S]{0,200}?NextResponse\.json\(\{ ok: true, remoteUrl: null \}\)/,
  "the absent-origin catch branch still answers ok:true with a null remoteUrl",
);

// A commit can name the list it was reviewed against (#5745). Under the
// repository lock, before anything is staged, the tree's current stamps are
// compared with it and a mismatch is a 409, so nothing is committed unseen.
assert.match(source, /async function changeSnapshot\(repoRoot: TrustedRepoRoot\)[\s\S]{0,400}stampChangedFiles\(files[\s\S]{0,300}\.sort\(\)/, "the precondition reads the same stamps the status list carries");
assert.match(
  source,
  /const expectedChanges = expectedChangeKeys\(body\.expectedChanges\);[\s\S]*?withRepositoryMutation\(root\.repoRoot[\s\S]*?if \(expectedChanges && !targetedPaths\) \{\s*const snapshot = await changeSnapshot\(root\.repoRoot\);\s*if \(!sameChangeKeys\(snapshot\.keys, expectedChanges\)\) return staleCommit\(\);/,
  "a stale expectedChanges is refused under the lock before anything is staged",
);
// The lock is process-local, so an agent can write between the check and
// staging (#5751 review). Only the verified files are staged, they are
// re-stamped after staging, and a moved stamp restores the index and refuses.
assert.match(source, /const \{ stdout: indexTree \} = await git\(root\.repoRoot, \["write-tree"\]\);/, "the index is captured before staging");
assert.match(source, /const paths = verified\.files\.flatMap\(\(file\) => \(file\.renamedFrom \? \[file\.path, file\.renamedFrom\] : \[file\.path\]\)\);/, "staging is limited to the verified files and their rename sources");
assert.match(
  source,
  // The index captured as verified.indexTree comes back through rollback() (#5756).
  /if \(verified\) \{[\s\S]*?stampChangedFiles\(restamped[\s\S]*?changeVersion !== verified\.files\[index\]\.changeVersion[\s\S]*?await rollback\(\);\s*return staleCommit\(\);[\s\S]*?gitLong\(/,
  "a write that reached the index after the check restores it and refuses, before any commit",
);
assert.match(source, /expectedChanges === "invalid"[\s\S]{0,200}status: 400/, "a malformed expectedChanges is a 400");
assert.doesNotMatch(source, /after the Canvas commit/, "the create-pr head mismatch speaks for every caller, not just Canvas");

// A commit's or a push's time limit stops its hooks too (#5795): they run
// through gitWithHooks, which kills git's process group (driven in
// route-git-states and commit-rollback). gh keeps execFile's own limit,
// which marks the error `killed`.
assert.match(source, /function gitLong\([\s\S]{0,160}\{\s*return gitWithHooks\(cwd, args, \{ env: childEnv\(env\), timeoutMs: netTimeoutMs\(\), maxBuffer: MAX_GIT_BUFFER \}\);/);
assert.match(source, /execFileAsync\("gh", args, \{ windowsHide: true, cwd, timeout: netTimeoutMs\(\),/);

console.log("changes route.test.ts: ok");
