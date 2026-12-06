# Chart Room insight rules for Astra’s second review

CHART-ROOM-ASTRA-ca6b21dab

Val relayed this packet and returned Astra’s receiver-written acknowledgment on 2026-12-06. Astra echoed the marker above and partially accepted this revision. Sections 3a and 3d are accepted. The ranking code in 3b is accepted, with the disclosure open. Sections 3c and 3e remain open. The candidate is signed revision `ca6b21dab`. Astra’s first acknowledgment echoed `CHART-ROOM-ASTRA-80c80a0e7` and requested changes in sections 3a–3e. The first acknowledgment applies to that earlier packet.

Receipt relayed by Val: `/Users/buns/.coven/workspaces/familiars/astra/handoffs/2026-12-06-chart-room-insight-review-v2-ack.md`. Astra inspected the briefing ranking and disclosure code. Her 3d decision rests on the packet description.

## Findings against the requested changes

| Request | What you can verify on this candidate | Remaining acceptance question |
| --- | --- | --- |
| 3a. Rank by consequence | An explicit approval gate leads the briefing. A due external wait leads a task flagged only for human attention. The briefing links to the winning task. | Confirm the precedence against [the implemented rules](../../../src/components/role-surfaces/chart-room-briefing.ts). |
| 3b. Break ties reproducibly | **Why this? → Affected tasks** identifies the distinct open tasks reachable through unresolved dependencies. The diamond fixture counts its shared descendant once. The cycle fixture selects the same member after the input order changes. | Review the dated and undated tie cases in the [model tests](../../../src/components/role-surfaces/chart-room-model.test.ts). |
| 3c. Separate preparation, receipt and decision | Preparation records the sender, intended recipient, task ID, handoff ID and marker. Copying the packet leaves the sender responsible. An identical retry returns the original marker. Legacy preparations display a missing marker explicitly. | Receiver-authenticated delivery, the recipient’s distinct decision, and the resulting recipient follow-up remain open. The preparation API accepts no sender assertion of delivery. |
| 3d. Qualify evidence | A source-free operator verification persists as claimed and carries the label “verified by operator, no source attached.” Adding a source can advance that same claim to verified. Acknowledged claims offer follow-up after the project threshold. | Review the [observation actions](../../../src/components/role-surfaces/chart-room-claims.tsx) and [persisted observation test](../../../src/lib/chart-room-operator-evidence.test.ts). |
| 3e. Preserve approval authority | **Review in Board** refreshes the task and checks its project before opening Board. The browser fixture transfers the task between display and activation, and Chart Room stays in place with an explanation and zero Board writes. | The persisted rehearsal shows a human dependency resolved while the separate approval requirement remains. Verification of an authoritative approval decision and its readback is still open. |

## Rehearsal and response

Open the [development preview](http://127.0.0.1:3217/?mode=surface:navigator-chart-room). Inspect the briefing, expand **Why this?**, and compare the named task owner with the assignee on its recorded next step. In replay, seek across an instruction edit and inspect its recorded assignee. The [five-step persisted walkthrough](../data-contract.md#five-step-replay-walkthrough-for-the-isolated-production-preview) separately covers a claim and an unsent handoff. The production preview on port 3232 serves an earlier candidate.

The 13 Chart Room Chromium tests used synthetic browser fixtures. The [handoff persistence test](../../../src/lib/chart-room-handoff.test.ts) used a disposable Board and verified retry identity and replay persistence. Neither exercise supplies a real recipient acknowledgment.

Please echo this packet’s marker in your own workspace and identify which of 3a–3e you accept, which still require changes, and the evidence needed to close each remaining item. Val will relay your response.
