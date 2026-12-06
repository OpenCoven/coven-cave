# Coding worktree lifecycle enforcement

Status: approved by the maintainer in the current thread with “Approve the design and proceed.” Implementation is authorized; existing-unit cleanup and publication remain outside scope. Author: Codex thread 01a1e416-adcd-7450-91ab-a4bc676645ec. Target: OpenCoven/coven-cave.

## Intent

Keep worktree and branch housekeeping part of ordinary coding, with enforced allocation limits and a short path from completed work to verified local retirement. Completion requires tested executable behavior and an end-to-end demonstration, rather than another inventory or reminder.

## Evidence and continuity

The current inventory has 23 registered worktrees including the primary checkout and 48 local branches. The primary checkout has unrelated changes in pnpm-lock.yaml and src-tauri/resources/whisper/.gitkeep; preserve them. Existing issue #6179 owns bounded curation and records its completed 47-to-23 reduction with branches retained. Treat enforcement tooling as a distinct outcome linked to that issue, without taking over its owner, reusing old unit approvals, or launching a competing cleanup batch. The repository-scoped open-title search returned only #6179, but private execution and Project coverage remain unknown; complete continuity checks before creating or claiming an implementation issue.

The current workflow documents a 28-worktree maximum but creates units through raw Git. scripts/worktree-status.mjs classifies local state and --prune prints shell proposals; neither proves ownership or authorizes deletion. scripts/worktree-guard.mjs has a production strict removal mode. scripts/maintenance-gate.mjs coordinates Cave and Coven fences but repositoryMaintenanceCapabilities reports github.enforced=false and complete=false. The full automatic-retirement contract is therefore unavailable. Automatic SessionEnd retirement and the old sweep are intentionally tombstoned. Existing secret and attribution Git hooks must remain intact. Claude hooks do not establish enforcement in Codex or raw Git.

Baseline: node --test scripts/worktree-status.test.mjs scripts/worktree-session-exit-retirement.test.mjs scripts/local-maintenance-gate.test.mjs passed 52 tests before implementation. These tests establish existing behavior only.

## Approaches

1. Proposed recommendation: a supported lifecycle CLI wired into start and completion workflows. It serializes allocation, checks capacity and ownership, produces reviewable retirement plans, and executes a current bounded local cleanup only after all proofs pass. This reuses existing guards and works without machine schedules. It must disclose that arbitrary Git/file-system commands remain outside its enforcement boundary.
2. A background service that automatically retires units. This would additionally need every missing maintenance enforcement plane and scheduler installation authority. Do not silently approximate that service using advisory snapshots, expired leases, session-exit hooks, or the existing incomplete capability report. If the maintainer chooses this approach, explicitly revise the design scope before implementation.

The maintainer approved the integrated-command design and instructed execution. The detailed design below describes that approach.

## Interface and behavior

Use a dependency-free Node CLI consistent with current scripts, exposed as pnpm wt:lifecycle. Proposed subcommands are status, start, finish, plan, apply, and doctor. Exact option spelling is an implementation detail; semantics are mandatory. Human output stays concise. --json returns versioned structured data with observations, scope, blockers, next action, and receipts. Read-only commands never obtain destructive authority, publish refs, or alter worktree contents.

start takes an issue, acting session/owner, and intended branch/path. It resolves the Git common directory and audited origin, verifies current issue evidence and ownership, refreshes origin/main, and reuses an existing authorized unit where possible. Otherwise it counts every registration under exclusion and uses git worktree add --no-track from the exact fetched base. At 28 it refuses with an actionable blocker unless an attributed, exact-path, reasoned, unexpired exception is verifiable on the canonical issue. Caller-supplied booleans and invented lifecycle metadata cannot establish ownership or exception authority. Simultaneous starts cannot consume the same remaining slot. Failed starts report any partially created branch/path/registration and do not delete uncertain leftovers.

finish records a reviewable disposition for the current unit: retained with owner/reason/review date, or ready for a bounded retirement plan after its delivery gates. It does not infer owner release from a merged PR, elapsed time, session exit, or absence of a process. It never grants deletion authority by itself. Delivery and retirement are separate outcomes.

plan inspects exact candidate refs and paths, reports all required evidence and blockers, and produces an immutable versioned manifest bound to repository identity, issue, task/session, owner, exact candidates, current default/candidate OIDs, selected manual-local-only profile, observation time, expiry, proof references and digest. Dry run is the default. A manifest is a proposal, never an authorization token. Secrets and private transcripts do not enter the manifest.

apply requires current maintainer authorization for the manifest's exact candidate set and local scope. For direct maintainer operation, display the full exact batch and require interactive confirmation of its manifest digest in that invocation, then bind that confirmation to the batch lifetime and issue record. This trusts the current terminal operator, as ordinary Git CLI operation does; it is not independent account authentication and must not be advertised as such. For agent operation, the execution adapter must request approval through the supported user-input channel and bind the actual returned receipt to that exact manifest before invoking apply; the agent cannot self-answer a terminal challenge on the user's behalf. Until a trusted approval-receipt transport is available, agent apply refuses with a concrete direct-maintainer command. No approval service, credentials, scheduler or cross-account authentication system is introduced. Arbitrary GitHub prose, caller-created JSON and command flags cannot establish this approval. Owner release and cleanup authorization remain distinct checks; live issue evidence still proves owner dispositions and candidate scope, not an instruction to the agent. It holds the supported composite maintenance lease where available, renews it during long work and revalidates ownership through postconditions. It must not select automatic mode while repositoryMaintenanceCapabilities.complete is false, or silently downgrade profiles on gate failure.

