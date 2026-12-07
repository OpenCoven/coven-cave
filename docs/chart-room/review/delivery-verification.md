# Chart Room delivery verification

The delivery branch is `feat/issue-6720-chart-room-delivery` in `/Users/buns/Documents/GitHub/OpenCoven/coven-cave/.worktrees/issue-6720-chart-room-delivery`. The delivery worktree returned empty output for `git status --short` after the last push. GitHub reported valid signatures for `a862d2bf6d`, `5d69401587`, `f9d58ef3b3`, `f888c045d6`, `e2fe0986b2`, `db43bd7b7a` `d7195403e1`, `ab96a1cada`, `a9c1f69e71` and `5a929755fa`. [PR #6721](https://github.com/OpenCoven/coven-cave/pull/6721)

Signed integration commit `3c1406105` reconciles the shared graph traversal helpers with Chart Room readiness. After integrating main, TypeScript, 66 graph and orchestration tests, and both iPhone WebKit stats journeys passed locally. [Integration checks](https://github.com/OpenCoven/coven-cave/actions/runs/47788995667)

## Five-step walkthrough

1. Open the [local Chart Room](http://127.0.0.1:3252/?mode=surface:navigator-chart-room) and select a project with recorded Board history.
2. Select Graph, inspect a task, and follow an incoming dependency. Use the relationship list for keyboard navigation.
3. Expand the briefing on a task that needs attention. Open its Board record and inspect its approval dependency, recorder and next step.
4. Choose Replay and seek across a recorded change. Inspect the affected task and compare its evidence on either side of the change.
5. Seek to the last frame, return to live, and compare the task with its current Board record. A project without captured history shows its coverage limit.

## Verification

The production build, TypeScript and lint passed. The local app suite passed all 1,549 files in one run and the API suite passed all 640 files. Fourteen Chart Room browser tests passed on the production build. The project-stats and keyboard lens tests also passed on desktop and a 390-pixel touch viewport after their fixtures were updated for the current UI. On the signed keyboard and touch revision, Playwright’s iPhone 13 WebKit project also passed both the keyboard dialog/backdrop journey and a separate touchscreen tap journey against the development server.

The fixture suite exercised graph and replay behavior. The scratch Board recording persisted across reloads and the final replay frame matched the live scratch Board endpoint for seven tasks. The recording used synthetic data and fixture onboarding. User-owned Board activity was outside this verification. The synthetic 300-task, 587-edge graph rendered in 871 ms, Fit took 72 ms, and ten replay seeks took 24–55 ms in the recorded benchmark. [Measurement and scratch-state evidence](../data-contract.md)

[Before](../evidence/baseline-desktop.png) · [Live graph after polish](../evidence/live-room-1440-dark-v4.png) · [Replay after polish](../evidence/replay-1440-dark-v4.png) · [Phone replay](../evidence/replay-390-light-v4.png)

Astra accepted 3a, 3b, 3d and 3e. Item 3c is deferred pending Val’s decision on receiver-authenticated handoff evidence. Lucian approved the earlier reviewed candidate. The subsequent v4 polish packet is prepared, not sent. [Handoff contract proposal](../handoff-receipts.md) · [Lucian v4 packet](lucian-packet-v4.md)

PR #6721 merged at `846202c9307fceafbb9fdf5eb1dbd963ac35ba40`. Git ancestry verification against fetched main passed. The delivery worktree was clean after merge.
