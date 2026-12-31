# Board Mission Card: spec v2

> Canonical work: OpenCoven/coven-cave#7361. Copied unchanged below this note from
> Lucian's design files on 2026-12-31; the mockup and drawing code it links to live
> with those files, not in this repository.
>
> One thing moved after it was written: the lifecycle badge no longer prints
> `needs human`. It shows the status word in red with a warning icon, and says
> "needs your attention" to screen readers. Read `needs human badge` as that state.

◈ Lucian · 2026-12-17 · Replaces v1 (2026-11-22, kept as `mission-card-spec-v1.md`)
Look approved by Val 2026-12-17. Plain sand bricks approved by Val 2026-12-12. Outline color and desktop-first scope decided by Val 2026-12-24. Crown colors are for Mission surfaces only (Val, 2026-11-22).

| Source | Path (from this folder) |
|---|---|
| Approved mockup | `mission-card-v2/mission-card-v2.html` (outlines updated 2026-12-24). `.png` is from 2026-12-12 and still shows the old outlines. |
| Reference drawing code | `mission-card-v2/build.py`, `card.css` |
| Colors | `crown-colors.json` v1.3 |
| Live card checked against | `OpenCoven/coven-cave` `c48336647` |

The mockup decides how things look. This spec decides how they behave. Rules marked **[not drawn]** aren't in the mockup, so check them with Lucian during the build.

## 1. What it is

A Mission is a Board card whose work is done by many subagent tasks, led by one to three Crowns (the familiars in charge). The Mission card is a variant of `KanbanCard` in `src/components/board-kanban.tsx`, not a new component family.

**Added:** a wall of bricks and a status line, between the title and the chips.
**Replaced:** the avatar and name in the footer become crowns and names.
**Unchanged:** the shell, priority bar and flag, lifecycle badge and its hiding rule, title, chips, footer button, and the hover, focus, selected, dragging, grabbed, overdue, due-soon and completion styles.

The card's column is still its Board `status`. The Mission phase appears only on the status line.

## 2. Layout

```
┌──────────────────────────────────────────┐
│ ⚑                  [RUNNING needs human] │  top row (existing)
│ Ship the provider-auth doctor check      │  title (existing)
│ ■■■■■■■■■□□□◨┄                           │  wall
│ ☽ swarming          ■ 9  □ 3  ◨ 1  ┄ 1  ✕ 1 │  status line
│ (Work · running) (Dec 15)                │  chips (existing)
│ ------------------------------------------ │
│ ♛ Nova  ♛ Cody                    [Open] │  footer
└──────────────────────────────────────────┘
```

The wall and status line share a wrapper: column, 6px gap, padding `3px 0 1px`. The card's own 6px gap is unchanged.

- **Notes [not drawn]:** if the card has notes, they stay under the title, above the wall, clamped to one line.
- **Select mode:** the checkbox sits 8px from the top right and covers the lifecycle badge. On Mission cards, give the top row `padding-right: 22px` while `selectMode` is on. Ordinary cards have the same overlap in code, but fixing them is a separate change (§10).

## 3. The wall

### Bricks

| State | Drawing, 10×6px | Color |
|---|---|---|
| Settled | Solid | Sand. No crown edge. |
| Working | 1px solid outline | Color of the Crown running it |
| Waiting on you | 1px outline, right half filled | Amber |
| Queued | 1px dashed outline (`2 1.5`) | `--text-secondary` |
| Failed | Not a brick. A ✕ on the status line only. | Ember |

Who built each settled brick is shown in the Mission room, not here.

### Building it
- Bricks are 2px apart, so one every 12px. Courses (rows) are 2px apart.
- Bricks per course: `floor((innerWidth + 2) / 12)`. In today's 288px column the inner width is 241px, which gives **20 per course**.
- Fill the bottom course left to right, then the top course. Never use a third course.
- Order: settled, working, waiting, queued.
- Height: 10px for one course, 18px for two. This includes 4px for milestones.

### More than two courses of tasks
Failed tasks aren't counted here. When the rest don't fit, each brick stands for `r` tasks:

- `r` is the smallest whole number where `ceil(settled/r) + ceil(working/r) + ceil(waiting/r) + ceil(queued/r)` is at most two courses (40 bricks).
- Rounding up each state separately means no state with tasks ever disappears.
- The wrapper's tooltip says `1 brick = 3 tasks`. The counts always show exact numbers.
- Example: 61 settled, 14 working, 2 waiting and 17 queued gives `r = 3` and 33 bricks.
- **[not drawn]** If one working brick covers several Crowns, use the Crown with the most tasks in it. On a tie, use the one seated first.

