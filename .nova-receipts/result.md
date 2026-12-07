# Issue #6567 local implementation receipt

Status: implemented and locally verified; uncommitted and unpublished. Cody is the only writer in this worktree. No commit, push, PR, issue comment, merge, release, or worktree retirement was performed.

Marker: `NOVA-CODY-READ-PROPOSAL-20261122` was written immediately to `.nova-receipts/6567.txt`. The root was printed and a create/remove probe at `.nova-receipts/.write-probe` passed.

Worktree: `/Users/buns/Documents/GitHub/OpenCoven/coven-cave/.worktrees/issue-6567-read-proposals`. Branch: `fix/issue-6567-read-proposals`. Base and unchanged HEAD: `ab0235a5db10ca64ecd6fd71e21164e6802383f9`. Local `origin/main` and live remote `refs/heads/main` matched this SHA at verification preflight. `pnpm wt:status` reported 47 registered worktrees; no other worktree was changed.

Continuity: same-work, scoped to the explicit GitHub issue and this authorized worktree. Issue #6567 was open with no comments and its body recorded Val's one-worktree budget exception and Cody's implementation ownership. No private execution source was queried. The current user explicitly authorized this exact worktree and sole-writer implementation. Publication was prohibited, so tracking metadata was left untouched.

Changes:

- `src/app/api/grant-proposals/route.ts`: validate an explicitly supplied access value as exactly `read` or `write`, return 400 before storage for invalid values, and forward valid access to `createGrantProposal`. Omitted access still follows the existing Write default. Existing local-origin, Supreme, self-grant, private-state, and human approval gates remain in place.
- `src/components/familiar-studio-projects-tab.tsx`: pending request, Accept/Reject accessible names, undo-window copy and accessible name, and history identify the target familiar, project and actual access. Read renders “Grant Sage Read access to research-fixture”; Write uses the corresponding wording. Labels use the store's shared `normalizeAccessLevel`, including omitted stored access as Write.
- `src/app/api/chat/send/route-read-project-admission.integration.test.ts`: extend the real-route recording-harness test to create Read/Write proposals, reject eight invalid explicit values without any persisted byte change, preserve omitted requests and legacy stored records, exercise approval guards and private-state refusal, accept, undo, re-accept, finalize, and verify Explore/Build launch admission on isolated projects.
- `src/components/familiar-studio-projects-tab-private-state.behavior.test.tsx`: render the actual component for Read, Write and omitted stored access across pending, accepting, accepted and rejected states, asserting visible text and accessible names; retain the existing two private-state component tests.

Before-fix evidence: `route-before.log` fails with `explicit Read must survive proposal creation`, actual `write`, expected `read`. `component-before.log` has 3 failing proposal rendering cases and 2 passing existing cases; the rendered row omitted the familiar name and level. These failures were observed before production edits.

## Final verification

Unless otherwise shown below, commands used `COVEN_HOME=/private/tmp/cody-6567-verification/coven COVEN_CAVE_HOME=/private/tmp/cody-6567-verification/cave`. The recording-harness test creates its own fresh scratch homes and project roots; its exact final paths and launch metadata are in `route-after.log`. No deletion, movement, or pruning under `~/.coven` occurred.

