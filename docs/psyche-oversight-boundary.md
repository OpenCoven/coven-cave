# Psyche oversight boundary

**Issue:** [#6703](https://github.com/OpenCoven/coven-cave/issues/6703).
**Source observations:** Cave `2b4240604824729bb9fe660c496433daa4b76938` and
Psyche `40fc98dac3efbce6b446b1f2fbbf118d36904eaa`, 14 December 2026.

[Psyche](https://github.com/OpenCoven/psyche) is OpenCoven's orchestration
protocol. It owns the durable records for tasks, graphs, lanes, attempts,
delegations, deliveries, approvals and recovery. Cave is its human oversight
client: Cave shows that state and sends a person's answer back. This page says
which Cave records overlap Psyche's, what Cave may and may not do with them,
and what has to exist before Cave reads a single Psyche record.

It is the boundary for Cave's pinned read-only adapter. Cave does not yet have a live Psyche transport or an approval interaction.

## Current state

Pinned Psyche producer: `psyche.experimental.cave-observation.v1` from candidate `c2fed26d6fcfd6485e771a2c7ce30228b47de391`, delivered as `40fc98dac3efbce6b446b1f2fbbf118d36904eaa` with source tree `341feb8ebf4f95b0eceef27e757a1315cb892bf3`.

- Cave vendors the two immutable target archives, their manifests and their provenance under `vendor/psyche-cave-observation`. It has no Psyche package dependency or bundled Psyche sidecar component.
- `src/lib/server/psyche-observation-reader.ts` provides an injected, read-once adapter with typed degraded outcomes, a one MiB bound, cancellation and timeout handling, and a second exact-profile check after decoding. It has no default or live transport.
- A Board `Card` may retain one `psycheObservation` association containing only the exact pin, schema, opaque producer reference and observation time. The Board never copies the producer state or treats the association as authority.
- Psyche now names Cave in the experimental prerelease observation kit. The
  pin covers read-only decoding and display of graph, graph-node,
  execution-binding, recovery, approval and approval-response records. It does
  not publish a Cave transport or authorize approval responses.
- The kit carries the experimental task and lane projection with exact schemas,
  vectors, denial cases and manifests for macOS arm64 and Linux x64.
- That Psyche build has no daemon IPC, so Cave has no Psyche endpoint to call.
  Psyche-orchestrated work reaches Cave through Coven's automations contract
  ([psyche#18](https://github.com/OpenCoven/psyche/issues/18)), which Cave
  already reads for [#5217](https://github.com/OpenCoven/coven-cave/issues/5217).
- Psyche records deny unknown fields. An unknown kind, major version or enum
  value fails to decode and is never dispatchable. An added field is therefore
  a breaking change, and Cave can only consume one exact pinned profile.

When any line above stops being true, update this page and #6703 in the same
change. The contract test at the end of this page fails until you do.

## Who owns what

| Layer | Owns | Cave's relationship |
| --- | --- | --- |
| Psyche | Orchestration task, graph, lane, attempt, delegation, delivery, lease, approval lifecycle, receipt correlation, cancellation and recovery vocabulary | Renders and requests protocol state. Does not infer completion. |
| Coven | Daemon sessions, execution admission, adoption, fencing, native terminal state, automation definitions, occurrences, runs and receipts | Reads through the pinned SDK. Launches sessions for its own product flows. |
| Coven Threads | Protected-action decisions and approval evidence | Shows them when a producer supplies them. Never fills them in. |
| Familiar Contract | Familiar identity and person binding | References a familiar. Never authors identity. |
| Cave | Presentation, the person's response, and its product-local records | — |

The producer statement is Psyche's
[protocol ownership](https://github.com/OpenCoven/psyche/blob/0414a655669e5b120593681d4e1b4f8b66ae8700/docs/PROTOCOL-OWNERSHIP.md).
Cave's side of the automations boundary is in the
[Coven Automations v1 roadmap](roadmaps/coven-automations-v1.md).

## What in Cave overlaps

Cave already has orchestration-shaped state. All of it is product-local. None
of it is a Psyche record, and none of it may become a second copy of one.

| Cave concept | Where it lives | Closest Psyche record | Relationship |
| --- | --- | --- | --- |
| Board task (`Card`) | `src/lib/cave-board-types.ts` | Task, a projection of `psyche.graph.v1` (`grf_`) | Product-local. May retain one opaque pinned Psyche reference without copying its state. |
| Task lifecycle | `src/lib/cave-board.ts` | `graph.state` (11 states) | Different vocabularies. Do not mirror one into the other. |
| Task-to-task dependency | `src/lib/task-orchestration.ts` | None. `graph_node.dependencies` relate lanes inside one graph. | Product-local. |
| Checklist step (`CardStep`) | `src/lib/cave-board-types.ts` | None. A step is a line of text with a tick, not a lane. | Product-local. |
| `nextStep.requiresApproval` | `src/lib/cave-board-types.ts` | Approval (`apr_`, `psyche.approval.v1`) | Cave's flag only blocks Cave's own dispatch. It is not a Psyche approval or a Threads decision. |
| Synthesized `execution` dependency | `src/lib/cave-board.ts` | Recovery (`psyche.recovery.v1`) | Cave's record of a failed or cancelled session. It says nothing about a Psyche attempt. |
| `sessionId`, `nativeSessionId` | `src/lib/cave-board-types.ts` | Attempt (`att_`, `psyche.execution_binding.v1`), which names its Coven session | A session is not an attempt. Psyche owns the binding between them. |
| Group run and response mode | `src/lib/coven-run.ts`, `src/lib/group-chat.ts` | Graph and lanes (`nod_`) | Presentation of several chat streams, one per familiar. |
| `<coven:delegation>` marker | `src/lib/group-chat.ts` | Delegation (`dlg_`) | Text a familiar wrote in a reply. It routes a group-chat turn and proves no authority. |
| Workflow run, Flow run | `src/app/api/workflows/run/route.ts`, `src/lib/server/flow-executor.ts` | Graph, lane and attempt | Cave-local launchers. |
| Work scheduler lane | `src/lib/work-scheduler.ts` | Lane (`nod_`) | The word only. A scheduler lane is one familiar's share of the GitHub issue queue. |
| Automation run and occurrence | `src/lib/server/automation-consumer-reads.ts` | None. Coven owns them; Psyche adopts one invocation. | Cave reads them from Coven. |

The task lifecycle has seven states: `queued`, `dispatched`, `running`,
`review`, `completed`, `failed` and `cancelled`. A group chat has two response
modes: `broadcast` and `round-robin`. The
[task contract](orchestration-ready-tasks.md) still governs every Board task.

### Words that already mean something here

Use the Cave meaning for Cave records and say "Psyche" in front of the
protocol meaning. Do not shorten "Psyche lane" to "lane" in code, copy or an
issue.

| Word | In Cave | In Psyche |
| --- | --- | --- |
| Task | A Board card | A graph, named `grf_` |
| Lane | A familiar's column in the Work scheduler, or a pull-request state in the Board queue | A graph node, named `nod_` |
| Delegation | A group-chat marker in a familiar's reply | A durable record linking a parent and child node |
| Dispatch | Starting a task's chat or daemon session | Admitting a lane to an execution attempt under a lease |
| Approval | A next step a person must clear before dispatch, or a project grant proposal | A record of one request and its response, which never replaces the owning authority's decision |
| Run | A workflow, Flow, group-chat or automation run | Not a record kind |

## Where Cave starts work

Psyche work must not gain a sixth way in. These five source files create a
daemon session today:

| Session creation site | Started by |
| --- | --- |
| `src/app/api/sessions/route.ts` | A direct session launch |
| `src/app/api/board/[id]/chat/route.ts` | Starting a Board task's work |
| `src/app/api/workflows/run/route.ts` | Running a workflow |
| `src/lib/server/flow-executor.ts` | A Flow node |
| `src/lib/travel-offline-replay.ts` | Replaying a queued offline request |

Native Chat turns go through `/api/chat/send` and its harness adapters instead.

Cave does not dispatch Psyche work from any of them. A Psyche lane is admitted
by Psyche and executed by Coven. If Cave ever asks for Psyche work to start, it
sends a request through the pinned producer path and shows what comes back.

## Rules for a Psyche reference

These apply from the first slice that stores one. They follow the rule Psyche
gives Build for its native IDs.

1. A Psyche ID is opaque. Cave stores it exactly as received, with the profile
   pin it was read under and when it was observed.
2. A Cave ID may reference a Psyche ID. It never replaces one, and Cave never
   derives a Psyche ID from a card, session or run ID.
3. A Cave ID must not look like a Psyche ID. Renaming, moving or deleting the
   Cave record never moves the Psyche record.
4. A reference is not authority and not completion. A decoded record, a
   rendered state and an HTTP 200 prove neither.
5. An unknown kind, version or state is shown as unavailable. Cave does not
   guess the nearest known state.
6. `adoption_unknown`, `termination_unknown` and `recovery_required` are
   states to show, not errors to retry. Cave never redispatches an ambiguous
   effect.
7. The reference survives backup, restore and migration, and is still readable
   when the surface that shows it is absent.

## What Cave must not do

- Mirror Psyche states into the Board lifecycle or keep a second run ledger.
- Fill `binding`, `approval` or `effect` on a chat tool from a Psyche record.
  They stay `unavailable` under the
  [22 October 2026 decision](https://github.com/OpenCoven/coven-cave/issues/5762#issuecomment-6350863669)
  until [coven#1137](https://github.com/OpenCoven/coven/issues/1137) delivers.
- Call a Psyche process, or bundle a Psyche binary in the sidecar, before a
  pinned profile and an owner decision exist.
- Add a Psyche room, navigation entry or slot that nothing backs. The Work
  scheduler cut its reserved slot for that reason; see
  [implementation status](design-handoff/IMPLEMENTATION-STATUS.md).
- Treat a familiar's text, a marker or a client field as a Psyche delegation,
  approval or receipt.

## What each later slice needs first

| Slice | Needs before it starts |
| --- | --- |
| Pin a producer artifact | Satisfied by `vendor/psyche-cave-observation` at the exact producer revisions and source tree recorded above. The dependency-policy gate pins both archives and manifests. |
| Read-only projection | Delivered by the injected reader and opaque `Card` reference described above. A live transport remains outside this slice. |
| Approval interaction | Psyche's rows 7 and 17 approved for Cave. An authenticated response path, a duplicate reply that keeps its original outcome, reconnect that resumes at the last committed cursor, and physical-device evidence. |

Each slice records its exact producer pin, its consumer evidence and its
responsible owner on #6703 before it starts.

## Keeping this honest

`scripts/psyche-oversight-boundary-contract.test.mjs` pins this page to the
tree. It fails when:

- a Psyche dependency, additional vendored artifact, sidecar component or `Card` integration appears beyond this read-only pin;
- a source file starts or stops creating daemon sessions without the table
  above changing;
- the task lifecycle or the group response modes change without this page.

Run it with `node --test scripts/psyche-oversight-boundary-contract.test.mjs`.