### Milestones
Each is a 6×4px block centered on top of a brick, on whichever course is highest in that column.

- **Finished:** solid sand, only on settled bricks.
- **Open:** 1px `--text-secondary` outline with no bottom edge, on working or queued bricks. If there are none, use any other unsettled brick, then free settled ones.
- Spread each group evenly across its available columns, one per column.
- **[not drawn]** If a milestone has no valid free column, leave it out. The label in §7 still gives the full count.

### No bricks
Draw a dashed ground line (`3 3`, `--text-secondary`) across the full width in a 6px-high space. Open milestones sit on it. This covers a Mission with no tasks yet and one where every task failed.

## 4. The status line

11px text, 14px line height, `--text-muted`, 6px gaps. The phase or outcome goes on the left and the counts on the right.

| Situation | Left side |
|---|---|
| Scoping | Moon outline + `scoping` |
| Swarming | Waxing crescent + `swarming` |
| Converging | Full moon + `converging` |
| Closing | Waning crescent + `closing` (in `build.py`, but not on a mockup card) |
| Finished | Sand check + `done` in `--text-primary`. No moon. |
| Every task failed | Ember ✕ + `all 5 tasks failed` in `--text-primary`. No moon, no counts. |
| Ended as failed with some work settled **[not drawn]** | Ember ✕ + `failed` in `--text-primary`, then the counts. No moon. |

- For a single failed task, write `the only task failed` **[not drawn]**.
- The moon is 10px, in Psyche's lavender. It's the only use of that token on the card.

**Counts:** settled, working, waiting, queued, failed, in that order. Leave out zeros.
- Each number follows the same 10×6 drawing the wall uses, with a 3px gap. Counts are 8px apart.
- The working symbol uses the text color, because the number covers every Crown.
- Use the normal UI font with `tabular-nums`, not mono.
- With five three-digit counts, the group wraps to a second line. That's accepted.

## 5. The footer

- Show one crown (12×9px) and name per Crown, in seat order. Use 10.5px `--text-secondary`, 3px between crown and name, and 8px between Crowns.
- Always show names. Some crown colors are too close to tell apart alone: Salem and Astra are 1.27:1 in dark.
- No avatar on this card.
- The button is unchanged: `Open` with a linked session, `Start` without one.
- **[not drawn]** When space runs out, shorten names with an ellipsis. Never shrink a crown or the button. Put all names in a tooltip.
- **[not drawn]** A Mission has at most three Crowns. If the data has more, show three and `+n`.

## 6. Color

Generate the CSS variables from `crown-colors.json`. Don't copy values by hand.

| Token | Dark | Light |
|---|---|---|
| `--crown-<id>` | `light` | `onLight` |
| `--crown-<id>-clash` | `deep` | `onLightDeep` |
| `--mission-sand` | `#cdb98f` | `#8d7748` |
| `--mission-amber` | `#d9a441` | `#9f7100` |
| `--mission-ember` | `#c96442` | `#a94622` |
| `--psyche` | `#9a8ecd` | `#655797` |

**Similar colors:** seat Crowns in order. A Crown takes its normal color unless its hue is within 25° of a Crown already using a normal color, or both are neutral. Then it takes its `clash` color. Build this as a pure function, `resolveCrownTiers(familiarIds)`.

**Familiars without a color:** use Astra's four values and treat them as neutral, until Lucian assigns one.

**Limits**
- Use these tokens only on Mission surfaces.
- Don't use `--color-warning` for amber or `--color-danger` for ember. Those already mean high and urgent priority.
- Use ember and amber for symbols only, never text.

**Contrast, default theme.** The target is 3:1 for every symbol, crown and outline.

Outlines (queued bricks, open milestones, ground line) in `--text-secondary`, measured 2026-12-24 against the mockup's default-theme values:

| Card background | Dark | Light |
|---|---|---|
| Normal | 6.01 | 7.78 |
| Selected | 5.23 | 6.50 |
| Overdue | 5.55 | 7.05 |

Due soon wasn't re-measured; it was the same as overdue to within 0.01 for the old outline. Lowest other symbol: dark is at least the old outline figure (4.04 normal, 3.51 selected, 3.73 overdue, 3.72 due soon), since the outline was the dark minimum. Light is sand: 3.96 normal, 3.31 selected, 3.59 overdue, 3.69 due soon.

`--text-secondary` is at least 4.5:1 in every theme (checked 2026-12-17), so outlines no longer fail in Claude, Claymorphism, Ghosty or Codex.

