# Coding worktree lifecycle

`pnpm wt:lifecycle` is the supported coding allocation, disposition and guarded local retirement interface. It enforces the 28-registration budget under a local allocation fence, including the primary checkout, and starts from freshly fetched `origin/main` with no upstream. It does not intercept arbitrary Git commands or filesystem deletion. Automatic retirement remains unavailable; SessionEnd retirement and the old sweep remain retired.

## Start and completion

Establish current issue ownership through work-continuity first. Use the same exact issue, connected GitHub login, acting session, issue-based branch and single path slug throughout these commands:

```bash
pnpm wt:lifecycle status --json
pnpm wt:lifecycle start --issue 123 --owner <login> --session <session> --branch fix/issue-123-example --path issue-123-example --json
```

`start` reads the canonical issue work block and complete comments, serializes allocation, and records a read-back issue receipt plus a local unit receipt. Existing explicitly owned units can be adopted with a new attributed receipt. Dirty or locked foreign units are never reclaimed. At capacity, `--exception <comment-id>` requires an attributed maintainer comment beginning `<!-- cave-lifecycle-exception:v1 -->`, a blank line, and JSON containing `repository`, `issue`, `owner`, `session`, `branch`, the full absolute `path`, `reason`, and future `expiresAt`. An exception does not authorize deletion. Partial creation preserves its reservation and reports the exact affected path/ref; inspect it before any retry.

Verified retirement transitions its allocation receipt to retired and binds the exact batch journal. A later start verifies that historical transaction and actual old-unit absence before allocating a fresh generation. When reusing the same path, it preserves the previous receipt under `units/history/` before replacing the current record. Reusing an already verified new generation checks its own current issue receipt; an older retired receipt is historical evidence, not a permanent claim on a reused branch name. Old manifests refuse recreated paths/refs and cannot retire the new generation.

After scoped coding verification, record the exact current head's disposition and run the bounded completion entry point:

```bash
pnpm wt:lifecycle finish --issue 123 --owner <login> --session <session> --branch fix/issue-123-example --path issue-123-example --disposition retained --reason 'Local candidate awaiting review' --review-date <YYYY-MM-DD> --json
pnpm check:worktree --issue 123 --owner <login> --session <session> --branch fix/issue-123-example --path issue-123-example --json
```

`check:worktree` checks the local exact-unit disposition receipt and future review date. It performs no network-wide inventory and does not replace tests, live ownership proof, PR review, or delivery verification. A changed head or overdue disposition fails. It is a separate required handoff/completion step; ordinary lint and tests do not invoke it. `--disposition ready` additionally requires the issue unit's ` · PR #<number>` suffix and current exact-head merged PR detail on `main`. Readiness does not release ownership or authorize cleanup. Retain the receipt and issue evidence at handoff.

## Reviewable retirement proposal

Use Branch Curator for the complete deletion contract. A plan requires an explicit bounded scope file; paths and heads must be absolute canonical paths and full OIDs. The following is a shape example, not a ready-to-apply scope:

```json
{
  "issue": 123,
  "owner": "maintainer-login",
  "session": "current-curation-session",
  "candidates": [
    {
      "path": "/absolute/repository/.worktrees/issue-123-example",
      "branch": "fix/issue-123-example",
      "head": "0000000000000000000000000000000000000000"
    }
  ]
}
```

Every discovered owning issue needs a fresh exact-head owner release as its latest semantic comment. The release begins `<!-- cave-lifecycle-release:v1 -->`, a blank line, and JSON with `repository`, that issue's `issue`, author `owner`, canonical `ownerSession`, exact `path`, `branch`, `head`, future `expiresAt`, and `archiveRefs` containing only separately authorized retained remote branch/tag refs. A maintainer resolving a legacy owner can supply the exact canonical `ownerIdentity`; this requires current maintain/admin permission. Unknown comments supersede release. Pure strictly typed machine approval receipts are bookkeeping, never owner release or cleanup authority. Allocation and disposition comments are semantic, so publish the release after them. Do not fabricate release records on behalf of an owner.

A batch release can replace its single `path`/`branch`/`head` tuple with `candidates`, an array of exact tuples in the same shape as the scope file. Do not combine both forms. Every selected candidate still needs current dispositions on all its discovered owning issues, including the explicit curation issue. A batch never expands authority to another path or ref.

```bash
pnpm wt:lifecycle plan --scope <scope.json> --json > <proposal.json>
```

Planning inspects the exact local unit, all recovery roots, fresh advertised retention destinations, ownership, PR/workflow activity and scoped runtime evidence. It fetches required remote objects without publishing or pruning refs. It emits an immutable digest-bound proposal with a 15-minute lifetime. Blocked plans still include obtained evidence and named blockers; they cannot be applied. Missing, malformed, truncated, inaccessible or changed sources preserve the unit. `wt:prune` provides plan guidance only and never prints unlock/remove/delete commands.

## Direct maintainer apply and recovery

```bash
pnpm wt:lifecycle apply --manifest <proposal.json> --json
```

Apply requires the connected account to match the manifest owner with current maintain/admin permission. In a direct interactive invocation, the operator reviews the complete candidate batch and types its full digest. This trusts the terminal operator, like ordinary Git; it is not independent account authentication. Agents must use a trusted returned user approval receipt through an execution adapter. No such agent transport is installed, so noninteractive production apply refuses with the direct-maintainer command. Agents must not self-answer the terminal prompt. There is no `--yes`, approval JSON, environment allow toggle, automatic profile, or remote deletion mode.

