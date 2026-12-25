# CodeQL

CodeQL runs from `.github/workflows/codeql.yml` (#6808) on each push to
`main` (dynamically scanning only the languages touched in the push via
`scripts/codeql-languages.mjs`, failing closed to all five when the diff cannot
be resolved) and weekly across all five languages (Actions, C/C++,
JavaScript/TypeScript, Python, Rust). It runs nothing on pull requests (Val,
9 December 2026), so a finding in a change surfaces on `main` after it merges,
in Security → Code scanning, rather than on the pull request. It is advisory:
`CodeQL` is not a required context, and a neutral conclusion is not a failure.
`scripts/codeql-workflow.test.mjs` pins the triggers and the languages.

The workflow replaces GitHub's CodeQL default setup, which scanned all five
languages on every pull-request push and every push to `main`: about 54 runs a
day of five jobs each, against a shared organisation pool of about 20 runners.
GitHub refuses advanced-setup uploads while default setup is enabled, so the
owner switches default setup off in Settings → Code security → Code scanning
when this workflow lands.

## History

An earlier CodeQL Advanced workflow was retired on 2026-07-31 (#4125), in three
steps:

1. The `code_scanning` rule was dropped from branch ruleset `19123333`, which
   was renamed from "main protection (checks + CodeQL)" to "main protection
   (checks)". The ruleset is now disabled.
2. The `CodeQL` context was removed from classic branch protection's required
   status checks. Until this landed, the two layers disagreed: PRs reported
   `mergeable: MERGEABLE` with `mergeStateStatus: BLOCKED`, no failing check
   and every conversation resolved, because a required context that no longer
   reports can never be satisfied.
3. `.github/workflows/codeql.yml` was deleted. Default setup was configured
   afterwards, until #6808.

Comments across the codebase still cite CodeQL rules by name —
`js/path-injection`, `js/request-forgery`, polynomial-ReDoS — as the rationale
for a defensive pattern. Those are worth keeping: the reasoning holds whether
or not a scanner is watching, and they explain why some code is shaped the way
it is.

## Never make it a required gate without pull-request scans

The retired configuration — the gated-language matrix, the Swift audit-only
leg, the ruleset wiring and the rollback procedure — is in this file's git
history:

```bash
git log --diff-filter=D -- .github/workflows/codeql.yml   # find the deleting commit
git show <commit>^:.github/workflows/codeql.yml           # the workflow as it was
git show <commit>^:docs/codeql.md                         # the full documentation
```

One invariant from that history is worth repeating up front, because it made
the gate permanently unsatisfiable once and cost real recovery work:

> The ruleset's `code_scanning` rule derives the set of *expected* analysis
> categories from what has been uploaded to `main`. A pull request only
> satisfies the gate when its **merge commit** has results for **every**
> expected category. Uploading a category from `main`-only runs while PRs
> don't produce it means every PR fails with *"Code scanning is still
> expecting N results from CodeQL"*, and only an admin bypass can merge.

That it is the *merge* commit and not the head commit is what makes the gate
lag: the merge commit regenerates every time `main` moves, so under a rapid
merge train the gate trails `main` by roughly one CodeQL run (~10 min). The
workflow set `cancel-in-progress: false` for exactly this reason — cancelling
in-flight runs recreates the same deadlock from the other side. Re-running the
PR's CodeQL workflow, or waiting for the merge-commit run, clears it.

So: every category uploaded on `push` to `main` must also be produced by
`pull_request` runs, and audit-only legs must keep `upload: never`.

The current workflow deliberately breaks that invariant: `main` uploads all
five categories and pull requests produce none. That is safe only because no
`code_scanning` rule and no required `CodeQL` context exists. Before adding
either, add a `pull_request` trigger that scans every language `main` scans. Recovery
from the deadlock required deleting the stale analyses from `main` via
`DELETE /repos/{owner}/{repo}/code-scanning/analyses/{id}?confirm_delete=true`.