Each destructive transaction independently refreshes every normative proof in branch-curator/references/deletion-proof.md: complete issue/comments and linked ownership/disposition coverage; scoped claims, execution and process evidence; open/draft PRs and active workflows; protected/tool-owned and symbolic ref checks; exact advertised tips and default branch; complete recovery roots including both reflog OIDs; retained remote destinations; configuration-independent index, tracked, untracked, ignored, submodule and admin state; path identity and locks. Unknown, inaccessible, truncated, malformed or changed evidence preserves the unit and gives one concrete next step. No single summary flag replaces these producers.

Worktree removal invokes the unchanged production strict guard with exact head and bounded retention source, validates its one-line result, then uses non-forced Git removal. Local branch retirement is a separate fresh-proof transaction using exact expected-old-OID comparison. Verify directory and registration absence and exact intended ref outcomes before the next transaction. Check default/protected refs remain unchanged. Stop after any uncertain postcondition. Existing remote refs are never deleted; archive publication requires separate explicit authority. Evidence paths and recovery objects cannot be discarded merely because their enclosing folder is on an old disposable-root list.

Use an external per-batch receipt/journal outside candidate directories so cleanup cannot delete its own evidence. Persist planned, proved, mutation-started and verified states with exact identities. On interruption, inspect authoritative Git/path state before any retry. A partial removal is a recovery case, not an absent-unit success. Resume cannot extend expired authority or reclaim a foreign lock. Re-running a verified transaction succeeds only if recorded absence, retained roots and protected-state invariants still hold; a recreated path or changed ref refuses.

doctor reports which enforcement planes and workflow integrations actually exist, which are missing, and supported commands to remedy them. It must never advertise universal shell/Git protection. Test seams cannot be enabled in production apply.

## Workflow integration

Wire the supported allocation command into canonical work-tracking instructions and relevant skills rather than leaving raw Git allocation as the normal path. Wire a bounded lifecycle check into the repository's supported coding verification/completion entry point, with a current-unit disposition requirement and actionable diagnostics. Extend protected-merge completion instructions to call finish/plan and require an explicit verified-removal or intentional-retention receipt. Determine the exact existing verification script during implementation; avoid adding a network-wide inventory to every lint/test invocation.

Retain wt:status compatibility for read-only consumers. Replace bare destructive shell suggestions in wt:prune with guarded plan guidance once the CLI exists; update meaningful tests accordingly. Do not auto-unlock foreign units. Do not install machine schedules, replace existing hook directories, bypass secret/attribution hooks, or revive the retired cleanup entry points.

The enforcement boundary is the supported CLI and integrated workflow entry points. Raw Git does not offer an unbypassable pre-worktree-add hook. Document that boundary and prove it in doctor output rather than promising interception that does not exist. A future automatic background service requires separate completed maintenance enforcement and explicit scheduler scope.

## Validation and finish gates

Use real temporary repositories and a local bare retention remote for Git behavior. Use deterministic scoped API/runtime fixtures for failure/race cases without mutating real owner state. Demonstrate production strict-guard invocation and actual non-forced removal in the local fixture; fixtures do not prove live account or physical-device acceptance.

- Allocation: correct fetched base and no upstream, authorized reuse, exact budget including primary, valid/expired exceptions, concurrent last-slot allocation and partial-create receipts.
- Preservation: dirty tracked/untracked/ignored files, hidden index flags, submodules, symbolic/protected refs, active or unavailable claims/process evidence, foreign locks, unfinished operations, incomplete comments/workflow pages and inaccessible paths.
- Retirement: retained merged heads including squash merges, every recovery root, no misleading SAFE-RETIRE shortcut, OID/owner/path changes after plan and between transactions, missing credentials/authorization, lease loss and strict-guard refusal.
- Recovery: interruption before/during/after removal, partial path deletion, ref compare-delete failure, journal replay, recreated path/ref detection and idempotent verified reruns.
- Integration: invoke supported start, verification/completion and finish/plan/apply paths in a real-Git fixture; show eligible local retirement, preserved uncertain fixtures, retained exact heads and recounts. Confirm tombstones and safety hooks retain their contracts.

Record exact changed paths, commands/results, counts and remaining bypass boundaries. Update canonical workflow and skill documentation to the implemented behavior. Perform scoped review and rerun affected tests. This request does not authorize commit, push, PR creation/merge, production unit deletion, retention publication or scheduler changes; prepare the reviewable implementation before seeking any final delivery permission. Do not close the goal on design approval, tests alone or an isolated cleanup.

## Milestones

1. Select and approve design, complete continuity and establish an issue-owned implementation worktree without touching the dirty primary checkout.
2. Build and verify structured status, doctor and serialized allocation/reuse with budget enforcement.
3. Build the full proof-producing plan and current-authorization adapter, guarded local apply and interruption journal.
4. Integrate coding and merge-completion workflows; demonstrate the complete fixture lifecycle and preservation/race tests.
5. Review exact changes and complete requirement-by-requirement audit; obtain any necessary final delivery authority only for a concrete tested result.

## Decisions left to the maintainer

The integrated-command approach is approved. Routine implementation choices are delegated to the builder. Final publication and existing-unit cleanup require their separately scoped authority.

## Decisions left to the builder

Choose internal module boundaries, exact option spelling, schema names, digest serialization and test organization. Identify a genuine bounded verification entry point and preserve its existing behavior. Resolve minor implementation choices without repeated questions. Any inability to supply complete scoped ownership or current authorization must be reported as a visible blocker, never implemented as an allow-by-default fallback.
