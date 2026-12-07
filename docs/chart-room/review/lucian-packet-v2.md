# Chart Room visual review follow-up

CHART-ROOM-LUCIAN-6c597d988

Val relayed this packet. Lucian’s receiver-written receipt echoed the marker above. He approved the live Chart Room across desktop, split and phone layouts in light and dark. Replay requires further visual changes. Candidate sign-off remains pending.

Receipt: `/Users/buns/.coven/workspaces/familiars/lucian/handoffs/chart-room-lucian-receipt-v2-20261206.md`. Decision: `/Users/buns/.coven/workspaces/familiars/lucian/deliverables/reviews/2026-12-06-chart-room/REVIEW-v2.md`.

All 16 captures came from the development preview on port 3217 at signed candidate `6c597d988`. Before capture, `git status --short` produced no output. Images were captured outside the worktree, then copied into evidence. The browser used the Cave theme in light and dark mode. It used synthetic Board, familiar and replay responses. The fixture retains the original project, task titles and dependency. Only the first task now requires approval. The original capture fixture explicitly required approval on both tasks.

| Review item | Earlier observation | Candidate |
| --- | --- | --- |
| 1. Briefing | The [desktop briefing](../evidence/candidate-desktop.png) had a zero-width sentence. Its label took the full row. | The label sizes to its content. Chromium checked the project and task sentence at every width and scope. [Desktop](../evidence/live-all-1440-light-v2.png) |
| 2. Replay theme | [Earlier replay](../evidence/replay-slate-dark.png) had little separation between controls. The existing replay already used Cave button components and theme variables on inspection. | The transport has a raised surface, and the graph has a themed canvas. [Dark replay](../evidence/replay-1440-dark-v2.png) |
| 3. Replay hierarchy | Playback and exit had equal button weight. A selected node already exposed its state to assistive technology. | Return to live is primary. Transport controls share a secondary group. The selected node has a heavier outline and tinted fill. [Light replay](../evidence/replay-1440-light-v2.png) |
| 4. Column labels | [The graph](../evidence/candidate-graph.png) used numeric depth. | Columns read “First steps,” “After 1 step,” and “After N steps.” A first step can still require approval, so the first label makes no readiness promise. [Graph](../evidence/live-room-1440-light-v2.png) |
| 5. Approval versus prerequisite | Both tasks in the [earlier fixture](../evidence/candidate-phone.png) had their own approval gate. | The existing status logic distinguishes a gated parent from a child waiting only on that parent. Chromium checked the child's “Waiting on dependency” label at every width and scope. [Phone](../evidence/live-room-390-light-v2.png) |

The graph now fits on mount and resize, capped at natural size for automatic fitting. In replay, unresolved edges are dashed, resolved edges are solid, and the legend explains both. Titles wrap to two lines. Compact replay retains space for the graph and allows horizontal scrolling. The accent palette and phone Undo behavior were outside this patch. These captures contain no undoable session edits.

## Capture matrix

| Surface and scope | Width | Light | Dark |
| --- | --- | --- | --- |
| All projects | 1440 | [Light](../evidence/live-all-1440-light-v2.png) | [Dark](../evidence/live-all-1440-dark-v2.png) |
| All projects | 600 | [Light](../evidence/live-all-600-light-v2.png) | [Dark](../evidence/live-all-600-dark-v2.png) |
| All projects | 390 | [Light](../evidence/live-all-390-light-v2.png) | [Dark](../evidence/live-all-390-dark-v2.png) |
| Room project | 1440 | [Light](../evidence/live-room-1440-light-v2.png) | [Dark](../evidence/live-room-1440-dark-v2.png) |
| Room project | 600 | [Light](../evidence/live-room-600-light-v2.png) | [Dark](../evidence/live-room-600-dark-v2.png) |
| Room project | 390 | [Light](../evidence/live-room-390-light-v2.png) | [Dark](../evidence/live-room-390-dark-v2.png) |
| Replay revision 2 · Dependent task | 1440 | [Light](../evidence/replay-1440-light-v2.png) | [Dark](../evidence/replay-1440-dark-v2.png) |
| Replay revision 2 · Dependent task | 390 | [Light](../evidence/replay-390-light-v2.png) | [Dark](../evidence/replay-390-dark-v2.png) |
