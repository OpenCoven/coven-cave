# Frozen — closed to new files

New design and plan documents go in [`../superpowers/specs`](../superpowers/specs)
and [`../superpowers/plans`](../superpowers/plans). Nothing new belongs here.

The 55 files already in this directory **stay where they are**, permanently.
They are not scheduled for migration and should not be moved.

### Three files arrived after the freeze

The freeze landed on 2026-08-14 (#4607). Three files were added afterwards
anyway, and they stay for the same path-stability reason:

- [`2026-08-20-cave-sidecar-lock-spec.md`](2026-08-20-cave-sidecar-lock-spec.md), cited by `scripts/sidecar-lock.mjs`
- [`2026-08-31-familiar-presence-design.md`](2026-08-31-familiar-presence-design.md), cited by a `superpowers/specs` design
- [`2026-09-04-ios-project-workspaces-direction.md`](2026-09-04-ios-project-workspaces-direction.md)

That makes 58 documents plus this README. `scripts/docs-index.test.mjs` now
fails on a 59th, so the next new file goes to `superpowers/` instead.

## Why frozen rather than migrated

Older work records cite these files **by path**. `cave-ltl38.6` ("Connect
conversation checkpoints to exact code evidence") carried a structured `Spec:`
field pointing at
[`2026-07-03-unified-chat-code-workspace-design.md`](2026-07-03-unified-chat-code-workspace-design.md),
and resuming that work cites the same path.

Fifteen more of these files are cited by completed work, where the path is the
provenance trail for work that already shipped. Moving them severs that trail
for no benefit: the two stores hold **disjoint** content — no document is in
both — so there is nothing here to deduplicate. One design here,
[`2026-07-24-research-final-artifacts-design.md`](2026-07-24-research-final-artifacts-design.md),
has its plan in `superpowers/plans` under the same slug. A migration would buy
tidiness and cost correctness.

## What changed, and when

This directory is the earlier convention: design and plan documents interleaved
in one flat tree, 28 `*-design.md` beside 22 `*-plan.md` at the freeze (29 designs
now, with the post-freeze familiar-presence design). The `superpowers/`
store that replaced it separates the two — `specs/` holds the design, `plans/`
holds the implementation plan derived from it — and states that contract in
[its README](../superpowers/README.md). GitHub issues cite `superpowers/` for
approved designs; nothing in `AGENTS.md`, `CLAUDE.md`, or `CONTRIBUTING.md`
mentions this directory at all.

The two ran in parallel from 2026-06-30 to 2026-08-06. That overlap is why the
boundary needed writing down.

## Three files here are not point-in-time records

These are standing contracts with no date in the name, and they do not expire
the way a dated spec does:

- [`double-blind-eval.md`](double-blind-eval.md)
- [`ios-new-chat-project-contract.md`](ios-new-chat-project-contract.md)
- [`research-generations-media-contract-v2.md`](research-generations-media-contract-v2.md)

They stay here for the same path-stability reason as everything else. Read them
as current unless the contract they describe has been superseded in code.

Two have been. `double-blind-eval.md`'s implementation was removed in #3902.
`research-generations-media-contract-v2.md` is split: the runner, storage and
ffmpeg verification moved to the OpenCoven/research package (#6025), and
`pnpm test:research-media:ffmpeg` is no longer a Cave script, but the record
types and validators it specifies still live in Cave at
`src/lib/research-generations.ts`. `ios-new-chat-project-contract.md` describes
Cave code in full.

## Dispositions

What happened to each document here, **as of 2026-12-09** (`main` at `aa691fe7d`, #6752). The terms are defined in the [superpowers ledger](../superpowers/DISPOSITIONS.md), which covers the store that replaced this one. `scripts/docs-index.test.mjs` requires a row for every file in this directory.

58 documents: 52 shipped, 1 partly shipped, 2 superseded, 3 not built.

| Document | Disposition | Evidence | Note |
|---|---|---|---|
| [`2026-06-08-reader-visual-polish-design`](2026-06-08-reader-visual-polish-design.md) | Shipped | #230 (3db4b73f6); `src/styles/library.css` deleted by #2401 | Lora, 820px and airy padding merged the same day; the reader stylesheet was later deleted, so no library-reader selector remains in src. |
| [`2026-06-08-reader-visual-polish-plan`](2026-06-08-reader-visual-polish-plan.md) | Shipped | #230 (3db4b73f6); `src/styles/library.css` deleted by #2401 | Seven CSS edits landed in #230; the only file it modifies no longer exists. |
| [`2026-06-28-cave-native-eval-templates-design`](2026-06-28-cave-native-eval-templates-design.md) | Shipped | #2049; removed by #2401; `src/components/evals-removal.test.ts` | Catalog shipped in `src/lib/evals/eval-templates.ts`; the whole Evals surface was removed six days later and a test pins its absence. |
| [`2026-06-28-cave-native-eval-templates-plan`](2026-06-28-cave-native-eval-templates-plan.md) | Shipped | #2049; removed by #2401; `src/components/evals-removal.test.ts` | Same delivery as its design; every file it modifies was deleted with the Evals surface. |
| [`2026-06-28-confidence-scoring-best-practices-sage`](2026-06-28-confidence-scoring-best-practices-sage.md) | Superseded | #2047 (report); #3332 retired ResponseConfidence; #5676 `src/lib/familiar-outcomes.ts` | Research report, not a plan; the per-response event model it advised was retired and its in-chat band label never built; calibration arrived differently. |
| [`2026-06-28-dashboard-worldclass-design`](2026-06-28-dashboard-worldclass-design.md) | Shipped | #2098; `src/lib/dashboard-analytics.ts` | Charts, mini-profiles and polling shipped; dashboard-cockpit.tsx was replaced by the bento dashboard (#3435) while the analytics module survives. |
| [`2026-06-28-eval-loop-control-plane-design`](2026-06-28-eval-loop-control-plane-design.md) | Shipped | #1999; removed by #2401; `src/components/evals-removal.test.ts` | Cave run-lock proxy and Eval Loops surface shipped then were removed; the daemon half targets OpenCoven/coven and was not checked here. |
| [`2026-06-28-eval-loop-control-plane-plan`](2026-06-28-eval-loop-control-plane-plan.md) | Shipped | #1999; removed by #2401; `src/components/evals-removal.test.ts` | Cave tasks landed in #1999 and were deleted by #2401; tasks 1-2 modify OpenCoven/coven, outside this checkout. |
| [`2026-06-28-evals-analysis-grade-design`](2026-06-28-evals-analysis-grade-design.md) | Shipped | #2094; removed by #2401; `src/components/ui/charts/trend-chart.tsx` | Insights and Compare shipped then Evals was removed; its chart primitives survive, rebuilt on Recharts by #6737 (the banner cites issue #6733). |
| [`2026-06-28-grouped-eval-stale-state-design`](2026-06-28-grouped-eval-stale-state-design.md) | Shipped | #2020; removed by #2401; `src/components/evals-removal.test.ts` | Thread eval snapshots, groups and manual queue shipped; all of it was deleted with the Evals surface; Phase 3 automation never followed. |
| [`2026-06-28-grouped-eval-stale-state-plan`](2026-06-28-grouped-eval-stale-state-plan.md) | Shipped | #2020; removed by #2401; `src/components/evals-removal.test.ts` | Same delivery as its design; `src/app/api/evals` and `src/lib/evals` no longer exist. |
| [`2026-06-28-response-confidence-events-design`](2026-06-28-response-confidence-events-design.md) | Shipped | #2008; removed by #2401 and #3332 (cave-7ku5); `src/components/familiar-analytics-view.test.ts` | Event model, route and analytics section shipped; the eval-loop half left with Evals and the analytics section was retired in #3332. |
| [`2026-06-28-response-confidence-events-plan`](2026-06-28-response-confidence-events-plan.md) | Shipped | #2008; removed by #2401 and #3332 (cave-7ku5); `src/components/familiar-analytics-view.test.ts` | Same delivery as its design; no ResponseConfidence symbol remains in src outside removal assertions. |
| [`2026-06-28-unified-evals-analysis-design`](2026-06-28-unified-evals-analysis-design.md) | Shipped | #2031; removed by #2401; `src/components/evals-removal.test.ts` | Evals and Eval Loops were merged into one surface, which was removed a week later. |
| [`2026-06-28-unified-evals-analysis-plan`](2026-06-28-unified-evals-analysis-plan.md) | Shipped | #2031; removed by #2401; `src/components/evals-removal.test.ts` | Same delivery as its design; EvalsView and the evals workspace mode are pinned absent. |
| [`2026-06-29-coven-channels-docs-alignment-plan`](2026-06-29-coven-channels-docs-alignment-plan.md) | Not built | `docs/channels`/ absent in every ref (git log --all -- `docs/channels` is empty); plan itself landed via #2111 | Neither `docs/channels/opencoven-channels.md` nor discord.md was ever created; no issue title tracks it; later Comms Operations was retired (#5412). |
| [`2026-06-29-telegram-channel-migration-plan`](2026-06-29-telegram-channel-migration-plan.md) | Not built | `docs/channels/telegram.md` absent; no Channel Connections string in src; @opencoven/channels never in package.json | Cave-side phases 2 and 4 never landed; phases 1 and 5 target OpenCoven/coven and cannot be checked from this checkout. |
| [`2026-06-30-codex-code-surface-design`](2026-06-30-codex-code-surface-design.md) | Shipped | #2162, #2167, #2171; `src/components/code-view.tsx` | All three PRs merged the same day; code-sidebar.tsx was later replaced by WorkspaceSidebar (#2384) and session-pins.ts removed (#3902). |
| [`2026-06-30-codex-code-surface-plan`](2026-06-30-codex-code-surface-plan.md) | Shipped | #2162, #2167, #2171; `src/components/code-view.tsx` | Same delivery as its design; the PR1 files it creates (session-pins, use-session-pins) no longer exist. |
| [`2026-07-03-chat-sidebar-recency-grouping-design`](2026-07-03-chat-sidebar-recency-grouping-design.md) | Shipped | #2310; `src/lib/chat-recency.ts` | Recent view now renders from workspace-sidebar.tsx; chat-sidebar.tsx was merged into it by #2384. |
| [`2026-07-03-chat-sidebar-recency-grouping-plan`](2026-07-03-chat-sidebar-recency-grouping-plan.md) | Shipped | #2310; `src/lib/chat-recency.ts` deriveChatRecencyBuckets | Same delivery as its design; the component it modifies was folded into workspace-sidebar.tsx. |
| [`2026-07-03-ios-ipad-mac-onboarding-design`](2026-07-03-ios-ipad-mac-onboarding-design.md) | Shipped | #2317 (Part A), #2320 (Part B); `apps/ios/CovenCave/CovenCave/Networking/CaveInvite.swift` | Adaptive layouts and token pairing both merged the day the design was written. |
| [`2026-07-03-ios-ipad-mac-onboarding-plan`](2026-07-03-ios-ipad-mac-onboarding-plan.md) | Shipped | #2317 (Part A), #2320 (Part B); `apps/ios/CovenCave/CovenCave/Views/ReadableWidth.swift` sidebarColumn | Same delivery as its design, one PR per part. |
| [`2026-07-03-shell-left-panels-px-widths-design`](2026-07-03-shell-left-panels-px-widths-design.md) | Shipped | #2299; `src/components/shell-left-panels-fit.test.ts` | Pixel panels merged the day it was written; widths were retuned since (188px, #6010) and the layout key is now v3. |
| [`2026-07-03-shell-left-panels-px-widths-plan`](2026-07-03-shell-left-panels-px-widths-plan.md) | Shipped | #2299; `src/components/shell-left-panels-fit.test.ts` | Same delivery as its design; the v2 key it introduces has since been bumped to cave.shell.widths.v3. |
| [`2026-07-03-sidebar-version-line-design`](2026-07-03-sidebar-version-line-design.md) | Shipped | #2312; removed by #6546; `src/components/sidebar-footer.test.ts` | Version line shipped, was linked to About (#4013), then removed; a test now asserts the sidebar omits it. |
| [`2026-07-03-sidebar-version-line-plan`](2026-07-03-sidebar-version-line-plan.md) | Shipped | #2312; removed by #6546; `src/components/sidebar-footer.test.ts` | Same delivery as its design; no sidebar-version class remains in src. |
| [`2026-07-03-unified-chat-code-workspace-design`](2026-07-03-unified-chat-code-workspace-design.md) | Shipped | #2359, #2374, #2375, #2384, #2387; `src/lib/code-rail.ts` | All five PRs of the arc merged within two days; the README's cave-ltl38.6 citation matches no issue title or commit. |
| [`2026-07-03-unified-chat-code-workspace-plan`](2026-07-03-unified-chat-code-workspace-plan.md) | Shipped | #2359, #2374, #2375, #2384, #2387; `src/components/workspace-rail.tsx` | Same delivery as its design: PR 1 to PR 5 each merged under a matching title. |
| [`2026-07-03-unified-project-picker-design`](2026-07-03-unified-project-picker-design.md) | Shipped | #2307; `src/components/project-picker.tsx` | Shared picker and add-project flow merged the day the design was written. |
| [`2026-07-03-unified-project-picker-plan`](2026-07-03-unified-project-picker-plan.md) | Shipped | #2307; `src/components/project-picker.tsx` useAddProjectFlow | Same delivery as its design; comux-view.tsx, which Task 1 modifies, no longer exists. |
| [`2026-07-06-home-worldclass-design`](2026-07-06-home-worldclass-design.md) | Shipped | #2540; `src/lib/home-greeting.ts` | Greeting survives in chat-empty-state.tsx; the hearth halo was retired (#3690) and home-composer.tsx no longer exists. |
| [`2026-07-12-onboarding-funnel-polish-design`](2026-07-12-onboarding-funnel-polish-design.md) | Shipped | #3040 (cave-uvv7); `src/lib/summon-events.ts` requestSummonFamiliar | That branch merged on 2026-07-13; the status wording is stale but not false. |
| [`2026-07-12-research-mission-desk-design`](2026-07-12-research-mission-desk-design.md) | Shipped | #3046 (cave-iob1); `src/lib/research-missions.ts` | Mission desk shipped; runner and artifact-contract modules later left Cave with the Research package extraction (#6025). |
| [`2026-07-12-research-mission-desk-plan`](2026-07-12-research-mission-desk-plan.md) | Shipped | #3046 (cave-iob1); `src/lib/server/research-mission-store.ts` | Same delivery as its design; research-mission-runner.ts and research-artifact-contract.ts now live in OpenCoven/research. |
| [`2026-07-14-chat-github-capability-map`](2026-07-14-chat-github-capability-map.md) | Shipped | #3166, #3167, #3170, #3173, #3175, #3178, #3183; re-audit #3185; `src/lib/stage-model.ts` | Discover-phase audit whose own postscript records the closure; every wave PR it lists is merged. |
| [`2026-07-21-ios-ultra-snappy-performance-design`](2026-07-21-ios-ultra-snappy-performance-design.md) | Shipped | #3623 (cave-9om1); `apps/ios/CovenCave/CovenCave/Performance/CavePerformance.swift` | Every file in the plan's map exists, including `docs/performance/ios-performance-audit.md`. |
| [`2026-07-21-ios-ultra-snappy-performance-plan`](2026-07-21-ios-ultra-snappy-performance-plan.md) | Shipped | #3623 (tasks 1-6); 7c803159c closeout merge; `apps/ios/CovenCave/CovenCaveTests/MarkdownRenderSignatureTests.swift` | Tasks 7-8 arrived through the cave-9om1 closeout branch merge rather than a PR-numbered squash. |
| [`2026-07-22-chat-footer-split-context-chips-design`](2026-07-22-chat-footer-split-context-chips-design.md) | Shipped | #3696 (cave-g21f); `src/components/composer-context-pill.tsx` ComposerContextChips | Split chips merged the day of the design. |
| [`2026-07-22-chat-footer-split-context-chips-plan`](2026-07-22-chat-footer-split-context-chips-plan.md) | Shipped | #3696 (cave-g21f); `src/components/chat-composer-footer-band.test.ts` | Same delivery as its design. |
| [`2026-07-23-code-coding-familiar-room-design`](2026-07-23-code-coding-familiar-room-design.md) | Shipped | #3741 (cave-cc5r); `src/components/role-surfaces/code-room.tsx` | Code room and Type picker shipped; the type table was trimmed by #3799, which the doc's own amendment banner records. |
| [`2026-07-24-familiar-type-multiselect-design`](2026-07-24-familiar-type-multiselect-design.md) | Shipped | #3816; `src/lib/familiar-types.ts` parseFamiliarTypeIds | Comma-encoded multiselect merged the day of the design. |
| [`2026-07-24-research-final-artifacts-design`](2026-07-24-research-final-artifacts-design.md) | Shipped | #3786; plan at `docs/superpowers/plans/2026-07-24-research-final-artifacts.md` | Shipped; all three src paths it names left Cave with the Research extraction (#6025); its plan sits in the other store. |
| [`2026-07-24-runtime-tool-adapter-design`](2026-07-24-runtime-tool-adapter-design.md) | Shipped | #3867; `src/lib/runtime-tool-adapter.ts` | Adapter seam and Copilot decoder merged two days after the design. |
| [`2026-07-25-openclaw-gateway-dispatch-plan`](2026-07-25-openclaw-gateway-dispatch-plan.md) | Shipped | #3905, #4974, #5216; issues #3865, #3847, #4893 closed completed; `src/lib/server/openclaw-device-credentials.ts` | Its Delivery section says the Cave slices are implemented; the remaining deployment slice belongs to OpenCoven/coven-runtimes; #4892 closed not planned. |
| [`2026-07-26-dynamic-claude-opus-5-design`](2026-07-26-dynamic-claude-opus-5-design.md) | Shipped | #3954; `src/lib/claude-models.ts` CLAUDE_OPUS_5_CAVE_ID | Its plan sits in a third location, `docs/plans/2026-07-26-dynamic-claude-opus-5.md`; Opus 5.5 followed in #5541. |
| [`2026-07-26-group-chat-mention-selection-design`](2026-07-26-group-chat-mention-selection-design.md) | Shipped | #3932; `src/components/group-chat-view.tsx` CovenMentionPills | Mention completion and pills merged the day after the design. |
| [`2026-07-26-group-chat-mention-selection-plan`](2026-07-26-group-chat-mention-selection-plan.md) | Shipped | #3932; `src/lib/group-chat.ts` findActiveMention | Same delivery as its design; the commit touches exactly the five files the plan lists. |
| [`2026-07-26-ios-drawer-quiet-portal-design`](2026-07-26-ios-drawer-quiet-portal-design.md) | Shipped | #3920; `apps/ios/CovenCave/CovenCave/Views/RootView.swift` MainShellView | Drawer-only shell and Quiet Portal shipped; the banner correctly defers to `docs/ios-current-direction.md`. |
| [`2026-07-26-ios-drawer-quiet-portal-plan`](2026-07-26-ios-drawer-quiet-portal-plan.md) | Shipped | #3920; `apps/ios/CovenCave/CovenCaveTests/DrawerDestinationOrderTests.swift` | Banner is accurate: the plan's test file and source contracts exist on main. |
| [`2026-07-29-research-studio-media-pipeline-implementation-plan`](2026-07-29-research-studio-media-pipeline-implementation-plan.md) | Shipped | #4091; issues #4021-#4024 closed completed 2026-07-31; `src/lib/research-generations.ts` | All four issues closed two days later; runner, media store and ffmpeg tests since moved to OpenCoven/research (#6025). |
| [`2026-08-06-sidebar-rail-parity-design`](2026-08-06-sidebar-rail-parity-design.md) | Shipped | #4405; `src/components/sidebar-rail-header.tsx` | Post-hoc record of a landed fix; component and its parity test both exist. |
| [`2026-08-20-cave-sidecar-lock-spec`](2026-08-20-cave-sidecar-lock-spec.md) | Partly shipped | commit 15b7c7b12; cave-sidecar.lock.json; `scripts/sidecar-lock.mjs` | Item 1 of 12 landed: a lockfile nothing else reads. Items 2 to 12 are not built and no issue tracks them. |
| [`2026-08-31-familiar-presence-design`](2026-08-31-familiar-presence-design.md) | Not built | no --receipt/--held/--proposal tokens, receipt chip or constellation strip in src; cited only by `docs/superpowers/specs/2026-09-02-context-projects-cloud-sandbox-design.md` | Direction doc; none of its five build-order items is on main and no issue title references it (issue bodies are not in the cache). |
| [`2026-09-04-ios-project-workspaces-direction`](2026-09-04-ios-project-workspaces-direction.md) | Superseded | `docs/ios-current-direction.md` (cave-iusli, 2026-09-12); #5290 and #5293-#5299 closed not_planned | Only the Phase 0 issues (#5291, #5292) completed; the status line is accurate. |
| [`double-blind-eval`](double-blind-eval.md) | Shipped | #3769; removed by #3902; `src/components/dead-ui-removal.test.ts` | Arm-token core shipped as `src/lib/double-blind-eval.ts` and was deleted two days later as unreachable; the README statement holds. |
| [`ios-new-chat-project-contract`](ios-new-chat-project-contract.md) | Shipped | #4067; `scripts/ios-chat-project-contract.test.mjs`; `src/app/api/chat/send/ios-first-turn-project-contract.test.ts` | Standing contract, listed as current authority 3 in `docs/ios-current-direction.md` and pinned by native and server tests. |
| [`research-generations-media-contract-v2`](research-generations-media-contract-v2.md) | Shipped | #4091; #6025; `src/lib/research-generations.ts`; no test:research-media:ffmpeg in package.json | Record types and validators still live in Cave core; runner, storage and ffmpeg verification moved to OpenCoven/research, so its Verification command is gone. |
