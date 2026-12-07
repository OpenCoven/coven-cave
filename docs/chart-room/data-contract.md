# Chart Room data contract

Baseline under investigation: `2b775072376e21eb4aa169d767c3a06362e93277`. This document records implementation evidence and proposed mappings. Astra owns planning vocabulary and ranking acceptance. Lucian owns visual review.

## Replay coverage verdict

The canonical Board file holds a schema version and the latest cards. In `src/lib/cave-board.ts`, mutations serialize through a process-local promise chain and `saveBoard` atomically replaces the file, then publishes a resource invalidation. Changed IDs are optional. A change notification cannot reconstruct a previous title, owner, set of edges, or deleted card. The UI's undo entries live in React state and disappear on reload.

Individual records establish narrower facts. A dependency can carry creation and resolution times, resolver, and resolution evidence. A promotion audit identifies one previous and next next-step value. Enhance retains bounded proposal history. Card creation and update times identify timestamps only. None of these sources establishes the complete graph at an earlier date. Full graph coverage has no established start date. Prospective capture must publish its actual baseline timestamp and earliest retained sequence.

The loader currently maps read failures and invalid top-level JSON to an empty Board, and can skip malformed cards. A trusted baseline requires distinguishing a missing new store from an unreadable, corrupt, or partially recovered store. Render incomplete coverage and retain the last known good state. Never bootstrap history from an apparent empty Board after a failed read.

## Planning model

| Concept | Current source | Proposed boundary or extension |
| --- | --- | --- |
| Work dependency | TaskDependency.kind, taskId, state and primaryBlockerId | Only task dependencies participate in graph cycle and downstream calculations. Preserve order and pinned primary choices. |
| Human approval | Human-authored dependency and nextStep.requiresApproval | Route through the existing human review flow. needsHuman alone establishes attention, not authorization to satisfy a gate. |
| Accountable actor | Card owner and nextStep.actorFamiliarId | Distinguish assigned owner from person expected to act. Mark missing ownership explicitly. |
| External wait | External dependency ref, createdAt and resolution evidence | Add an optional follow-up time; record wait start separately when it differs from creation. |
| Evidence strength | Existing dependency resolution evidence and proposal review records have narrower meanings | Propose a typed per-step assertion with subject, evidence state, evidence reference, source actor and observation time. Scope evidence to a particular claim, such as receipt of an application. |
| Familiar handoff | Task-work handoff is an in-memory navigation bridge, with no receiver receipt | Propose a stable handoff ID, sender, recipient, preparation time, receiver-issued receipt reference and acceptance record. While prepared the sender owns transmission; after confirmed receipt the recipient owns acceptance. |
| Windows | Card startDate and endDate are scheduling dates | Keep explicit external opening and closing dates distinct wherever scheduling and application windows can differ. Carry calendar/time-zone semantics. |
| Staleness | Card updatedAt | Resolve a project-specific threshold and compare as of the selected time. Expose unset policy and unavailable dates. |

## Candidate insight evidence

| Finding | Necessary evidence | Permitted interaction |
| --- | --- | --- |
| Decision owed | Visible unresolved human dependency or authoritative gate record; affected task IDs | Inspect and route to existing approval flow. Re-read the live record before any mutation. |
| Downstream work held | Reachable scoped task edges, unresolved primary blocker and card state | Inspect unique affected tasks. Distinguish reachable dependants from tasks that would actually become ready. |
| Newly unblocked | Two covered revisions crossing the readiness boundary | Inspect transition and remaining execution conditions. Do not infer this transition from a single snapshot. |
| Cycle | Explicit recorded task edges closing a loop | Trace members and propose a correction for owner review. Preserve human-authored edges. |
| Stale work | Last meaningful change, project threshold and evaluation time | Inspect or contact accountable owner through existing authorized mechanisms. |
| Unsent handoff | Prepared record without a confirmed receipt | Show sender's next move. Sending and accepting require distinct authoritative records. |
| Approaching deadline | Explicit open/close window or follow-up deadline with source | Show recorded date, responsible party and evidence. No implied authority to move the date. |

