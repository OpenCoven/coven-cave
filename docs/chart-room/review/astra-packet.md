# Chart Room planning rules for Astra

Received by Astra on 2026-12-06. Val relayed this packet. Astra echoed the marker and requested changes in sections 3a–3e after reviewing the written rules. Final acceptance is pending.

CHART-ROOM-ASTRA-80c80a0e7

Receiver-issued acknowledgment relayed by Val: `/Users/buns/.coven/workspaces/familiars/astra/handoffs/2026-12-06-chart-room-insight-review-ack.md`.

Please review the planning vocabulary and evidence table in docs/chart-room/data-contract.md. Specify the ranking precedence and deterministic tie-breakers when an approval, approaching external deadline, cycle or unsent handoff compete. Confirm which evidence establishes receipt versus acceptance and which live action the Navigator may take for each. Return a receipt identifying this handoff and record any requested changes separately from final acceptance.

## Candidate rules to review

| When several findings compete | What the current briefing does | Evidence to inspect |
| --- | --- | --- |
| Human action is recorded | Leads with an open task flagged for human attention, requiring approval, or carrying an unresolved human dependency. Ranks by the number of distinct open tasks with a direct unresolved dependency on the decision task, then oldest update, then task ID. | Inspect the specific reason in the decision panel. Clearing an attention flag cannot satisfy an approval requirement. |
| An external follow-up is due | With no human decision selected, shows the earliest due unresolved external follow-up on an open task. Equal due times on different tasks break by task ID. | Open **Inspect wait** and compare the follow-up time to the Board refresh time. |
| A handoff is waiting to be sent | With neither higher-ranked finding, shows the oldest prepared handoff on an open task, breaking ties by task ID. | Open **Inspect handoff** and compare the sender, recipient, preparation time, and handoff ID. The sender owns the next move. |
| A scheduled window closes soon | After decisions, due external waits and prepared handoffs, shows the earliest closing date among open tasks due today or in the next six local calendar days. Equal dates break by task ID. | **Inspect schedule** opens the task and its recorded dates. Review the seven-day threshold and precedence. |
| A project has an inactivity preference | Lists eligible open tasks in the Voyage log. When no higher-ranked finding applies, the briefing promotes the oldest update and offers **Inspect inactive task**. Equal update times break by task ID. The threshold applies only to the Navigator's saved preference for that project. | Reopen the project after setting its threshold and compare the task age with the displayed number of days. |

One decision for Astra is whether a due external wait that blocks several tasks should ever outrank a human-attention flag that blocks none. The current precedence gives the human-attention flag priority. Review this case separately from an explicit approval gate, where the existing authority to act must be preserved.

In the Chromium rehearsal, “Confirm project owner” had only a human-attention flag. A separate overdue partner response had three dependent tasks. The briefing displayed “Confirm project owner” with a single **Review in Board** action. Activating it brought the operator to Board, where the named task was visible. The browser observed zero Board PATCH requests during the interaction. This fixture establishes current behavior. Astra subsequently ranked a due external wait above a human-attention flag in section 3a of the acknowledgment.

On the [production preview](http://127.0.0.1:3228/?mode=surface:navigator-chart-room), expand the briefing and open **Why this?** to inspect its selection rule. For a task with an unavailable prerequisite, check that the graph identifies the missing evidence and the inspector offers **Review in Board**. Please identify which receiver-issued record the Board should trust for handoff delivery and which separate record establishes acceptance. The preparation endpoint rejects sender-supplied delivery and acceptance assertions.

The [five-step walkthrough](../data-contract.md#five-step-replay-walkthrough-for-the-isolated-production-preview) uses a persisted dossier claim. Compare revisions 21 and 22. The evidence changes from claimed to verified while the handoff stays prepared and the sender retains responsibility.
