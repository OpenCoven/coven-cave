# Documentation index

Every document in `docs/` is one of four things, and the difference matters more
than the subject does. A reader who mistakes a proposal for a description of the
product will implement something that already exists — or worse, trust a
contract nothing enforces.

| State | What it means | How to treat it |
|---|---|---|
| **Living** | Describes how the product behaves now | Trust it; fix it when it drifts |
| **Program** | An active initiative, partly shipped | Trust the "shipped" parts, check the rest against code |
| **Historical** | A point-in-time record — a plan, proposal, draft, or measurement | Read as evidence of intent on its date, never as current behavior |
| **Tombstone** | Something deliberately removed | The removal is the content |

Dated design work does not live here. It goes in
[`superpowers/specs`](superpowers/specs) and [`superpowers/plans`](superpowers/plans) —
see [that store's README](superpowers/README.md) for the point-in-time contract.
A document in `docs/` proper should be one somebody keeps current.

---

## Living

### Working in this repo

- [String handling and validation workflows](workflows/security-conventions.md) covers local, staged and PR checks for new code.
- [`workflows/github-work-tracking.md`](workflows/github-work-tracking.md): GitHub Issues and the Cave Project, ownership, Git-only hooks, worktrees, and handoff
- [`multi-session-coordination.md`](multi-session-coordination.md) — how concurrent agent sessions produce overlapping or orphaned work, and the hooks that catch it
- [`workflows/release-train.md`](workflows/release-train.md) — the ordered release runbook behind `pnpm release:train`: cut, validate, publish, roll out, then README screenshots, docs review and the handoff record
- [`workflows/work-continuity.md`](workflows/work-continuity.md) — skill-driven discovery of existing work before planning or dispatch, with scoped evidence and honest handoff receipts
- [`source-text-pins.md`](source-text-pins.md) — contract-first source-reading tests, deliberate adoption counts, parser-over-regex guidance, safe extraction, and mutation testing
- [`performance-budgets.md`](performance-budgets.md) — the single catalogue of approved production performance budgets: which gate enforces each, why a missing measurement fails closed, and how a limit is seeded and re-seeded
- [`workflows/`](workflows) — branching, release, and PR mechanics; the two `chat-v1-phase-*` gate records in it are listed under **Historical**

### Public APIs

- [`api/client-v1.md`](api/client-v1.md) — the Client v1 HTTP surface: the shared envelope, the loopback ingress rules, the pairing handshake, the administrator routes, the rate limits, and the routes that do not exist yet

### Platform and runtime

- [`audits/home-route-js-budget.md`](audits/home-route-js-budget.md) — the home route's first-load JavaScript budget: 2,800 KiB, enforced after every production build by `scripts/bundle-budget.mjs`, with how to reproduce and attribute a regression
- [`client-v1-release.md`](client-v1-release.md) — the compatibility metadata a release advertises on `/api/client/v1/health`, and the fixture-check and release-smoke gates that protect it
- [`client-v1-settings.md`](client-v1-settings.md) — approving, denying, auditing, and revoking native client access in Cave Settings
- [`event-plane-operations.md`](event-plane-operations.md) — the invalidation WebSocket: switches, rollout modes, what each platform pauses, security, recovery and diagnostics
- [`device-access.md`](device-access.md) — opt-in tailnet allowlists, desktop-managed browser/iOS pairing, durable grants, revocation, and audit
- [`cross-environment.md`](cross-environment.md) — neutral defaults across Linux, macOS, and Windows, plus the per-OS deltas and the suite that enforces them
- [`runtime-startup-supervision.md`](runtime-startup-supervision.md) — how Cave supervises the daemon and its own startup workers: the readiness contract, the projected lifecycle states, the one mutation owner, where the fault matrix and diagnostics live, and the startup-worker coordinator with its switches; pinned to the code by `scripts/runtime-startup-supervision-doc.test.mjs` (#6334)
- [`model-catalog-pipeline.md`](model-catalog-pipeline.md) — the declarative source, generator, and validation workflow for harness model catalogs and context metadata
- [`first-run-setup-diagnostics.md`](first-run-setup-diagnostics.md) — server-classified failure codes for the first-run bootstrap
- [`navigation-history.md`](navigation-history.md): what Back and Forward do, and how to add a page, tab or overlay to them
- [`process-inventory.md`](process-inventory.md): every place Cave starts a program or opens a connection, and what to do when that check fails
- [`settings-persistence.md`](settings-persistence.md) — why the desktop shell cannot use origin-keyed browser storage as its authoritative store
- [`windows-startup-diagnostics.md`](windows-startup-diagnostics.md) — per-port relaunch, native failure reporting and retained private startup evidence
- [`windows-window-placement.md`](windows-window-placement.md) — fitted and persisted main-window geometry, Quick Chat placement, title-bar/tray appearance, recovery and outstanding Windows acceptance
- [`windows-runtime-cache.md`](windows-runtime-cache.md) — the content-addressed archive layer and its two digests
- [`windows-sidecar-recovery.md`](windows-sidecar-recovery.md) — loaded-shell recovery, native Retry and Windows qualification limits
- [`windows-update-preparation.md`](windows-update-preparation.md) — download, verify, and install as three distinct phases
- [`windows-upgrade-benchmark.md`](windows-upgrade-benchmark.md) — what `scripts/windows-upgrade-diagnostics.ps1` captures
- [`workflows/windows-msi-signing.md`](workflows/windows-msi-signing.md) — SSL.com eSigner setup, the five signing inputs, and the release gate that publishes only the Authenticode-verified MSI (#5739)
- [`performance/daemon-lifecycle.md`](performance/daemon-lifecycle.md) — the opt-in real-daemon lifecycle probe and its 2026-10-20 diagnostic observation (#6120)
- [`daemon-connectivity-reliability.md`](daemon-connectivity-reliability.md) — the daemon connectivity launch flow, readiness checks, fault coverage, and measurement contract; the `cave-58eoq` program's tracked work all merged (#4485–#4528); #6298 and #6119 are closed, #6303 owns the process and socket inventory, and the migrated-profile risk has no open owner

### Mobile and handoff

- [`mobile-tailscale.md`](mobile-tailscale.md) — exposing the browser surface to a phone over Tailscale Serve, including tokenless tailnet-device access
- [`ios-current-direction.md`](ios-current-direction.md) — the canonical native iOS product shape, active priorities, and historical-plan boundary
- [`workflows/ios-testflight-rollout.md`](workflows/ios-testflight-rollout.md): iOS rollout preparation, exact-artifact/device receipts, cohort HOLD decisions, and non-destructive recovery. #5319 closed as not planned on 2026-10-18 (an obsolete v0.4-era gate); release tags already upload iOS builds to TestFlight, and a future external-tester cohort needs a new issue
- [`ios-webrtc-dsym-symbolication.md`](ios-webrtc-dsym-symbolication.md) — why TestFlight uploads warn that the vendored WebRTC.framework has no dSYM, and how the release pipeline audits and restores symbolication coverage

### Chat, familiars, and tasks

For saved transcript loading, start with these bounded entrypoints:

| Responsibility | Implementation and contracts | Focused verification |
|---|---|---|
| Cache/network history, offline/flow fallback, cancellation | [`src/lib/chat/history-load.ts`](../src/lib/chat/history-load.ts); `ChatHistorySources` and `ChatHistoryView` are its explicit ports | `node --experimental-strip-types --import ./scripts/test-alias-register.mjs --test src/lib/chat/history-load.test.ts` |
| Existing browser transport and encrypted caches | [`src/lib/chat/history-sources.ts`](../src/lib/chat/history-sources.ts), [`conversation-cache.ts`](../src/lib/conversation-cache.ts), [`offline-cache.ts`](../src/lib/offline-cache.ts) | Run `src/lib/chat/history-sources.test.ts`, `src/lib/conversation-cache.test.ts`, and `src/lib/offline-cache.test.ts` with the same Node test command |
| Live-generation admission, run ownership, effect cleanup and current-ref binding | [`src/components/chat-view.tsx`](../src/components/chat-view.tsx), [`chat-turn-state.ts`](../src/lib/chat-turn-state.ts) | `src/lib/chat-transcript-load.test.ts`, `src/components/chat-view-lifecycle.test.ts`, `src/components/chat-switching.test.ts` |
| Import boundary | `eslint.config.mjs` explicitly limits coordinator and transport imports; dynamic imports are rejected | `node --test scripts/eslint/chat-history-boundary.test.mjs`; `pnpm lint:source`, `pnpm typecheck`, `pnpm check:tests-wired` |

The coordinator receives current ownership through callbacks. A pending history
response cannot replace a send, edit, explicit reset or active generation.
Cancellation suppresses publication without aborting shared requests. A 404 is
authoritative absence; only a network failure can use offline history. The
transport reuses the existing authenticated cache and revision/write guards.

When you reload a Chat with a reply in progress, Chat shows the running turn and reads the saved reply when it is ready. Reloading does not send the message again. If Chat access is denied, the transcript clears and the composer is hidden. Check your sign-in and project access, then select **Retry** or **Back to chats**. [Chat reload recovery and browser checks](https://github.com/OpenCoven/coven-cave/pull/6598)

For a new Group Chat on desktop, choose a project all members can access. Other local browser clients connected to that Cave can then open the same room. The room keeps a running reply visible while the attempt is active and reads completed replies from each familiar’s saved conversation. Reopening the room never starts another provider run. If a reply’s outcome cannot be confirmed, review the interruption and use **Retry** to start a new attempt for that familiar. Losing project access hides the room and its transcript. Existing conversations with browser-only group history stay in their original browser. [Group Chat recovery](https://github.com/OpenCoven/coven-cave/issues/6669)

- [`thread-self-reports.md`](thread-self-reports.md) — familiar/session ownership, atomic automatic admission, manual repeats, and the persisted-report generation precheck
- [`familiar-identity-context.md`](familiar-identity-context.md) — how a familiar's declared identity reaches the model, and what the injection may not do
- [`local-models.md`](local-models.md) — Codex local mode on Ollama and LM Studio: setup, addresses, what stays on this computer, how Full access relates to Codex's own sandbox (cloud Codex too), limitations and troubleshooting
- [`agy.md`](agy.md) — the Antigravity CLI as a familiar runtime: install, update and sign-in from Settings, access, models and quota, where it runs, and every limit that remains
- [`auto-mission-mode.md`](auto-mission-mode.md) — `/auto`, its status blocks, and the closing questionnaire
- [`orchestration-ready-tasks.md`](orchestration-ready-tasks.md) — the shared task contract every familiar and orchestrator reads and writes
- [`psyche-oversight-boundary.md`](psyche-oversight-boundary.md) — what Cave may do with the pinned read-only Psyche observation profile (#6703): the inert reader and opaque Board association, the Cave records that overlap Psyche's, the five session-creation sites, and the separate gates for a live transport and approval interaction; pinned by `psyche-oversight-boundary-contract.test.mjs`
- [`role-surfaces.md`](role-surfaces.md) — role-aware rooms, and why the Cave is not role-hardcoded
- [GitHub OAuth](github-oauth.md) — connect a GitHub account to the Coding Desk with device sign-in
- [`chat-github-integration.md`](chat-github-integration.md) — the shipped GitHub integration and its turn-marker protocol
- [`chat-image-carousel.md`](chat-image-carousel.md) — image carousel markers, reusing the protocol above
- [`chat-proposal-review-card.md`](chat-proposal-review-card.md) — proposal-review receipt marker and evidence-only card (#5520)
- [`research-host-contract.md`](research-host-contract.md) — explicit core adapters and shared saved links for the optional Research package, plus the activation owner and hot-disable teardown contract (#6332)
- [`research-core-boundary.md`](research-core-boundary.md) — the optional Research boundary and the shared contracts core keeps; shipped in #6025 and enforced by `research-core-boundary.test.ts` and `research-maintenance-boundary.test.ts`
- [`research-run-surface.md`](research-run-surface.md) — durable ResearchMission projections across Chat, Quick Chat, and Research Desk
- [`execution-analytics.md`](execution-analytics.md) — model- and harness-level analytics: the three model identities, why harness version is never recorded, coverage as the honesty layer, and what the aggregate discards
- [`chart-room/data-contract.md`](chart-room/data-contract.md) — Chart Room planning and replay: the graph derived from Board dependencies, the 128-change replay window, and revision conflicts

### Knowledge, authoring, and marketplace

- [`knowledge-vault.md`](knowledge-vault.md) — curated reference knowledge injected into every harness, and how it differs from memory
- [`knowledge-packs.md`](knowledge-packs.md) — marketplace-distributed starter kits for a linked knowledge base
- [`project-sources.md`](project-sources.md) — a per-project knowledge base shared only with familiars that have Full access to the project
- [`covenwiki-render.md`](covenwiki-render.md) — reading generated CovenWiki manifests at `/wikis`: the read-only store, slug rules, the three API reads, and what the reader refuses
- [`prompt-packs.md`](prompt-packs.md) — where prompt templates come from and how they merge
- [`marketplace.md`](marketplace.md) — the checked-in publisher catalog, and why the in-app view is deliberately narrower
- [`opencoven-submissions.md`](opencoven-submissions.md) — runtime and harness submission, validation, and publication; left out of the default build since v0.5.20 (#6401), so this describes the optional feature
- [`mcp-doctor.md`](mcp-doctor.md) — debugging the two places MCP servers are listed

### Compatibility registries

- [`grok-compatibility-registry.md`](grok-compatibility-registry.md) — signed schema bundles and trust anchors for Grok Build
- [`openclaw-compatibility-registry.md`](openclaw-compatibility-registry.md) — the signed release guard, checkpoint, rotation, and rollback contract for OpenClaw event profiles
- [`opencode-compatibility-registry.md`](opencode-compatibility-registry.md) — the same contract for OpenCode event schemas

### Design

- [`coven-design-language.md`](coven-design-language.md) — the consolidated reference for how the product looks, moves, and speaks, written from shipped code
- [`beautiful-ui.md`](beautiful-ui.md) — the vendored Beautiful UI primitives: what the token adapter maps, why their CSS is scoped out of the root bundle, and why they are reference implementations rather than drop-in components

### Integrity and integrations

- [`upstream-api-anomaly-suite.md`](upstream-api-anomaly-suite.md) — the registry of every upstream API the server calls, the relevance scan that keeps it honest, the `upstreamFetch` primitive that classifies, retries, cools down and publishes a live health ledger, and the anomaly matrix each caller is proven against (#6359)
- [`dependency-advisories.md`](dependency-advisories.md) — open Dependabot alerts whose patched version is unreachable from this dependency graph: the resolver refusal, the exposure assessment, and the upstream change that would lift each
- [`stuck-action-runs.md`](stuck-action-runs.md) — the four Actions runs wedged in `queued` since 2026-07-25 (issue #4905, closed as not planned 2026-09-16; the runs remain queued): the HTTP-500 history, the 2026-08-30 HTTP-403 retry record, the do-not-delete-workflow-history rule, and the retry tooling
- [`project-permission-integrity.md`](project-permission-integrity.md) — reconciling stale grants against the project registry
- [`discord-rich-presence.md`](discord-rich-presence.md) — privacy-safe local activity publishing

---

## Program

Active initiatives. Parts have shipped; parts have not. Each states which.

- [Smaller Cave MVP roadmap](https://github.com/OpenCoven/coven-cave/issues/6396) — eight of nine outcomes are complete. [Governed Chat-to-Research](https://github.com/OpenCoven/coven-cave/issues/6404) awaits Val’s selection of the shared instance, root, revision and packaged producer/client pair. The execution owner can then qualify authenticated reads before testing writes and restart recovery.
- [`core-contract-and-room-boundaries.md`](core-contract-and-room-boundaries.md) — the minimal product contract and source inventory for #6119: all workspace modes, role rooms, auxiliary subsystems and startup workers, with current boundaries separated from unverified extraction and recovery acceptance
- [`desktop-onboarding.md`](desktop-onboarding.md) — the evidence baseline and product contract for download → first successful familiar response, separating confirmed behavior from proposals still needing usability and packaged-app testing
- [`chat-native-ui-tier.md`](chat-native-ui-tier.md) — `coven:ui` blocks: the component catalog, expression whitelist, and streaming and failure contracts; the parser and renderer merged in #6073 and are wired into Main Chat, every other surface shows readable text (#6060) and stays read-only by Val's 2026-11-01 decision (#6280), and no familiar prompt teaches the syntax (#6063 closed as not planned)
- [`ci-implementation-plan.md`](ci-implementation-plan.md) — the release-candidate CI rollout: signed promotion, full validation, the parallel `PR checks` context, and promotion at real release cuts have shipped; the protection switch, retiring routine PR fanout, and verifying the lean gate remain, tracked in #6257
- [`roadmaps/coven-automations-v1.md`](roadmaps/coven-automations-v1.md) — the cross-repository Coven Automations v1 program (`OpenCoven/coven#854`) and its [machine-readable mapping](roadmaps/coven-automations-v1.mapping.json): foundation, protocol, scheduler reliability, embodiment, and authority have closed; dispatch-time trust (`coven#857`), certification (`coven#858`), the SDK, Cave oversight (#5217), Psyche, Docs, and organization canaries remain, and the 2026-10-18 release checkpoint is no-go
- [`chart-room/handoff-receipts.md`](chart-room/handoff-receipts.md) — a proposal for receiver-written handoff receipts; decision pending with Val, and nothing in it is built
- [`workflows/codex-automations-facade-deprecation.md`](workflows/codex-automations-facade-deprecation.md) — which typed Coven path serves each `/api/codex-automations` compatibility route, and the gates before any is retired; plan only (#5217, #6265)
- [`performance/ios-performance-audit.md`](performance/ios-performance-audit.md) — the native iOS performance record (opened 2026-08-10, updated through 2026-10-03): instrumentation, the Release capture driver, and the budgets ratified on 2026-10-02 (#5292), none CI-enforced; the main-thread hitch budget (#5748), inline-zoom device evidence (#5314), and the physical-device gates (#6259) remain

---

## Historical

Point-in-time records. Read for intent, not for current behavior.

- [`branch-cleanup-relaxation.md`](branch-cleanup-relaxation.md) - legacy Beads cleanup proposal (`cave-jcdgb`); its package commands are retired, and current authority and preservation requirements live in [GitHub work tracking](workflows/github-work-tracking.md)
- [`content-gen-flow-spec.md`](content-gen-flow-spec.md) and [`content-gen-flow-plan.md`](content-gen-flow-plan.md) — ⚠️ tombstoned 2026-08-28 (cave-a6zmc): both target `FLOW_TEMPLATES` in `src/lib/flow/flow-templates.ts`, which no longer exists; the symbol appears nowhere in the tree (removed in #3902). Content generation continues in the Research Desk surfaces.
- [`ios-native-rebuild.md`](ios-native-rebuild.md) — the multi-phase rebuild plan; its tokenless tailnet-trust model was replaced by pair-once mobile access tokens (#3310)
- [`ios-connection-cloud-plan.md`](ios-connection-cloud-plan.md) — draft planning anchor for onboarding, constant connection, and cloud persistence
- [`nav-history-tracking.md`](nav-history-tracking.md) — the read-only inventory (PR #4407), superseded by the next entry
- [`nav-history-full-tracking.md`](nav-history-full-tracking.md) — the successor prompt covering every navigable level, superseded by the current guide under **Living**
- [`projects-view-native-redesign.md`](projects-view-native-redesign.md) — the native redesign proposal; its phases merged on 2026-06-24 (#1696–#1734) and the surface was later rebuilt (#2513, #3604, #3689)
- [`research-desk-app-redesign-plan.md`](research-desk-app-redesign-plan.md) — implementation plan from a Claude Design handoff
- [`mobile-readiness.md`](mobile-readiness.md) — manual dogfood checklist for the `feat/mobile-readiness` rollout, which merged as #334 on 2026-06-09
- [`windows-sidecar-compression.md`](windows-sidecar-compression.md) — a zstd-level benchmark against a fixed production payload
- [`salem-chat-api-model.md`](salem-chat-api-model.md) — an outbound brief for the `opencoven-chat-api` repo, not a Cave contract
- [`golden-paths.md`](golden-paths.md) — the eight journeys mapped on 2026-07-09; every path's enablement plan has shipped (#2767–#5132), and several surfaces it describes have since moved
- [`craft-ux.md`](craft-ux.md) — the craft authoring audit and redesign; all six checkpoints shipped on 2026-07-15 (#3188–#3208), and `marketplace.md` (Living, above) describes the flow now
- [`authoring-assist.md`](authoring-assist.md) — the plan for templating and agentic assistance across stitches, skills, and crafts; all seven paths are marked landed, and its "today" sections describe the code before they did
- [`research-extraction-verification.md`](research-extraction-verification.md) — candidate compatibility evidence and size and timing measurements for the Research extraction, which merged as #6025 (#5997 closed)
- [`workflows/chat-v1-phase-1-gate.md`](workflows/chat-v1-phase-1-gate.md) — the 2026-08-23 Phase 1 gate audit and its mutation record (#4833, closed 2026-09-09)
- [`workflows/chat-v1-phase-2-canonical-reads-gate.md`](workflows/chat-v1-phase-2-canonical-reads-gate.md) — the 2026-09-27 canonical-reads gate verdict over a frozen candidate (#4838, closed)
- [`reviewed-cli-install-verification.md`](reviewed-cli-install-verification.md) — the Coven version setup installs (0.5.3), how and when to move it, and the fresh-install measurements for 0.4.10 (#6164, #7252)
- [`plans/2026-07-26-dynamic-claude-opus-5.md`](plans/2026-07-26-dynamic-claude-opus-5.md) — capability-gated Claude Opus 5 across Claude Code, Copilot CLI, and OpenCode; shipped in #3954, and #5541 later limited the `opus` alias to Claude Code below 2.1.280
- [`plans/2026-07-29-ios-new-chat-project-contract.md`](plans/2026-07-29-ios-new-chat-project-contract.md) — binding native iOS first turns to a familiar-authorized project; shipped in #4067 and reworked by the chat-only shell (#5379); the current contract is [`specs/ios-new-chat-project-contract.md`](specs/ios-new-chat-project-contract.md)
- [`plans/2026-11-01-6356-scoped-write-proposal.md`](plans/2026-11-01-6356-scoped-write-proposal.md), [`implementation`](plans/2026-11-01-6356-scoped-write-implementation.md) and [`evidence`](plans/2026-11-01-6356-scoped-write-evidence.md) — the proposal, plan and acceptance evidence for scoped Claude write authority in Chat; shipped for #6356 (closed 2026-11-02)
- [`contracts/mobile-recovery-contract.md`](contracts/mobile-recovery-contract.md) — the transport-recovery contract proposed after the 2026-08-26 Serve-drift incident (#5051); #5056 and #5270 implemented its core rules differently, and `mobile-tailscale.md` (Living, above) describes current behavior
- [`coven-autoloop-cli-wrapper-spec.md`](coven-autoloop-cli-wrapper-spec.md) — scoping handoff for the unbuilt `bin/coven-autoloop` write path; the read path that shipped in `src/lib/research-autoloop.ts` left Cave when Research became an optional, separately released package (#6025), and is not what this describes
- [`2026-06-11 space hoggers`](audits/2026-06-11-space-hoggers.md) — the largest tracked files under `src`, `docs`, `README.md` and `package.json` on 2026-06-11
- [`2026-06 chat UX audit`](audits/2026-06-chat-ux-audit.md) — Cave's chat measured against Claude Code, Cursor and ChatGPT at `af3fa0e` (2026-06-11)
- [`2026-08-28 Cave conformance recount`](audits/2026-08-28-cave-conformance-recount.md) (`cave-ui5z`) — the conformance counts re-run after the P1.5 chrome and contrast fix (#3152)
- [`2026-08-28 Coven Grimoire frame conformance`](audits/2026-08-28-coven-grimoire-frame-conformance.md) (`cave-wc0j7`) — frame-vs-surface conformance audit for `Coven Grimoire.dc.html`: the frame is a familiar-authored *publication* (issue contents, bylines, Share) while the repo's grimoire is the *memory* knowledge store; the collision is documented and the frame stays unbuilt pending a product decision

---

## Tombstone

- [`codeql.md`](codeql.md) — the advisory CodeQL workflow (five languages on `main` and weekly, none on pull requests), the 2026-07-31 retirement of the earlier gated workflow, and why it must never become a required gate without pull-request scans
- [`mobile-memory.md`](mobile-memory.md) — Coven Memory's mobile routes, removed with the canonical memory vault in #5418 (2026-09-16)

---

## Other trees under `docs/`

- [`api/`](api) — reference documentation for versioned public HTTP surfaces, listed individually under **Living** above
- [`superpowers/`](superpowers) — the approved spec and plan store that issues and PRs cite
- [`specs/`](specs) — **frozen** (55 files at the freeze, plus three added after it; `docs-index.test.mjs` pins the count). The earlier flat convention, which overlapped `superpowers/` from 2026-06-30 to 2026-08-06. Closed to new files, and deliberately not migrated: issues, PRs, and older plans cite these by path. See [`specs/README.md`](specs/README.md) for the reasoning and for the three undated standing contracts it holds
- [`plans/`](plans), [`audits/`](audits), [`contracts/`](contracts) — small point-in-time sets predating the `superpowers/` store; their documents are listed under **Historical** above, except `audits/home-route-js-budget.md`, a living budget under **Platform and runtime**
- [`roadmaps/`](roadmaps), [`performance/`](performance) — program records kept current; listed under **Program** above, except `performance/daemon-lifecycle.md`, which is under **Living**
- [`chart-room/`](chart-room) — the Chart Room data contract (**Living**) and the handoff-receipt proposal (**Program**)
- [`design/`](design) — runtime-activity design notes for the chat-observability work (#5761, #5767)
- [`client-v1-conformance-results/`](client-v1-conformance-results), [`release-acceptance-results/`](release-acceptance-results) — machine-written run records; see [client-v1 conformance](workflows/client-v1-conformance.md) and [release acceptance](workflows/release-acceptance.md)
- [`design-handoff/`](design-handoff), [`diagrams/`](diagrams), [`screenshots/`](screenshots) — supporting material

## Keeping this honest

When you add a document here, add its line to the right section. When a document
stops describing the product, move it to **Historical** rather than deleting it —
and when you remove a subsystem, leave a tombstone like the History section of
`codeql.md` instead of leaving a gap where the explanation used to be.
