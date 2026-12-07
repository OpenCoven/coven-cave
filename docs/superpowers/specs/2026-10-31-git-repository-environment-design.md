# Git repository environment repair for #6303

Status: proposed for review; no implementation approval, commit, push or merge authority inferred. This is a bounded environment and target-selection repair within #6303, not completion of its process/socket audit.

## Problem and evidence

Owned exact-source tests demonstrate five conditional failures under injected GIT_DIR/GIT_WORK_TREE: the repository lock key selects B for A, paused-operation detection misses A or reports B’s marker, and both root resolvers successfully select separately allowed B for a request for A. The five helper tests have two passing controls and three failing assertions; the six resolver tests have four passing controls and two failing assertions. The resolvers still refuse a disallowed B with 403. No application mutation or real-user configuration was exercised. Evidence is retained in `../evidence/2026-10-31-git-context-counterexamples.json` and `../evidence/2026-10-31-git-root-context-counterexamples.json`.

Root resolution, lock keys and preflight queries cannot be fixed independently of their mutation helpers. The changes route, checkpoint restore, commit/rollback and worktree provisioning use different environment builders. Several intentionally supply GIT_INDEX_FILE for an owned private index. Removing that explicit override would change which index a commit or restore uses.

## Approaches and recommendation

Recommended, pending user approval: use one pure environment policy in the existing `src/lib/child-spawn-env.ts` foundation for these repository-targeted Git operations. Remove inherited repository routing controls from a fresh child dictionary, preserve the existing secret scrubber, then add explicitly permitted operation overrides. Keep all existing process execution helpers; introduce no runner. Also refuse a resolved top-level that does not contain the requested canonical directory, even if both paths are separately allowed.

Alternative: refuse every operation whenever any inherited repository routing control is present. This avoids silently discarding a caller’s routing intent but can make Cave unusable when launched from a Git hook or other Git-managed process. It still needs the same coordinated call-site coverage and explicit private-index support.

A query-only environment change and a blanket removal of every GIT_* variable are unsuitable: the first leaves mutations with another context, and the second drops unrelated authentication, identity and compatibility inputs without establishing the intended operation policy.

These are proposals, not a user-selected approach. The policy decisions below describe the recommended version so that approval covers a concrete result.

## Proposed environment contract

Build a fresh null-prototype dictionary from own string-valued source entries without mutating the source or process.env. Apply the existing sidecar secret scrubber. This repair does not assert that all remaining environment entries are safe for arbitrary subprocesses.

Discard inherited GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_INDEX_FILE, GIT_OBJECT_DIRECTORY, GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_IMPLICIT_WORK_TREE, GIT_GRAFT_FILE, GIT_NAMESPACE, GIT_PREFIX, GIT_SHALLOW_FILE, GIT_REPLACE_REF_BASE, GIT_NO_REPLACE_OBJECTS, GIT_CEILING_DIRECTORIES and GIT_DISCOVERY_ACROSS_FILESYSTEM. These entries either route repository storage/discovery or change the repository view; an ambient private index is deliberately not an operation override. POSIX matching remains case-sensitive. Windows matching removes all case aliases of these keys before any later merge can hide one.

Refuse inherited GIT_CONFIG, GIT_CONFIG_PARAMETERS, GIT_CONFIG_COUNT and indexed GIT_CONFIG_KEY_n/GIT_CONFIG_VALUE_n transport rather than silently changing arbitrary command configuration. Configuration transport can contain both repository redirects and credential/trust policy, so this bounded repair must not parse, reinterpret or selectively weaken it. Refusal is before child launch and must surface as an ordinary operation refusal, never as permission to take a weaker mutation path. This is a proposed compatibility change requiring review.

Preserve ordinary HOME/USERPROFILE, XDG_CONFIG_HOME, GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM, GIT_CONFIG_NOSYSTEM, SSH/credential transport and existing author/committer inputs subject to the pre-existing secret scrubber. Do not read, rewrite or copy real configuration or credential stores during verification. Preserving these inputs is not a guarantee against user-configured repository redirection; the target-membership checks below provide an additional refusal guard.