Astra’s written review of `80c80a0e7` requested consequence-based ordering. Explicit approval gates always lead, as do unresolved human dependencies holding open work. Next come cycles, overdue then due external follow-ups, windows closing within two local calendar days, human-attention findings, prepared handoffs, windows closing in three through six days, and project inactivity findings. Other graph suggestions follow these tiers. Within a tier, compare the number of distinct open downstream tasks reached through unresolved edges, then the earlier deadline or follow-up time (otherwise the older update), then lexical task ID. Count each reachable task once and exclude the root. “Why this?” shows the rule with the finding’s count. Final acceptance is pending.


All counts and explanations must use only records available in the selected project and actor scope. An inaccessible record cannot contribute a leaked title, count, historic label, or relationship. Historical inspection is read-only. Recheck the authorized live revision before committing a decision.

## Still to verify

Capture current-main desktop, split-pane and phone baselines in a scratch installation; trace a synthetic blocked record through graph, briefing and decision handling; verify actual read/write authorization and retention boundaries; obtain Astra's rules and tie-breakers. This phase remains open.

## Current decision and scope trace

At the baseline commit, the board list route reconciles stale runs and returns lean card records. The single-card route reads a card by ID and includes its Enhance record. The Chart Room derives allSteps from that list, filters by selected project into scoped, and calls decisionsOwed(scoped). The decision model filters on needsHuman, supplies the card title and notes, and counts dependants. Both the briefing and the Decisions panel call answerDecision. Its PATCH sets only needsHuman to false, then records a local answered entry. It supplies neither dependency resolution evidence nor approval receipt. A successful response demonstrates an attention flag change only. The replacement should route a gated step to its authoritative human approval flow, re-read before writing, and derive the result from the persisted record.

The current single-card GET and list GET do not apply the Chart Room project selector. Selection, chain construction, and some relationship lookups use allSteps. The selected-project filter is presentation state, not a server access check. Verify API admission separately at the server/proxy boundary. A replay API must scope changes and related records before returning them and recheck present visibility for historical records, including records moved between projects.

## Browser baseline on current main

Captured the synthetic funding brief and its dependent submission at 1440×900, a 600-pixel chart panel inside the desktop shell, and a 390×844 phone viewport. The phone capture was retaken with the navigation drawer closed. The baseline PNGs are under `docs/chart-room/evidence/`.

The split-pane graph places the blocked approval step in a column labelled “Can start now.” Its child is labelled “After 1 step.” The column is derived solely from task-edge depth; the parent is at depth zero but carries an unresolved human dependency and requires approval. This is a false readiness claim. Use structural depth labels for the axis and independently derive readiness with the Board contract. The action trace opened Decisions and intercepted the exact PATCH from “Mark answered” in a disposable browser fixture. Its complete body was {"needsHuman":false}. The intercepted response was a synthetic conflict. No policy or persisted record was changed.

## Admission, deletion and replay boundary

Ordinary Board API calls pass through the application proxy. Its final admission check recognizes authenticated sidecar traffic, verified mobile access, or a trusted local browser peer after the preceding origin checks. This authenticates the caller to the application. A selected project is a further data boundary for the Chart Room response. A replay request must use the same admission path and filter both endpoints of every relationship before returning it.

Deleting a card runs under the Board lock, removes the stored record, repairs references on surviving cards, then saves all changes together. Restoring a deleted card uses its original ID and skips an already-live ID. Capture the entire logical revision, including repaired references. Undo data returned to a caller is insufficient as durable history. The existing latest-state store establishes no retention period for a new archive of deleted content. Retaining deleted titles, notes or evidence indefinitely would introduce a new data policy. Until retention is authorized, remove deleted payloads from replay and identify resulting coverage gaps explicitly.

## Large-board browser measurement

