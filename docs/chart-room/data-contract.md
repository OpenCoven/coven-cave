# Chart Room planning and replay

## Board scope and history

The live graph derives its edges from Board task dependencies. The inspector distinguishes task prerequisites, external waits, human decisions, prepared handoffs and evidence claims. The graph and briefing use the selected project scope. An external wait can record a start and follow-up time. A task’s start and end dates define its scheduling window.

Replay starts with the first retained project snapshot. Board mutations capture planning fields with their monotonically ordered revisions. The last 128 changes are retained after the baseline advances. Deletion or movement between projects resets the affected coverage to prevent replay from exposing removed records. The UI reports the coverage boundary and refuses to reconstruct through a missing revision. Historical frames support inspection and navigation. Returning to a live task rechecks its identity and project.

A complete Board read distinguishes an empty store from corrupt or unavailable data. The latter produces an error and offers a retry. Historical evidence reflects the fields actually recorded at that revision.

## Recorded decisions

A human or credential dependency awaits approval while unresolved. For a resolved dependency, the inspector requires a named non-system recorder, evidence, a parseable resolution time and a matching orchestration audit for the same task and dependency. The latest matching audit must name the same recorder, carry a parseable time and carry no automation flag. New automated promotions persist that flag. Older records have only the actor string. The UI attributes the decision with “recorded by.” A waiver remains distinct.

The Board gate form reviews an unpinned primary gate. It submits the observed card revision with the decision. A concurrent edit returns HTTP 409. Resolving a dependency preserves the separate human-authored next-step policy. Clearing an attention flag alone leaves the gate unresolved.

## Evidence and handoffs

A claim records its subject, observer, revision and source. The historical inspector preserves what was claimed, acknowledged or verified at each revision. A source-free operator assertion remains a claim. A Board handoff records its preparation and marker. Delivery and acceptance require a future receiver-authenticated contract. [Receipt proposal](handoff-receipts.md)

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

Explicit approval gates always lead, as do unresolved human dependencies holding open work. Next come cycles, overdue then due external follow-ups, windows closing within two local calendar days, human-attention findings, prepared handoffs, windows closing in three through six days, and project inactivity findings. Other graph suggestions follow these tiers. Within a tier, compare the number of distinct open downstream tasks reached through unresolved edges, then the earlier deadline or follow-up time (otherwise the older update), then lexical task ID. Count each reachable task once and exclude the root. “Why this?” shows the rule with the finding’s count.


All counts and explanations must use only records available in the selected project and actor scope. An inaccessible record cannot contribute a leaked title, count, historic label, or relationship. Historical inspection is read-only. Recheck the authorized live revision before committing a decision.