Apply obtains the supported composite local+Coven maintenance lease and never falls back after gate failure. The absent GitHub writer exclusion plane means the full automatic contract is incomplete. Each transaction rechecks current authority, lease ownership, exact proofs and source identity. Progress renews long reads; removal renews asynchronously and waits for child termination on lease loss. The unchanged production strict guard runs with test modes removed, immediately before non-forced worktree removal. Local branch deletion is a separate fresh-proof transaction using expected-old-OID comparison. Remote refs remain retained. Ref changes outside the batch stop it.

Worktrees with retained submodule admin stores remain preserved, including currently clean submodules; this workflow never forces their removal. Hidden nested edits and unavailable submodules also refuse. Resolve their disposition separately without weakening the non-forced contract.

Private append-only journals live in `<git-common-dir>/coven-lifecycle/journals/<manifest-digest>.jsonl`, outside candidate directories. They record planned, authorized, proved, removal-started, worktree-verified, branch-started and complete events, including original recovery roots and the strict-guard receipt. Hash chaining detects accidental edits; it does not authenticate a hostile writer with the same filesystem authority. Replaced/rewritten/incomplete journals refuse. Never edit or discard a journal to make a batch qualify.

After interruption, rerun the same unexpired proposal with fresh operator confirmation. Recovery inspects actual path/admin/registration/ref state; a partial removal is a blocker, never an absent-unit success. A recreated path/ref, changed remaining branch log, new owner/activity, expired manifest, or lost lease stops later transactions. A completed rerun succeeds only after fresh retained-root/source proof and exact absence/protected-state verification. Strict-guard refusal permanently stops that batch; resolve its blocker and create a fresh proposal rather than retrying that removal within the refused batch.

For an expired interrupted proposal, refresh any expired owner dispositions and generate a new recovery proposal naming the current actor/session:

```bash
pnpm wt:lifecycle recover --manifest <old-proposal.json> --owner <login> --session <current-session> --json > <recovery-proposal.json>
pnpm wt:lifecycle apply --manifest <recovery-proposal.json> --json
```

`recover` verifies the old manifest digest as historical evidence, reads the existing journal without creating it, validates the original strict-guard receipt and exact remaining path/admin/registration/ref state, and performs fresh scoped owner/runtime/PR/retention proofs. It supports interruption after worktree removal, after compare-delete, or after the completion record but before the allocation receipt update. A new digest, session, expiry and operator approval are required; old authority stays expired. Partial paths, unrecorded branch disappearance, recreated generations or changed journals preserve the unit. Historical recovery chains are bounded to eight links. Recovery planning never publishes approval or mutates candidate units, and there is no expiry-extension flag or automatic deletion of leftovers.

A failed apply retains its first structured blocker, safe source stage/path and concrete next action in the returned diagnostic and journal. Later journal/lease-release failures are secondary evidence. Unexpected transport exception text is not copied into proposal artifacts.

## Scoped producer contract and current limits

The installed Coven CLI currently lacks a repository/worktree-scoped session inventory and complete cross-repository PR association plus exact-head search evidence. The lifecycle source adapter probes `coven maintenance --help`; absent an `evidence` command, it preserves production candidates with `scoped-evidence-unavailable` and `pr-coverage-unavailable`. It never substitutes an unscoped private session list or GraphQL request. This is a missing external capability, not a released command advertised as available.

A capable trusted producer must implement `coven maintenance evidence --repository <owner/repo> --worktree <absolute-path> --branch <branch> --head <full-oid> [--head <full-oid>] --json`. Scope must be enforced before returning session metadata. The version-1 response binds `producer: {id, version}` and `scope: {repository, path, branch, heads}` to the exact request. Its `runtime` includes the same repository/path scope, `missingSources`, `claims`, pre-scoped `sessions`, `surfaceClaims`, `processes`, and positive `processRecordsObserved`; unavailable coverage must be explicit rather than empty. Claims contain branch, agent ID, state, acquisition/expiry and head; sessions contain only authorized project-root/status/ID evidence. The producer also supplies one `{oid, complete: true, pullRequests}` association inventory per audited head and an exact-head `headSearch: {total_count, incomplete_results: false, pullRequests}` including closed unmerged drafts across all authorized base repositories. PR records use the validated REST identity/head/base/state/draft schema. A complete response must represent complete authorized coverage; an incomplete or unauthorized search preserves the candidate.

The Cave adapter independently reads complete repository-scoped ownership searches and issue/comment pages through GitHub REST, origin PR pages, exact merged PR detail where necessary, and each active workflow status for the branch and all audited heads in every base repository discovered through origin PRs, associations or exact-head search. The scoped producer does not grant authority. Tests use deterministic external producer adapters with disposable real Git repositories and local bare retention remotes; those tests prove local behavior and actual guard invocation, not live production source coverage or deployed enforcement.

`pnpm wt:lifecycle doctor --json` reports maintenance planes and raw-Git boundaries. `--offline` explicitly leaves Coven unprobed. Keep all production candidates preserved until every required source and current authorization can be established. Do not install schedules, publish archives, change protection, or replace Git safety hooks as part of this workflow.