Only two explicit operation override keys are needed by the inspected call sites: GIT_INDEX_FILE and GIT_TERMINAL_PROMPT. Accept an explicit index only as the existing internally generated nonempty absolute path without NUL; do not newly accept a request-body environment dictionary. Preserve spaces and Unicode. Do not open, create, delete or canonicalize that index in the pure policy. Accept explicit prompt control only as the existing value `0`. Reject unsupported override keys or conflicting Windows aliases. The explicit index is merged after ambient routing removal. Caller provenance and file identity remain separately reviewable; string admission is not ownership proof.

## Call-site coverage

Apply the policy to `repository-lock-key.ts`, `git-operation-in-progress.ts`, the changes route’s Git-only helpers and direct Git execution, all four checkpoint-restore Git boundaries (`git`, `gitWithInput`, `gitToFile` and `hashText`), commit-rollback’s private Git helper, and issue-worktree-provision’s Git helper after its existing async tool environment is recovered. Keep the GitHub CLI environment path separate. Trace the existing `gitLong` to `gitWithHooks` boundary so that its already composed private-index environment is passed unchanged; do not re-sanitize it as ambient input and delete its intentional index.

The existing runner arguments, cwd, timers, output caps, stdio and cleanup behavior remain under their present contracts. This is an environment repair, not evidence that those other dimensions are qualified. Preserve original operations, hook behavior and permission refusals. A policy refusal must stop a mutator before it starts; review catch/fallback paths explicitly for a weaker alternate mutation.

After root resolution, retain the existing allow-list recheck and require the canonical requested directory to equal or lie below the canonical returned top-level using the existing platform-aware path conventions. Retain legitimate nested-project and linked-worktree support. For lock-key lookup, an unrelated returned top-level must never become the lock key; preserve the existing documented fallback without claiming it proves a Git operation can proceed.

## Failing-first verification

Retain the original first-failure outputs. Promote the owned exact-source counterexamples into canonical tests that run no application mutations, Git commits, worktree allocations, remote commands, hooks, Vault discovery or real-user configuration. All five wrong-repository assertions must pass after repair. The four clean-context controls must keep their behavior. The two injected-routing/disallowed-B controls intentionally change from 403 to successful selection of A once routing is removed; retain their original 403 outputs as pre-repair evidence. Add separate controls that force an actually disallowed returned top-level and still require 403. The existing eleven cases therefore remain individually accounted for rather than being replaced with policy-only mocks.

Add pure controlled cases for each stripped routing key, Windows case aliases, source immutability, null-prototype output, inherited prototype exclusion, explicit private-index preservation, ambient-index removal, invalid/unsupported override refusal, configuration-transport refusal and retained non-routing environment inputs. Verify Unicode/space index and repository paths. Use captured subprocess dictionaries to confirm every scoped query/mutation helper uses the policy without actually invoking its mutator. Include an explicit gitLong/gitWithHooks private-index handoff regression.

Run relevant canonical environment tests, the bounded owned metadata cases, typecheck, scoped lint and inventory check. Refresh affected inventory bindings without promoting any runtime dimension solely because these tests pass. Retain exact first failures, commands, skips and platform scope. Controlled Windows dictionaries do not establish native Windows execution. Do not run the older broad Git suites that perform commits, merges or worktree allocation without separate test-scope review.

## Remaining limits and delivery

A consistent routing policy is not an immutable operation-wide environment snapshot, executable identity proof, filesystem race defense, complete hook containment, cancellation guarantee or hard timeout. Root-membership checks do not freeze a repository’s identity through later mutations. Any newly discovered configuration path that defeats the selected target must remain a failing case rather than an acceptance exception. Windows connected-pipe owner/ACL execution and all other original #6303 requirements remain separate and incomplete.

No commit, push, merge, release, daemon modification, real-user state modification or worktree retirement is included. Save the reviewed design and subsequent plan locally in the existing recovery unit; a future authorized PR is needed before either document resolves on main.

## References

Git’s repository environment documentation describes GIT_DIR, GIT_WORK_TREE, alternate indexes and discovery controls: https://git-scm.com/docs/git . Git’s hook documentation advises clearing repository-local environment when addressing another repository: https://git-scm.com/docs/githooks . These references explain the risk; the proposed static key policy and its local coverage still require tests and review.

## Builder review

The required independent builder check identified the omitted hashText boundary and conflicting post-repair expectations for the two injected-routing/disallowed-B cases. Both are resolved above from current source and the selected recommendation; no user choice was inferred. The review is design clarification, not implementation or approval.