## 7. Accessibility

Everything drawn in the wall, the symbols, the moon and the crowns is `aria-hidden`. The card's label carries the meaning. Insert the Mission sentence after the status and keep the rest of the live label:

> Ship the provider-auth doctor check — high priority, Running. Mission led by Nova and Cody, swarming, 9 of 15 tasks settled, 3 working, 1 waiting on you, 1 queued, 1 failed, 2 of 4 milestones. Scheduled Dec 15, linked work session. Enter to open; Space to move.

- The total includes failed tasks. Leave out zero counts, and leave out milestones if there are none.
- With no tasks, say `no tasks yet`. When the Mission has ended, say `done` or `failed` instead of the phase.
- Use `task` and `milestone` when the total is 1.
- When any task is waiting, the card must show the live `needs human` badge. Amber never carries that message alone.
- Keyboard, drag and select behavior don't change.

**Motion [not drawn]:** a brick that settles fades in over 160ms with `--ease-decelerate`. Nothing else moves. With reduced motion, there's no fade.

## 8. Data

`Card` in `src/lib/cave-board-types.ts` has no Mission data today. This is what the card needs to draw itself. Where it comes from is an engineering decision.

```ts
type MissionSummary = {
  crowns: string[];            // familiar IDs in seat order, 1 to 3
  phase: "scoping" | "swarming" | "converging" | "closing";
  outcome?: "done" | "failed"; // set once the Mission ends; replaces the phase
  counts: { settled: number; working: number; waiting: number; queued: number; failed: number };
  workingBy: number[];         // seat index for each working task
  milestones: { done: number; total: number };
};
// On Card: mission?: MissionSummary. Without it, the card is an ordinary card.
```

- **Outcome comes from the data.** The card never guesses it from the counts.
- `counts.waiting > 0` must also turn on `needsHuman`.
- Renamed since v1: `summoned` is now `queued`, and `washed` is now `failed`. `settledBy` is gone from the card. The Mission room still needs it.

## 9. Ready to merge when

1. A card without `mission` renders exactly as it does today, including in select mode.
2. All six mockup cards match in dark and light: scoping, waiting on you, converging, done, failed, and over budget with overdue and selected.
3. `resolveCrownTiers`: Nova, Cody → normal, normal. Sage, Echo, Cody → normal, clash, normal. Salem, Astra → normal, clash. An unknown familiar gets the neutral fallback.
4. Brick math: 40 tasks give 40 bricks, 41 settled tasks give 21 bricks at `r = 2`, and the §3 example gives 33 at `r = 3`.
5. Settled bricks contain no crown color.
   Queued bricks, open milestones and the ground line use `--text-secondary`.
6. Finished milestones sit only on settled bricks.
7. The label matches §7 for: no tasks, one task, waiting, done and failed.
8. Every token exists in both modes and matches `crown-colors.json`.
9. Crown, sand, amber, ember and Psyche tokens appear only in Mission components.
10. `board-card-chip-diet.test.ts` and `board-bulk-select.test.ts` still pass.
    `board-card-stack.tsx` (phones) is unchanged.
11. Lucian reviews screenshots from the running app, in Inter, in one dark and one light theme. The mockup used system fonts, so text widths may shift.

## 10. Decisions and known limits

**Decided by Val, 2026-12-24**
1. **Outline color.** Queued bricks, open milestones and the ground line use `--text-secondary`, not `--border-strong`. `--border-strong` fell to 2.33:1 (selected card, Codex light). The outlines look slightly stronger than the 2026-12-12 PNG. The HTML mockup has been updated.
2. **Desktop first.** This spec covers `KanbanCard` in `src/components/board-kanban.tsx` only. Phones use `src/components/board-card-stack.tsx`, where a Mission renders as an ordinary card for now. A phone Mission card is a separate design, to come after desktop ships.

**Known limits**
- In Claymorphism light, sand (2.92:1) and amber (2.94:1) just miss 3:1 on selected cards.
- Medium priority follows the theme accent, which is close to the moon's lavender by default. The moon relies on its shape and the phase word.
- The high-priority bar is close to amber. The half-filled brick and the `needs human` badge carry the difference.
- A card with both a `needs human` badge and a `No project` chip probably overflows the top row. This is estimated from widths, not tested. Check it during the build.

**Separate from this work:** the checkbox also covers the badge on ordinary cards, according to the code. It hasn't been confirmed in the running app.

**Not part of this card:** swarm motion, the moat and drawbridge, and who built each brick. Those belong to the Mission room.