| Exact command after environment prefix | Result | Output |
| --- | --- | --- |
| `node --experimental-strip-types --import ./scripts/test-alias-register.mjs src/app/api/chat/send/route-read-project-admission.integration.test.ts` | PASS, exit 0 | `route-after.log` |
| `pnpm exec vitest run src/components/familiar-studio-projects-tab-private-state.behavior.test.tsx` | PASS, 5 tests, exit 0 | `component-after.log` |
| `node --experimental-strip-types --import ./scripts/test-alias-register.mjs src/lib/cave-private-state-grants.test.ts` | PASS, exit 0 | `private-state.log` |
| `node --experimental-strip-types --import ./scripts/test-alias-register.mjs src/app/api/project-permission-routes.test.ts` | PASS, exit 0 | `route-guards.log` |
| `node --experimental-strip-types --import ./scripts/test-alias-register.mjs src/components/familiar-studio-projects-tab.test.ts` | PASS, exit 0 | `component-contract.log` |
| `env -u COVEN_CAVE_HOME COVEN_HOME=/private/tmp/cody-6567-store-default/coven node --experimental-strip-types --import ./scripts/test-alias-register.mjs src/lib/project-permissions.test.ts` (no outer environment prefix) | PASS, exit 0 | `store-default-home.log` |
| `pnpm typecheck` | PASS, exit 0 | `typecheck.log` |
| `pnpm exec eslint src/app/api/grant-proposals/route.ts src/components/familiar-studio-projects-tab.tsx src/components/familiar-studio-projects-tab-private-state.behavior.test.tsx src/app/api/chat/send/route-read-project-admission.integration.test.ts --max-warnings=0` | PASS, exit 0 | `eslint.log` |
| `pnpm codemod:design:check` | PASS, no file drift | `design.log` |
| `pnpm check:tokens:defined` | PASS within existing baseline | `design.log` |
| `pnpm check:test-clocks` | PASS | `design.log` |
| `pnpm check:tests-wired` | PASS, all 2278 test files wired | `test-wiring.log` |
| `git diff --check` | PASS | `diff-check.log` |

Fresh recording-harness result:

```text
#6567 recording fixture: /var/folders/5b/njd1qhwx4h97r9lvy_wpf5lc0000gn/T/cave-route-read-admit-pkoKBZ
[{"cwd":"/private/var/folders/5b/njd1qhwx4h97r9lvy_wpf5lc0000gn/T/cave-route-read-admit-pkoKBZ/read-project","argv":["run","codex","--stream-json","--permission","read-only","--add-dir","/private/var/folders/5b/njd1qhwx4h97r9lvy_wpf5lc0000gn/T/cave-route-read-admit-pkoKBZ/write-project","--familiar","sage"]},{"cwd":"/private/var/folders/5b/njd1qhwx4h97r9lvy_wpf5lc0000gn/T/cave-route-read-admit-pkoKBZ/write-project","argv":["run","codex","--stream-json","--familiar","sage"]}]
#6567: Read/Write creation, invalid no-persist, omitted request/stored legacy, approval guards, undo, finalization: ok
#6567: Explore launches=1; Read Build additional launches=0; Write Build total launches=2
route-read-project-admission.integration.test.ts: ok
```

Test setup notes: offline dependency restoration lacked a cached package; `pnpm install --frozen-lockfile` completed successfully without lockfile changes. Early test setup needed a loopback Host header and a timer-only window stub; both were corrected. The existing store test's production reconciliation fixture changes COVEN_HOME internally and assumes COVEN_CAVE_HOME is unset; forced COVEN_CAVE_HOME runs failed at line 527 (`store.log`, `store-isolated.log`). The final passing invocation unsets only that override, so effective Cave home follows each scratch COVEN_HOME, including the fixture's internal temporary home. No production fix or test expectation was weakened to address that invocation mismatch.

Remaining limitations: verification invokes real route handlers and renders the real component with mocked fetch and shared UI stubs; it does not prove browser layout, keyboard/screen-reader behavior, native installed-app behavior, or a live provider run. The harness is a synthetic recorder and finalization advances the test Date clock instead of waiting in real time. The complete application/API suites and production build were not run. Local verification is not CI, publication, merge, release, or human acceptance. The worktree is intentionally retained for Nova/Val to review.

## Exact final Git status

```text
 M src/app/api/chat/send/route-read-project-admission.integration.test.ts
 M src/app/api/grant-proposals/route.ts
 M src/components/familiar-studio-projects-tab-private-state.behavior.test.tsx
 M src/components/familiar-studio-projects-tab.tsx
?? .nova-receipts/
```

Only the four scoped tracked files above changed; `.nova-receipts/` contains the requested marker, result and local verification logs. No unrelated tracked changes were introduced.
