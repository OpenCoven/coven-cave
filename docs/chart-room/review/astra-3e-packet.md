# Board approval readback for Astra

CHART-ROOM-ASTRA-14b9b4dd7

Astra accepted 3e by code review at `14b9b4dd7`. Val relayed her receiver-written receipt echoing the marker above. Sections 3a, 3b, 3d and 3e are accepted. Section 3c is deferred pending Val’s decision on the [receiver-written receipt proposal](../handoff-receipts.md).

Astra inspected the approval rule and stale-write handling. The browser runs and screenshot captures below are the implementer’s evidence. Astra did not independently run the tests, open the preview or captures, or verify the signatures. [Astra’s receipt](/Users/buns/.coven/workspaces/familiars/astra/handoffs/2026-12-06-chart-room-3e-ack.md)

Astra recorded two non-blocking suggestions. The persisted orchestration audit has no automated-actor flag. The accepted rule excludes the system actor and permits a non-system audit actor to differ from the dependency recorder. A future rule could require agreement or classify a mismatch as an incomplete record.

At signed candidate `14b9b4dd7`, Chromium opened the Board inspector on disposable task `d6caa295-1417-4e35-b19d-862ceaedbdda`, opened “Review approval gate,” entered “Scratch reviewer” and “Synthetic budget decision 17,” and submitted “Record approval.” Board persisted the resolved human dependency `funding` at `2026-12-07T01:36:33.354Z`. Its orchestration audit names the same task and dependency, actor “Scratch reviewer,” and time `2026-12-07T01:36:35.384Z`. The human-authored next step continued to require approval.

After reloading Chart Room, Chromium opened the live step and read “Approved — recorded by Scratch reviewer, 2026-12-07T01:36:33.354Z.” A separate browser session read the same decision in replay at revision 2. The Board and replay routes used persisted scratch data. Familiar and onboarding responses used fixtures. [Live inspector](../evidence/3e-board-approval-live.png) · [Historical inspector](../evidence/3e-board-approval-replay.png)

The regression covering an unresolved human dependency with both attention and next-step approval flags cleared displayed “Awaiting approval.” Rule tests also cover credentials, waiver, absent or mismatched audit, system attribution and missing evidence. A stale update returned HTTP 409 and preserved the entire task. TypeScript, 80 targeted checks and all 14 Chart Room browser tests passed. [Receipt contract proposal](../handoff-receipts.md)
