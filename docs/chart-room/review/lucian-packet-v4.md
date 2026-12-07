# Lucian round-four polish review

CHART-ROOM-LUCIAN-2195c760a

Prepared, not sent. Lucian’s December 6 external v4 handoff approves replay and the overall candidate at `5bead8c4f`. Val relayed that decision. The following evidence covers later polish at signed candidate `2195c760a` on `feat/chart-room-strategic-planning`. Please echo the marker and record the polish decision in your workspace.

## Missing evidence

The two-task fixture uses the same dependency and history as v3. The Project menu is expanded at 1440 × 900 in [Cave light](../evidence/picker-1440-light-v4.png) and [Cave dark](../evidence/picker-1440-dark-v4.png). The live [single-project desktop in dark mode](../evidence/live-room-1440-dark-v4.png) shows the Room scope.

## Before and after

| Item | At starting HEAD `ab4825678` | At candidate `2195c760a` |
| --- | --- | --- |
| Phone live graph | The first card settled about 147 px below the canvas top. The 75% minimum zoom from v3 already worked. [Before](../evidence/live-all-390-light-v3.png) | Initial phone fit anchors the first card near the top. Panning reaches the remaining cards. [Light](../evidence/live-all-390-light-v4.png) · [Dark](../evidence/live-all-390-dark-v4.png) |
| Desktop replay graph | The two-step fixture occupied a 126 px inner canvas for 78 px nodes. [Before](../evidence/replay-1440-dark-v3.png) | The frame uses the visible tasks’ extents, with space reserved for a returning edge when needed. [Dark](../evidence/replay-1440-dark-v4.png) |
| Recorded step | The live-task button interrupted heading and metadata. Step history shrink-wrapped. [Before](../evidence/replay-1440-light-v3.png) | Stage uses the graph’s state pill beside muted owner metadata. The underlined live-task action follows the detail body. Step history stretches to the width of the other disclosures. [Desktop](../evidence/replay-1440-light-v4.png) · [Phone light](../evidence/replay-390-light-v4.png) |
| Slider and transport | The unavailable skip action appeared next to Next change at the final revision. [Before](../evidence/replay-390-dark-v3.png) | Skip remains available wherever a later planning change exists and disappears at the final revision. The revision output identifies the cursor. [Phone dark](../evidence/replay-390-dark-v4.png) |

## Follow-ups

The change-summary copy still needs a wording review for its long event line, quoted dependency names and missing recorder attribution. This round adds no placeholder copy.

The light-mode daemon-offline banner contrast is recorded in the [v3 follow-up](lucian-packet-v3.md). Repository issue searches located [#6613](https://github.com/OpenCoven/coven-cave/issues/6613), which discusses offline-banner placement and other contrast defects. I could not confirm a dedicated issue for this banner’s contrast. Its ticket URL remains open.

## Verification

Immediately before the final tests and captures, `git status --short` produced no output. The preview on port 3217 ran in the candidate worktree. All 14 Chart Room browser tests and the approval unit test passed. Browser geometry checks cover first-card visibility at the phone zoom floor, replay selection remaining in view, the two-step graph height, and the widths of the three disclosures.

An intermediate capture exposed a 48 px phone replay viewport that clipped a 78 px selected card. The final layout reserves a full card row while keeping the desktop frame compact.