Chromium on the local development preview rendered 300 synthetic tasks with 587 directed dependencies (each task referred to its predecessor and the task twelve positions earlier where present). The initial observation took 1,545 ms from navigation to all 300 node buttons in the DOM and 131 ms from issuing Fit graph through two animation frames. Node rendering previously scanned every other task for each downstream count. The layout now counts each distinct visible child while constructing edges, so panning or zooming reuses those counts. Three subsequent runs recorded 1,047 / 940 / 946 ms for navigation and 200 / 134 / 128 ms for Fit. These local samples include navigation, browser automation, and development-server variability. They do not establish production latency or measure replay seeking.

## Failed Board reads

Chart Room requests a complete Board snapshot. A missing store is a new, empty Board. Invalid JSON, an invalid root shape, an unreadable record, or another filesystem read error fails the complete read. The list endpoint returns HTTP 503 in that case. Existing consumers that use the tolerant reader keep their recovery behavior. Replay capture also requires a complete read before replacing the Board file.

A scratch-filesystem probe verified the distinction between a missing store and corrupt JSON. A Chromium test injected HTTP 503 for the complete read, verified the error and Retry button, then served a valid empty snapshot. The empty-state message appeared after the successful retry.

## Historical graph seek measurement

A synthetic project contained 300 tasks, 587 dependency edges, and 128 owner changes after the baseline. Chromium opened the 210 KiB project history through a test route and sought to revisions 10, 105, 2, 127, 33, 91, 7, 120, 60, and 128. From moving the range input through observing the requested revision and two animation frames, the samples were 83, 48, 42, 41, 34, 43, 49, 33, 34, and 34 ms. The median was 41.5 ms. This measures the development preview with browser automation and excludes the initial history download. Separately, 1,000 deterministic in-memory seeks over the same history took 14.2 ms, with 300 reconstructed tasks at every sampled position.

On production build `864f1b156`, Chromium repeated the ten seeks against the same synthetic 300-task history. In seek order the elapsed times were 61, 31, 42, 25, 24, 25, 25, 25, 25 and 33 ms. The median was 25 ms and the slowest seek was 61 ms. Timing began with the slider interaction and ended two animation frames after the requested revision appeared. The history was already loaded.

## Persisted approval rehearsal

On the isolated production server, two synthetic tasks were created through the real Board HTTP routes. The first had an unresolved human dependency and a human-authored next step requiring approval. The second depended on the first. The server rejected resolving the only dependency while keeping the first card in Blocked (HTTP 422). An explicit transition into Review recorded the synthetic reviewer's resolution evidence. A later assignment changed the owner. The next step's separate approval requirement stayed in force. Chromium sought through revisions 3, 5 and 6 and inspected the recorded dependency state, receipt and owner at each position. The test used the real Board and replay endpoints. Shell onboarding and familiar discovery used fixtures. This rehearsal covers dependency resolution and owner changes; receiver-issued handoff acceptance is a separate journey.

## Claim evidence in the inspector

Each observation identifies a claim subject, evidence state, source record, observer and server recording time. A stable claim ID keeps separate subjects independent. An update supplies the previous revision, and a retry reuses its operation ID. The operator records what they inspected or who acknowledged receipt. The application does not independently authenticate source documents or the observer's typed identity.

Chromium created “Application submitted” and “Interview scheduled” as separate claims on one disposable task. Updating the submission to verified with a receipt left the interview claimed. The UI test forwarded requests to the real claim route handler and read the stored Board after each edit. The development proxy and event publisher were outside this test.

## Five-step replay walkthrough for the isolated production preview

Build `ecf1a3e29` recorded this rehearsal on a disposable Board. Chromium replayed the same four persisted revisions on production build `11df81443` and checked the final evidence source against the live task. On production build `47b2886b2`, Chromium sought through revisions 19–22 in both directions, checked the claim and handoff independently, and returned to the live graph. The revision numbers identify this recording. Shell onboarding and familiar discovery used fixtures. The Board, claim, handoff preparation and replay routes served persisted local data.

The current preview serves signed candidate `8f7ef8ab0`. Chromium followed the persisted claim backward and forward, compared all seven final tasks at revision 22 against the scratch Board, and returned to the live graph. All 13 Chart Room browser tests passed on this build.

