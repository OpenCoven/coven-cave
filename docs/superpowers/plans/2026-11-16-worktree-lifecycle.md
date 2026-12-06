# Coding Worktree Lifecycle Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans in this session, task by task. No commits or publication without separate authority.

Checkbox state is not evidence of completion. Inspect current code, executable verification receipts and the canonical issue; local implementation is not merge, release or deployed enforcement.

**Goal:** Enforce allocation and guarded local retirement through one coding lifecycle interface.

**Architecture:** A dependency-free Node CLI delegates Git inventory, allocation, and evidence-backed retirement to focused modules. Existing local/composite fences and the production strict worktree guard remain mandatory. CLI adapters perform scoped GitHub REST and runtime reads; deterministic injected adapters in API tests never create production environment bypasses.

**Tech Stack:** Node ESM, node:test, Git, GitHub REST via gh.

**Spec:** docs/superpowers/specs/2026-11-16-worktree-lifecycle-design.md

## Global Constraints

28 registered worktrees including primary; issue-owned --no-track allocation from fresh origin/main; unknown evidence preserves; no forced removal, remote deletion, hook bypass, fabricated lifecycle metadata, background scheduler, existing-unit cleanup or publication. Use only this issue-owned worktree. Unattended retirement refuses while complete maintenance coverage is absent. Preserve exact heads, old/new recovery roots and receipts.

## Review Focus

- Git paths containing whitespace, newlines or Unicode must round-trip via NUL porcelain and argv.
- Two concurrent allocations must not take the same last budget slot.
- Forged or incomplete ownership/approval evidence must refuse before mutation.
- Recreated paths or changed refs after plan or interruption must refuse, not be treated as idempotent success.
- Network or lease loss during a long proof must retain the first failure and preserve affected units.

### Task 1: Inventory and CLI boundary

**Files:** Create scripts/worktree-lifecycle.mjs, scripts/worktree-lifecycle/git.mjs, scripts/worktree-lifecycle.test.mjs; modify package.json and scripts/run-tests.mjs.

**Interfaces:** inventory(root) returns repository identity, NUL-parsed registrations and local refs; main(argv) returns versioned status/doctor output and actionable refusals. createLifecycle adapters will consume the same Git helpers.

- [ ] Write real-Git status tests for shared inventory from nested worktrees, full OIDs, locked/detached paths with whitespace/newlines and no destructive side effects; CLI rejects unsupported flags/actions.
- [ ] Run node --test scripts/worktree-lifecycle.test.mjs and observe missing-feature failures.
- [ ] Implement structured status/doctor and safe argv Git helpers; report local/Coven/GitHub enforcement separately and universal raw-Git coverage as false.
- [ ] Run the new tests and the existing status/tombstone tests; wire the test once into the app suite.

### Task 2: Serialized issue-owned start and finish

**Files:** Create scripts/worktree-lifecycle/allocation.mjs, scripts/worktree-lifecycle/github.mjs; extend scripts/worktree-lifecycle.test.mjs.

**Interfaces:** start(options, adapters) returns verified allocation/reuse or explicit partial-state receipt; finish(options, adapters) records exact disposition without granting deletion authority. GitHub adapter reads current account, issue, all comments and scoped ownership evidence; allocation uses the existing local fence under supported writer exclusion.

- [ ] Write failing tests for fresh base/no upstream, exact authorized reuse, incompatible owner/session, 28-slot refusal, exact attributed expiring exceptions, simultaneous last-slot starts and failed creation receipts.
- [ ] Implement start and verified issue receipts with current issue identity and owner rechecks under exclusion; never treat assignments as atomic leases.
- [ ] Write failing tests for finish retained owner/reason/review date, readiness without inferred authorization, absent unit and head drift.
- [ ] Implement exact-unit finish and test both direct API behavior and CLI diagnostics.

### Task 3: Full proof-producing plan

**Files:** Create scripts/worktree-lifecycle/proof.mjs, scripts/worktree-lifecycle/manifest.mjs; extend tests.

**Interfaces:** proveCandidate(context, adapters) supplies complete scoped ownership, GitHub PR/workflow, runtime, local state, recovery and advertised-retention evidence; makePlan returns a digest-bound expiring immutable proposal.

- [ ] Write failing preservation tests for every normative proof class in branch-curator/references/deletion-proof.md, malformed/truncated API pages, protected/symbolic refs, active/unknown ownership and all hidden worktree/index/admin states.
- [ ] Implement each evidence producer, including old/new reflog grammar and current destination proof; refuse inaccessible or incomplete sources with one next action.
- [ ] Write and pass exact manifest binding, expiry, changed-owner/head/path and no-side-effect dry-run tests.

### Task 4: Authorized apply and recoverable local transactions

**Files:** Create scripts/worktree-lifecycle/retirement.mjs, scripts/worktree-lifecycle/journal.mjs; extend tests.

**Interfaces:** apply(plan, authorization, adapters) obtains the supported lease, freshly proves each transaction, invokes production strict guard, non-forced removal and exact-OID branch deletion, journals and verifies postconditions. Direct CLI approval is an exact-manifest terminal challenge; agent execution requires a trusted returned user receipt, otherwise refuses with the direct-maintainer command.

- [ ] Write failing real-Git tests using a bare retention remote for actual eligible removal and preserved uncertain fixtures, including squash head retention, complete recovery roots and production strict guard execution.
- [ ] Implement fresh proof before each independent mutation; heartbeat leases and hold them through postconditions; verify protected refs and retained roots after every transaction.
- [ ] Write and pass interruption, partial removal, compare-delete failure, recreated path/ref, credential/lease loss and verified-idempotency cases; do not allow caller JSON or GitHub prose to grant authorization.

### Task 5: Workflow integration, demonstration and review

**Files:** Modify docs/workflows/github-work-tracking.md, .agents/skills/branch-curator/SKILL.md, .agents/skills/branch-to-merge/SKILL.md, scripts/worktree-status.mjs and its tests; add bounded coding verification/completion entry point to package.json.

**Interfaces:** supported start and completion use wt:lifecycle; wt:prune points to guarded plan, never raw unlock/remove; doctor accurately lists every integration and bypass boundary.

- [ ] Write failing integration tests invoking start, coding verification/completion, finish, plan and actual fixture apply; assert all counts/ref/path/retention invariants and preserved fixtures.
- [ ] Integrate the CLI with canonical coding/merge workflows and existing hook contracts without network inventories on ordinary lint/test runs.
- [ ] Run lifecycle and affected maintenance, strict-guard, hygiene, status, hook and work-tracking tests, tests-wired check and publication prose preflight; record exact receipts.
- [ ] Request a fresh whole-change review, resolve material findings with regression tests, and audit every approved requirement against authoritative evidence.
- [ ] Prepare tested reviewable delivery and retained worktree disposition. Seek only separately required final publication authority; never mark the goal complete on a partial milestone.