1. Open the [local production preview](http://127.0.0.1:3241/?mode=surface:navigator-chart-room), select **Replay**, and choose **Unassigned work**.
2. Seek to revision 19. In **Inspect a step**, select the synthetic grant dossier named in that revision’s change summary. Its history begins with task creation.
3. Seek to revision 20 and expand **Dossier received**. The coordinator recorded a claim based on a synthetic progress note.
4. Advance to revision 21. The handoff asks the synthetic reviewer to review the dossier. Its state is **Prepared, unsent**. The coordinator still owns transmission.
5. Advance to revision 22 and expand the claim again. It identifies **Synthetic register entry 07** as the inspected source. Seek backward to 20 and forward to 22 to compare the evidence. The handoff remains prepared throughout revisions 21 and 22.

Chromium inspected the four frames in both directions and matched the final evidence source to the live task. The verified dossier claim establishes nothing about handoff delivery. The remaining handoff acceptance test requires a receiver-issued receipt bound to this task and handoff, followed by a distinct receiver acceptance record.

## Receiver and evidence decisions from Astra’s review

A receiver-issued receipt echoes both the marker and handoff ID and establishes delivery. A separate receiver decision records acceptance, changes requested, or decline. A prepared handoff stays with the sender. After receipt, the recipient owns the next move and becomes eligible for a nudge after the project inactivity threshold. Acceptance or decline leads to closure or replanning. The Board currently implements preparation. Recording subsequent states requires receiver-authenticated evidence.

A claim invites the Navigator to attach evidence. Acknowledged intake becomes eligible for follow-up at the saved project threshold. Verified evidence requires a primary source reference and has no pending action. An operator requesting verification without a source creates a claimed observation labeled “verified by operator, no source attached.” The Board stores the operator assertion separately from the evidence state.

Next-step instructions enter replay prospectively from the Board next-step summary. Changing only that summary creates a revision. The historical inspector uses the instruction and actor recorded in the selected frame. Older frames may contain an actor without a recorded instruction.

Board generates a receipt marker when it first persists a handoff preparation. Retries return the same marker. Live and replay references show the saved value, including an explicit absence on older records. The marker correlates a future acknowledgment with its preparation. Sender possession of the marker establishes no delivery or acceptance.

### Which Board record proves approval?

The Board inspector offers **Apply proposal** for a specific Enhance recommendation. Its audit record identifies the proposal, action, actor, time and context. The dependency resolution record identifies a dependency, resolver, time and evidence. The next-step record carries a separate `requiresApproval` boolean. The inspector suppresses dispatch while that gate is active. Each record answers a different historical question. [Board inspector](../../src/components/board-inspector.tsx) · [Board record types](../../src/lib/cave-board-types.ts)

Astra’s 3e decision binds approval to an individual resolved human or credential dependency. The Board must record a non-system resolver, time, evidence and a corresponding orchestration audit entry for the task and dependency with a non-system actor. Chart Room attributes the decision with “recorded by.” Waiver remains distinct. Both attention and next-step policy can change independently. Older replay frames without the audit readback retain only what they recorded. [Replay projection](../../src/lib/chart-room-replay.ts)

Astra deferred 3c because the Board has no receiver-authenticated receipt source. Val owns the decision on the proposed contract. [Receiver-written receipt proposal](handoff-receipts.md)


### Production readback at signed revision `5e7852785`

Chromium traversed the retained scratch recording, including revisions 21 and 22, and compared the last frame against an independent read of the live Board endpoint. All seven unassigned tasks matched by ID, title, task owner, status, approval requirement, claims and handoff. The verified dossier claim cited “Synthetic register entry 07.” Its handoff remained prepared. Shell onboarding and familiar discovery were fixtures. The Board and history endpoints read persisted local state.

On the same build, a separate synthetic 300-task graph rendered in 871 ms from navigation. Fit completed through two animation frames in 72 ms. Ten seeks across 128 synthetic revisions took 24–55 ms each through two animation frames. These measurements describe this machine and recording.

This earlier comparison covered the saved facts in that recording. The newer 3e rule above applies to individual Board gate resolutions.
