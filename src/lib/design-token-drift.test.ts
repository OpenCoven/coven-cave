// Design-token drift gate — Cave UX P3 (Sage's 2026-07-03 audit).
//
// The design-language shipping checklist (docs/coven-design-language.md §9,
// rule 1) is "tokens only — no hardcoded colors, radii, or font sizes". This
// gate keeps that contract enforceable in two tiers:
//
//   1. ZERO TOLERANCE for on-scale literals: running the codemod
//      (scripts/codemods/tokenize-css.mjs) over every in-scope CSS file must
//      be a no-op. A `font-size: 12px` that should be `var(--text-sm)` fails
//      here — fix by running:  node scripts/codemods/tokenize-css.mjs
//
//   2. RATCHETS for the judgment categories (off-scale px values, hex colors
//      outside token definitions, inline TSX style objects). These can only
//      go DOWN. If you add one deliberately (e.g. a genuinely dynamic inline
//      style), lower-or-equal is enforced — raise the baseline in the same
//      PR and say why. When you reduce drift, lower the baseline to bank it.
//
// The codemod's px→token tables are pinned against the live definitions in
// src/app/globals.css, so a token retune fails loudly instead of letting the
// codemod silently rewrite to stale values.
//
// RUN THIS FILE WITHOUT THE CSS FACADE HOOK. This gate measures the PHYSICAL
// CSS tree, so scripts/run-tests.mjs deliberately runs it without
// `--require ./scripts/css-source-contract-hook.cjs` (RAW_SOURCE_SCANNER_TESTS).
// Under the hook — the incantation every OTHER source-contract test wants —
// fs.readFileSync inlines import facades and every imported sheet is counted
// twice, inflating the ratchets ~1.6x into convincing but bogus "went UP"
// failures. The guard below fails fast instead (cave-d1a0p).

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import cssContract from "../../scripts/css-source-contract.cjs";

// Self-defense: compare a facade read through (possibly patched) fs against
// the contract module's raw reader, which bound the original readFileSync
// before any hook could patch it. A mismatch means the facade hook is active
// and every number this gate would produce is wrong.
{
  const probe = new URL("../app/globals.css", import.meta.url);
  // assert.ok, not assert.equal: on failure the message is the diagnosis —
  // dumping two copies of the expanded stylesheet as a diff would bury it.
  assert.ok(
    readFileSync(probe, "utf8") === cssContract.readRawCssSync(probe, "utf8"),
    "design-token-drift.test.ts must run WITHOUT --require ./scripts/css-source-contract-hook.cjs " +
      "(see RAW_SOURCE_SCANNER_TESTS in scripts/run-tests.mjs). The facade hook inlines CSS imports, " +
      "double-counting every imported sheet and inflating the ratchets with false drift. " +
      "Run: node --experimental-strip-types --import ./scripts/test-alias-register.mjs --test src/lib/design-token-drift.test.ts",
  );
}

import {
  tokenizeCss,
  cssFilesInScope,
  FONT_SIZE_TOKENS,
  SPACE_TOKENS,
  RADIUS_TOKENS,
  FONT_SIZE_PROPS,
  SPACING_PROPS,
  RADIUS_PROPS,
  SANCTIONED_FONT_SIZE_LITERALS,
  EXEMPT_MARKER,
} from "../../scripts/codemods/tokenize-css.mjs";

// ── ratchet baselines ────────────────────────────────────────────────────────
// Only lower these (banking progress) or raise them with an explicit
// justification in your PR.
//
// ⚠️ The literals below are NOT all the effective baselines. Two entries are
// reassigned further down (`BASELINES.offScaleSpacingPx`,
// `BASELINES.inlineTsxStyles`) so their long rationale can be written as real
// comment lines rather than one unreadable trailing string — the last
// assignment wins, and the value in this object is history. Read the effective
// figure from `ratchet()`'s own output, or from the assignment if one exists;
// the object literal alone will mislead you (flagged in review on #5284).
//
// This matters more than tidiness: the one documented way this file has
// reddened `main` is someone deriving a new baseline from a stale number
// instead of measuring. Take the count from a run, never from a literal.
const BASELINES = {
  offScaleFontSizePx: 128, // -1: #5901 moves chat header metadata onto the type scale. Measured after #5464: 129; previous ceiling 137. -1: banked (cave-t16vk) — measured on main at dd72c31c68; the reclaim accumulated across earlier merges rather than from one identifiable change, which is exactly why it went unbanked. -1: banked — Threaded Reading Room removes Research Reader's duplicated 31px base document title; the shared tokenized reader now owns the title scale. -2: banked — the familiar-analytics workbench rebuild ("Familiar Analytics.dc.html" handoff, cave-l4ttp) ships every size in the new sheet on the type scale, and retiring the old scrolling page's hero/KPI/section chrome reclaimed two off-scale sizes outright. -5: banked — the GitHub triage stream + detail rebuild ("Cody Github.dc.html" handoff) ships every size in both new sheets on the type scale, and retiring the table + the old glass masthead reclaimed their off-scale sizes outright. // -5: banked — the GitHub card composer ("Final Card Components.dc.html" handoff, cave-076kh) ships fully on the type scale, and rebasing onto current main reclaimed the rest. +1: chat session redesign (Chat.dc.html 2a) — the assistant turn's serif familiar name keeps the design's 18px step, between --text-lg 16px and --text-xl 20px; every other size in the new session-chrome sheet is on the type scale (the new-session hero uses a clamp off the display size). 10.5px/11.5px/… — need per-case renormalization to the type scale (banked: canvas-editor.css on the type scale; familiar-tab retokenized the old hero/section styles; research-desk tabs shipped fully on the type scale, -3; familiar-tab five-section rebuild shipped fully on the type scale, -1; projects access page rebuild shipped fully on the type scale, -2). +1: Research Reader (Research Reader.dc.html handoff) — the EB Garamond findings hero <h1> keeps the design's 31px display size (between --text-display 28px and the next step); every other reader font-size uses the type scale and compact mono labels use the `font:` shorthand. -3: orphaned skill-browser removal reclaimed its off-scale sizes. -2: Phone control-sheet extraction replaced the legacy block with section-local tokenized CSS.
  offScaleSpacingPx: 1633, // -8: banked — Threaded Reading Room removes Research Reader's duplicated fixed prose insets and heading/list spacing; shared token gutters and rhythms now own those values. +2: the Coven redesign's earlier-runs history fold ("Coven - Redesign.dc.html" §6, cave-424zv). The fold's byline-to-text gap snapped to --space-1 in this PR; what remains is two of the 1/2px micro-mark family already banked below: `gap: 2px` between the 9px status glyph and its label (--space-1 separates an icon from its own word, which is exactly what a status chip must not do), and `margin-top: 1px` optically aligning the 20px history avatar with the first line of its text. Every other spacing value in the new block is on --space-1..-3, and every font-size and radius is on scale. // +8: Coven redesign ("Coven - Redesign.dc.html" handoff, cave-95urm) — the frame's 5/6/7/9/10/11/13/14/15/18/22/26px paddings and gaps were ALL snapped to --space-1..-6 in this PR, so what remains is only the 1/2px micro-mark family the analytics, Chart Room, Weaves, Review Deck and GitHub-composer handoffs already banked: `gap: 1px` on the roster and stop-menu rows (--space-1 turns a dense list into a stack of cards, and the roster is a rotation you read top-to-bottom), 2px of left inset on the avatar-leading pills in the stepper and the routing preview (the avatar must sit flush inside its pill; 4px detaches it into a floating dot), the 2px name-to-body nudge in the mode explainer, the 2px separator nudge between sequence chips, and 1px of vertical padding on the tool-call code chip, which is 18px tall. Every font-size and radius in the new sheet is on scale, so those two ratchets are unchanged. // measured, not derived: 1631 is the count on this branch merged with main, which is what CI scans. The previous 1630 here was main's 1646 baseline minus this PR's 16 reclaimed — but that baseline carried 15 of stale headroom (main's real count is 1631), so subtracting from it understated the floor by one and reddened the merge commit while the branch alone passed. Re-measure after the base moves; never derive a baseline from another baseline. // -16: banked — the Coding Desk rebuild and the PR reader (cave-0rcku, cave-l82dm) are token-only stylesheets, and retiring the context dock's CSS took its off-scale insets with it. -8: banked — the siderail parity work: one --rail-pad inset across both rails and one vertical rhythm retired the containers' own 6px/8px/10px literals along with the forked header chrome. -6: banked — the siderail's shared header plus the one-inset cleanup: the Home nav scroll, the section tabs and the footer now all read var(--rail-pad) instead of their own 6px/8px, so the rail lines up in both rooms and three literals went with it. -5: banked — the siderail's shared header (cave sidebar parity) replaced the two hand-copied Home/Chat header blocks with one .rail-header sheet, so the forked off-grid paddings and gaps went with them. +1: live call transcript (cave-zr9dx) — the spoken-word highlight's `padding: 0 2px`. The <mark> tints the words the familiar is voicing INSIDE a turn bubble that is already tinted, so the run needs a hair of inline padding or the tint touches the glyphs on both sides; --space-1 (4px) at that scale reads as a gap in the sentence, which is the one thing a mid-sentence highlight must not do. Same micro-mark family the Chart Room, Weaves, Review Deck and GitHub-composer handoffs banked. Every other spacing value the call overlay added — 5 gaps, 3 paddings and the reply form's stack — snapped to --space-1/-2/-3 in this PR, so the sheet went +1 rather than the +11 it started at. // -65: banked — the familiar-analytics workbench rebuild (cave-l4ttp) snapped the mock's 5/6/7/9/10/11/13/14/15/18/22/26px paddings and gaps to --space-1..-6 across the whole new sheet, and retiring the old page's section/KPI/hero chrome reclaimed the rest. What remains in the sheet is only the 1/2/3px micro-mark family (badge padding, tick nudges) the earlier handoffs already banked. +4: GitHub triage stream + detail rebuild ("Cody Github.dc.html" handoff) — the mock's 5/7/9/10/11/13/14px paddings and gaps were ALL snapped to --space-1..-4 in this PR, so what remains is only the micro-mark family the Chart Room, Weaves, Review Deck and GitHub-composer handoffs already banked: 6px glyph-to-label gaps (8px separates an icon from its word, which is exactly what a stage badge, a signal chip and a gate label must not do), 6px inline padding on the 17-19px stage badges and row verbs (--space-2 turns a 17px pill into a lozenge), and the 2/3px nudges on the signal strip, the peek margin and the facts column. Retiring the table and the old glass masthead reclaimed most of what the two new sheets added, which is why this is +4 rather than the +40 they started at; every font-size in both sheets is on the type scale (-5 banked above) and tokenize-css.mjs is a no-op over them.
  // +1: the saved GitHub repository modal ("GitHub Repo Modal.dc.html" handoff,
  // cave-3aww3) — the file rail's loading skeleton stands a 12px square where
  // each row's 13px file glyph will land, and 3px is the only step that reads
  // as a rounded ICON placeholder: --radius-sm (6px) is half of 12 and turns
  // the square into a dot, which is the one shape a file icon must not be.
  // Same short-solid-mark family the activity lattice's 10px year swatches,
  // the GitHub signal strip's 4px bars and the Chart Room's project dots
  // banked. Every container corner in the sheet uses
  // --radius-sm/-control/-card/-panel/-pill.
  // +3: the X Comms room ("X Comms v2.dc.html" handoff, cave-2enyt) — three
  // short solid marks, the same family the research-desk, Research Reader,
  // daily-report, Chart Room and GitHub signal-strip entries banked: `1px` on
  // the thread connector, a 2px-wide vertical stroke where --radius-sm is
  // three times the bar's own width; `1px` on the follower-activity bars, which
  // are a few px wide inside a 24-column chart; and `3px` on the slot picker's
  // heat cells, which are ~10px wide and turn into dots at --radius-sm — a
  // heat MAP whose cells read as dots stops reading as a grid. Every container
  // corner in the sheet uses --radius-sm/-control/-card/-panel/-pill.
  offScaleRadiusPx: 218, // -1: banked — the Memories overhaul (#5721); main measured 220 at 170a52afb. Measured after #5464: 220; previous ceiling 235. -1: banked (cave-t16vk) — cave-dkdev tokenized the chat progress bar's two literal 2px radii to var(--radius-pill) (at 3px tall a pill radius IS the rounded end, and .cave-chat-context-stat__meter one strip above sets that precedent) and deliberately left the ceiling alone, because that branch measured a DIFFERENT count than its own merge commit did — its base predated a radius main had since gained. Banking on a number only a branch has seen is what this file's offScaleSpacingPx note records reddening a merge. The count is now taken from main itself at dd72c31c68, so branch and merge are the same measurement and the figure is safe to bank. // +1: cave-noz1s — the activity lattice's ~10px year swatches use a 2px radius because --radius-sm turns them into circles; same short-solid-mark exception family as the Chart Room and GitHub signal strips. -2: banked — the same shared-header extraction retired the Chat rail's hardcoded 10px New-chat radius (and its switcher twin) in favour of var(--radius-control), which is the drift that made the two rails visibly disagree across themes. +1: GitHub triage stream ("Cody Github.dc.html" handoff) — the row's three-segment signal strip paints 4px-wide bars, and a 1px radius is the only step that reads as a rounded mark rather than a lozenge; --radius-sm turns a 4px bar into a dot. Same short-solid-mark family the research-desk, Research Reader, daily-report and Rituals-sparkline entries banked. The strip's 2px track/fill radii reuse the existing budget-meter step, every container corner in the new stream and detail sheets uses --radius-sm/-md/-lg/-control/-pill/-panel, and both sheets went DOWN on spacing and font-size in the same PR. // -2: banked after the chat-detail merge removed two off-step radii. +4: Chart Room v2 (cave-iuc8h) — the 2px project dot and its 3px large variant, plus the 2px progress track and its fill: short solid marks 6-10px across, the same family the research-desk, Research Reader, daily-report, Projects and GitHub-composer handoffs banked (--radius-control 8px reads as a full circle at that size, which is the one shape a square project swatch must not be). Every container corner in the sheet uses --radius-sm/-md/-control/-pill, and the dependency port is a true 50% circle. // +6: chat session redesign (Chat.dc.html 2a/2b) — the context row's 6px mono chip and 4px stat cell, the group headers' 4px count pills and the rail row's 2px state tick: short compact marks between --radius-control 8px and square. Every container corner uses --radius-card/--radius-panel/--radius-pill. 4px/6px/10px/14px/… radii between the sanctioned steps. +5: research-desk 2px/4px accent-mark radii (short solid marks, not container corners). -5: projects access page rebuild removed the hub's off-step radii. +1: Research Reader accent-mark radius (the section-heading 2px tick, same short-solid-mark family as the research desk). -3: orphaned skill-browser removal reclaimed its off-step radii. -3: Phone control-sheet extraction replaced the legacy block with section-local tokenized CSS. +8: daily report redesign (2a handoff) — the chaptered-day surface's 1/2/3/4px radii on short solid marks (week-strip activity bars, streak pips, swimlane segments and merge ticks, the spine's accent rail), the same short-mark family the research-desk and Research Reader handoffs banked; every container corner snapped to --radius-control/-card/-panel/-sm in the same PR. -2: Canvas page redesign (Canvas.dc.html handoff) — the gallery card's 10px corner and the inspector swatch's `50%` circle snapped to --radius-card and --radius-pill. +3: Projects access refresh — the 5px radius on the card select-checkbox (17px) and the two 18px icon buttons (disclose, gear); --radius-control (8px) reads as a circle at those sizes. Every container corner in the new sheet uses --radius-control/-card/-pill. +1: the Routines inbox daily-report row's 24-bar merge sparkline, same short-solid-mark family (a 3px-wide bar cannot take a scale radius). +8: GitHub card composer (cave-076kh) — the composer's 4px chips (reactions, assignee/label chips, gate-row actions, scope chips, toolbar buttons) and 3px segment thumbs (Write/Preview, merge method, verb mode), the same short-compact-mark family the research-desk, Research Reader, daily-report and Projects handoffs banked; --radius-control (8px) reads as a pill at a 19-22px chip height. Every control corner uses --radius-sm (the design's own "5-6px control" band) and every container --radius-control/--radius-pill.
  hexOutsideDefinitions: 0, // hex in render CSS (token definitions excluded) — -104: cave-gyh2 chunk 1 (dropped stale var(--token, #hex) fallbacks; mapped accent/danger/success fills to their semantic foregrounds; promoted --color-success-foreground and the codex --cv-* strays). -1 banked in the design-doc reconcile PR (cave-kf3x). -51: cave-yxiz chunk 2 zeroed the ratchet — document grounds (sketch/preview/thumb/QR) now share the fixed --surface-paper token in foundations.css; GitHub state badges promote --gh-merged/--gh-merged-ink and pair open/closed with the semantic status foregrounds; profile-card strays joined the --pfc-* palette; the magic-cast spell art promotes --spell-violet/--spell-core; QR ink, dashboard mark ink, and the avatar photo-overlay ink became local definitions; and pure shade/alpha arithmetic in color-mix()/mask gradients uses the CSS black/white keywords (sanctioned: they're mix anchors, not colors — matching the pre-existing keyword usage in dashboard.css and surface-compact-calendar.css). New hexes belong in token definitions; keywords are only for mix/mask arithmetic.
  inlineTsxStyles: 281, // +64: vendoring Beautiful UI (cave-qq3dt) — 19 upstream showcase components under src/components/ui/beautiful/, MIT, from beautifului.dev. Every one of the 64 is runtime-derived, and that is checked rather than asserted: coven-design/no-static-inline-style is AST-accurate about exactly this question and reports zero findings across the directory, so nothing here is a static presentation value that a class could have held. What they carry is per-item animation delays (the loader's nine-cell wavefront, the thinking trace's staggered step reveal, the context-card cascade — each cell/step/card gets index * N ms, so the value is positional and there are as many as there are items), measured layout coordinates (the selection bar anchors to the last client rect of a live text selection and re-places on every resize and on every streamed word), per-datum colours threaded into CSS custom properties (CRM tag hues, insight legend swatches, filter dots — editable data, so no token can name them), and animated dimensions read from the DOM (the selection bar tweens between two measured intrinsic widths). The static ones upstream shipped did NOT come here: the spinner ring's fixed 24px box became size-6, and the codemod hoisted the loader's shimmer gradient, background-size and animation shorthand out of a style object into arbitrary utilities, which is why this is +64 rather than the +70 the raw import started at. // +2: the chat run rail ("Coven Cave - Chat Session" handoff, cave-w716g) sizes two proportional bars from per-run measurements — each timeline segment is that tool call's share of the run's total tool time, and each tool-mix segment is that category's share of the call count. Both are computed per conversation from the turns on screen, so a stylesheet can hold the track and the tints (run-rail.css does) but not the number. Nothing else the rail adds is inline: every colour, size and spacing value is class- or token-driven. // +4: the Coding Desk rebuild ("Cody Code Reading v2.dc.html" handoff, cave-0rcku) adds four numbers no stylesheet can hold: the review rail's USER-DRAGGED width, the two segments of its added/removed bar (each a percentage of that session's own diff), and the terminal drawer's animated height. The fixed constants from the same frame — the 272px tree column and the 28px collapsed spine — deliberately did NOT come here; they are layout constants and live in surface-code-room.css. +3: Research Desk rebuild ("Research Desk App.dc.html" handoff, cave-na7oc) binds three custom properties that only exist at render time: `--research-progress` (the stepper wash's width, a fraction of settled phases), `--research-bound-fill` (each bound reading's meter, a fraction of that mission's own budget) and `--research-queue-width` (the run queue's user-dragged, persisted pixel width). All three are per-mission or per-user measurements — a stylesheet can hold the ramp and the track, but not the number. Everything else the four new/rebuilt research sheets add is class-driven. +1: Sessions surface rebuild ("Chat Session - Prototype.dc.html" handoff, cave-n3jg2) passes `--row-tint` per familiar; the tint is editable user data, so no token can express it. -1: reverting the summoning rite removes its dynamic `--stone-scale` model property. The rest of the inline-style budget is unchanged: remaining sites are still dynamic percentages, measurements, runtime colours, and layout coordinates carried into CSS custom properties rather than static presentation.
};

// Product recovery banks the consolidated rail, analytics, profile, memory, and chat spacing cleanup.
// +1: the desktop chrome refresh (#4791) — `padding: 0 1px` on
// .code-terminal-carousel__index in surface-code-room.css. The index is a
// --text-2xs mono digit in a pill pinned to the bottom-right corner of a
// terminal carousel tile, --space-3 wide and --space-3 tall; --space-1 (4px)
// of inline padding would more than double it and turn a corner marker into a
// lozenge sitting over the tile's content. Same 1/2px micro-mark family the
// Chart Room, Weaves, Review Deck, GitHub-composer and live-transcript
// handoffs banked above. It is the ONLY off-scale spacing value that whole
// commit added — measured file by file against dec4f93f9^, everything else it
// wrote to desktop-chrome.css, surface-code-room.css and
// workspace-context-switcher.css is on --space-1..-6 or a named token — and
// tokenize-css.mjs is a no-op over all three, so tier 1 stays clean.
// -1: the compact Research mode picker replaces an off-grid spacing literal
// with the shared control rhythm.
// +1: the calendar's cron density strip (cave-aa10e, "Rituals Redesign.dc.html"
// CALENDAR TAB) — `gap: 2px` between the six four-hour bands. This is the one
// spacing value in the new block that is not on scale, and --space-1 is the
// wrong answer for it: at six bands inside a week column that can be as narrow
// as 80px, 4px gaps spend a quarter of the strip on the spaces between bars,
// and the strip stops reading as one chart and starts reading as six. It is
// the same 1/2px micro-mark family the Chart Room, Weaves, Review Deck and
// GitHub-composer handoffs already banked above, for the same reason each time.
// Everything else the strip adds IS on scale: the band ramp is --space-1..-6
// (the frame's 4/9/14/19/24/29 is the same even ramp off the scale, and a
// density chart only needs its steps even), the row is --space-8, and the
// padding and label gaps are --space-1/-2. Heights do not reach this ratchet
// anyway — SPACING_PROPS is padding/margin/gap — so the ramp was snapped for
// its own sake rather than to move this number.
// measured, not derived: 1608 is the count on this branch rebased onto
// cae54fb6e5, which is what CI scans. Measured 1607 before the rebase, because
// the branch predated its own live-run-card merge; re-measure after the base
// moves, never derive a baseline from another baseline.
// +2: the project picker's option rows (cave-ocy8) lead with an expandable
// avatar as a sibling zoom button, and the row wrapper owns the menuitem's
// inset so the tile lines up exactly where the leading slot sat. It mirrors
// the shared .ui-popover-item inset (6px 10px) — itself already banked drift
// above — and --space-1/-2 (4px/8px) would misalign the avatar rows against
// the icon rows in the same list, so the value is genuinely off-scale by
// design (docs/coven-design-language.md §9 rule 1). Everything else the rows
// add (the avatar-to-text gap) is on --space-2.
// -4: banked (cave-t16vk) — measured on main at dd72c31c68. Accumulated across earlier merges;
// no single change is creditable, which is how it stayed unclaimed.
// +11: the saved GitHub repository modal ("GitHub Repo Modal.dc.html" handoff,
// cave-3aww3). The mock's 5/6/7/9/10/11/13/14/15/18/22/26/30px paddings, gaps
// and margins were ALL snapped to --space-1..-8 in this PR — 99 declarations
// rewritten — so what remains is only the 1/2/3px micro-mark family the
// analytics, Chart Room, Weaves, Review Deck, GitHub-composer, Coven-redesign
// and live-transcript handoffs already banked:
//   · `gap: 3px` between the repo slug and its description, and `gap: 2px`
//     between the two content-pane toolbar buttons — --space-1 (4px) breaks a
//     two-line identity block into two separate blocks, which is the one thing
//     a single identity row must not look like.
//   · `padding: 3px 6px`/`3px 5px`/`3px 7px` on the meta line's copy-URL
//     button, its commit chip, the breadcrumb crumbs and the help-sheet kbd —
//     all 18-21px tall, where --space-1 of block padding turns a mono label
//     into a lozenge and pushes the 18px meta row off its own line height.
//   · `padding: 2px 8px` on the visibility badge (the modal's only bordered
//     pill, --text-2xs) and `padding: 2px 8px 16px` on the file rail's scroll
//     box, whose 2px of top inset is what stops the first row's focus ring
//     clipping against the filter above it.
//   · `margin-top: 2px` optically centring the 26px GitHub glyph against the
//     slug's cap height, `margin-top: 1px` doing the same for the truncation
//     band's 12px warning icon against its first text line, and `margin: 0 2px`
//     on the breadcrumb separator, which is a single `/` glyph between two
//     buttons that already carry their own inline padding.
// Every font-size in the new sheet is on the type scale (the slug takes
// --text-xl rather than the mock's 19px), every radius is on the radius scale,
// and tokenize-css.mjs is a no-op over the file. Measured at 1617 on this
// branch MERGED WITH main at 2c8ad9542 — which is what CI scans — rather than
// derived from the 1606 figure below.
// +9: the X Comms room ("X Comms v2.dc.html" handoff, cave-2enyt). The frame's
// 2/3/5/6/7/9/10/11/14/22px paddings and gaps were ALL snapped to --space-1..-6
// in this PR, so what remains is only the micro-mark family the Chart Room,
// Weaves, Review Deck, GitHub-composer, live-transcript and cron-density
// entries already banked:
//   · `gap: 1px` drawing a hairline, not a space — the queue row's inline
//     approve/decline pair sits on a --border background and the 1px gap IS
//     the divider between them; --space-1 would open a visible slot in a
//     28px-tall control.
//   · `gap: 1px` between rows in the revisions popover and the tone menu, the
//     same dense-list case the Coven redesign's roster and stop-menu banked:
//     --space-1 turns a scannable list into a stack of cards.
//   · `gap: 2px` on the three 24-column charts — the follower-activity bars,
//     the slot picker's hour grid and its day rows. At 24 cells across a
//     376px rail (and a 640px dialog), --space-1 spends a quarter of the
//     width on the spaces and the grid stops reading as one map. Exactly the
//     calendar cron-density-strip precedent.
//   · `gap: 2px` + `padding: 2px` on the segmented control: 22px segments
//     inside a 26px track, where --space-1 of inner padding makes the control
//     30px and breaks the 26px header rhythm the account pill shares.
//   · `margin: -3px 0 0 …` pulling the 22px card disclosure back onto the
//     card header's optical top edge, and `margin-top: 2px` centring the 13px
//     state icon against its EB Garamond cap height.
// Every font-size in the new sheet is on the type scale and tokenize-css.mjs
// is a no-op over it. Measured at 1616 on this branch; main alone measures
// 1607 at 1b371730d, so the 1617 above carried 10 of stale headroom — banked
// down to the real floor plus this room's 9 rather than derived from it.
// Measured after #5464: 1522; previous ceiling 1616.
// Research Desk (#5927), reconciled with Activity #5935: measured 1494 spacing and 217 radius sites.
BASELINES.offScaleSpacingPx = 1494; // -1: banked — the Memories overhaul (#5721) put the journal day pane on the spacing scale; main measured 1512 at 170a52afb, so this is a reclaim, not headroom. -10: fullscreen voice call spacing uses the shared grid.
// -1 (#5958): banked — the floating Environment HUD (chat-environment-panel.tsx)
// is retired; its card now opens from the composer's branch chip on the shared
// popover scaffold, and the new sheet is token-only. Measured 1493 on this
// branch at origin/main cb1598389.
BASELINES.offScaleSpacingPx = 1493;
// Measured after the Home and Chat composer radius pass (#6589).
BASELINES.offScaleRadiusPx = 188;
// +5: the Review Deck cockpit ("Review Deck Cockpit v2.dc.html" handoff,
// cave-8dj4q) binds five numbers no stylesheet can hold, and no more than
// five: the two rail widths the USER DRAGS (one `style` object carrying
// --rd-queue-width and --rd-inspector-width, re-clamped against the live
// window), the two segments of the workspace header's added/removed bar (each
// a share of THIS change's own diff), the queue mix bar's per-bucket segment
// (a share of what is in view right now), and the reviewed-file progress
// fill's percentage. Every one is a per-item or per-user measurement, which is
// the same category the Coding Desk, Research Desk and chat run-rail entries
// banked above; `coven-design/no-static-inline-style` is AST-accurate about
// exactly this question and reports zero findings across the seven new and
// rewritten cockpit components. The frame's *fixed* numbers deliberately did
// NOT come here — pane minimums and initial widths are constants in
// review-cockpit.ts, and every colour, size, radius and spacing value in the
// seven rewritten stylesheets is a token: the sheets went from 15 off-scale
// spacing literals to ZERO in this PR (two named sub-grid marks,
// --rd-hairline and --rd-tight, replaced the repeated 1/2px well insets), so
// offScaleSpacingPx is unchanged rather than raised.
// -3: banked (cave-t16vk) — measured on main at dd72c31c68, same accumulation as the three above.
// +7: the X Comms room ("X Comms v2.dc.html" handoff, cave-2enyt). All seven
// are runtime-derived, and that is checked rather than asserted:
// coven-design/no-static-inline-style is AST-accurate about exactly this
// question and reports zero findings across the room's ten files. What they
// carry is per-record state colour threaded into a custom property (the
// approval card's border/icon tone and the status dots in the queue, the rail
// and the agenda — one of six states per draft, so a class per state would be
// six classes carrying one value), the operator's DRAGGED queue width, and the
// account pill's border, which crosses at the 80% API-budget threshold. The
// fixed constants from the same frame deliberately did NOT come here — the
// 376px dispatch rail, the 44px collapsed strip and the 40px header live in
// surface-x-comms.css.
// +1: the Needs-you inbox ("Coven Cave Prototype.dc.html" frame 2c, cave-21rp)
// binds ONE number no stylesheet can hold: the wait hairline under each row,
// whose width is that item's own wait as a fraction of a week. It is a
// per-item measurement that differs for every row and changes on every minute
// tick, which is the same category the chat run-rail, Coding Desk, Research
// Desk and Review Cockpit entries banked above; the track, the tint and the
// opacity all live in needs-you-inbox.css, and only the fraction is inline.
// `coven-design/no-static-inline-style` reports zero findings across the new
// component. The frame's fixed numbers deliberately did NOT come here — the
// 420px panel, the 560px cap, the 44px header/footer and the 54px row are
// constants in that stylesheet — and the sheet's three off-scale spacing
// literals were snapped to --space-1/-2 in this PR rather than banked, so
// offScaleSpacingPx is unchanged rather than raised.
// -5: retiring Review Desk removes its exclusive dynamic pane styles (#5412).
// +1: the analytics Outcomes tile (#5697) sizes its pass/fail split bar from
// the window's accepted and rejected counts through `--fa-pass`/`--fa-fail`,
// the same mechanism the Contract tile uses for its property counts. Both are
// recounted per time window at render time, so the stylesheet holds the track
// and the two tints and cannot hold the ratio.
BASELINES.inlineTsxStyles = 285; // -1: banked — the Relations graph's kind dots moved from runtime `var(${token})` styles to static classes (#5721); main measured 286 at 170a52afb.
// +1 (#5771): GraphColorDot shares each familiar's editable color across the
// explorer, selected document and legend. This is runtime data, matching the
// canvas via familiarAccent; static type colors still use existing tokens.
// +1 (#5901): ChatThreadRail width is user-resized and clamped against its
// measured container. This runtime geometry cannot be expressed by a static token.
BASELINES.inlineTsxStyles = 287;
// -3 (#5958): banked — the retired Environment HUD carried the only inline
// styles of its sheet; the branch-chip popover that replaced it has none.
// Measured 284 on this branch at origin/main cb1598389.
BASELINES.inlineTsxStyles = 284;

// Measured after retiring unused styles and consolidating shared surfaces (#6396).
BASELINES.offScaleFontSizePx = 97;
// -5 (#6920): banked. Measured 92 on this branch at origin/main 40c5243a9 (main
// itself measured 94). research-room.css moved its 8–12.5px label sizes onto
// --text-2xs/-xs/-sm, which removed two distinct off-scale sizes; the other three
// were stale headroom already reclaimed on main.
BASELINES.offScaleFontSizePx = 92;
BASELINES.offScaleSpacingPx = 1144;
BASELINES.offScaleRadiusPx = 161;
BASELINES.inlineTsxStyles = 266;
// Wave 5 Stage 7 ratchet (2026-12-30, origin/main 6ccacb547): banked unbanked
// negative drift measured on clean main (font 92->91, spacing 1144->1138,
// radius 161->159; hex=0 and inline=266 unchanged).
BASELINES.offScaleFontSizePx = 91;
BASELINES.offScaleSpacingPx = 1138;
BASELINES.offScaleRadiusPx = 159;
// +2 (#7352): the PDF viewer places each page from its own size in the file and
// the reader's zoom: the column's width and height, and each page's top, width
// and height. A stylesheet can't know those numbers.
BASELINES.inlineTsxStyles = 268;

// ── unit sanity for the codemod transform ───────────────────────────────────

{
  // On-scale literals tokenize; result is idempotent.
  const src = ".a {\n  font-size: 12px;\n  padding: 8px 12px;\n  border-radius: 999px;\n}\n";
  const out = tokenizeCss(src);
  assert.ok(out.includes("font-size: var(--text-sm);"));
  assert.ok(out.includes("padding: var(--space-2) var(--space-3);"));
  assert.ok(out.includes("border-radius: var(--radius-pill);"));
  assert.equal(tokenizeCss(out), out, "codemod must be idempotent");

  // Off-scale, zero, negative, calc/var-wrapped, and rem values are untouched.
  // font-size: 16px is the sanctioned iOS anti-zoom floor (see the codemod's
  // table comment) and stays literal too.
  const keep = [
    "  font-size: 10.5px;",
    "  font-size: 16px;",
    "  font-size: 0.875rem;",
    "  padding: 0 11px;",
    "  margin: -8px;",
    "  gap: calc(8px + 1px);",
    "  padding: var(--x, 12px);",
    "  border-radius: 6px;",
    "  line-height: 16px;", // not a tokenized property
    "  width: 12px;", // not a tokenized property
  ];
  for (const line of keep) {
    const block = `.a {\n${line}\n}\n`;
    assert.equal(tokenizeCss(block), block, `must not rewrite: ${line.trim()}`);
  }

  // Token definitions stay literal — that's where px belongs.
  const def = ":root {\n  --space-2: 8px;\n  --text-sm: 12px;\n}\n";
  assert.equal(tokenizeCss(def), def);

  // Comments (block and inline-before) are never rewritten.
  const comment = "/*\n  padding: 8px;\n*/\n.a { /* gap: 4px */ color: red; }\n";
  assert.equal(tokenizeCss(comment), comment);

  // The exempt marker is an explicit opt-out.
  const exempt = `.a {\n  font-size: 12px; /* ${EXEMPT_MARKER}: needs fixed px */\n}\n`;
  assert.equal(tokenizeCss(exempt), exempt);
}

// ── pin: codemod tables mirror the live globals.css token definitions ──────

{
  const globals = cssContract.readEffectiveCssSync("src/app/globals.css", "utf8") as string;
  const defined = new Map<string, string>();
  for (const m of (globals + "\n" + cssContract.readCanonicalUiCss()).matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
    if (!defined.has(m[1])) defined.set(m[1], m[2].trim()); // first (=:root dark) wins
  }
  // Compare the nominal scale at the browser's default 16px root. Upstream
  // spacing is rem-based so user magnification still scales the rendered UI.
  function nominalLength(token: string, seen = new Set<string>()): string | undefined {
    assert.ok(!seen.has(token), `Token alias cycle at ${token}`);
    seen.add(token);
    const value = defined.get(token);
    const alias = value?.match(/^var\((--[\w-]+)\)$/);
    if (alias) return nominalLength(alias[1], seen);
    const rem = value?.match(/^([\d.]+)rem$/);
    return rem ? `${Number(rem[1]) * 16}px` : value;
  }
  for (const [table, name] of [
    [FONT_SIZE_TOKENS, "font-size"],
    [SPACE_TOKENS, "space"],
    [RADIUS_TOKENS, "radius"],
  ] as const) {
    for (const [px, token] of table as Map<string, string>) {
      assert.equal(
        nominalLength(token),
        px,
        `${name} table drift: codemod maps ${px} -> ${token}, but globals.css defines ${token}: ${defined.get(token) ?? "(missing)"} — update scripts/codemods/tokenize-css.mjs to match`,
      );
    }
  }
}

// ── tier 1: the codemod is a no-op over the tree (no on-scale literals) ─────

const files = cssFilesInScope();
assert.ok(files.length > 10, "scanner should find the src CSS tree");

for (const rel of files) {
  const source = readFileSync(rel, "utf8");
  assert.equal(
    tokenizeCss(source),
    source,
    `${rel} has on-scale px literals that must use tokens — run: node scripts/codemods/tokenize-css.mjs`,
  );
}

// ── tier 1b: on-scale RADII, including the compressed lines tier 1 cannot see ─
//
// cave-uvwhh / #4350. Tier 1 above runs the codemod over the file, and the
// codemod is line-anchored: DECL_RE is /^(\s*)([a-zA-Z-]+)(\s*:\s*)…/, so it
// only ever sees a line whose FIRST declaration starts at column 0. This repo
// writes a lot of CSS in the compressed `.sel { a:1; b:2; }` one-liner style,
// and every declaration on such a line is invisible to the "zero tolerance"
// gate — the line does not match, so the whole line is returned untouched.
//
// That blind spot was hiding 22 on-scale radius literals (11x 8px, 10x 999px,
// 1x 12px) that should have been tokens: 162 of the tree's 1938 border-radius
// declarations sit on compressed lines. Untokenized, they are frozen at their
// literal value while every neighbouring surface rescales with the theme and
// with the corner-radius appearance setting — which is precisely the reported
// "inconsistencies with border radius across the application".
//
// Scoped deliberately to border-radius. font-size and spacing have their own
// hidden counts on these same lines; widening this gate to them is a separate,
// much larger change and belongs in its own PR (see the issue thread).
//
// The check reuses the codemod's own value logic rather than re-implementing a
// px table: each declaration is replayed as a canonical one-per-line probe,
// which is the shape DECL_RE does match, so multi-value radii ("8px 8px 0 0")
// are covered on exactly the same terms as everywhere else.
{
  const offenders: string[] = [];
  for (const rel of files) {
    const source = stripComments(readFileSync(rel, "utf8"));
    source.split("\n").forEach((line, i) => {
      if (line.includes(EXEMPT_MARKER)) return;
      for (const m of line.matchAll(/border-radius\s*:\s*([^;{}]+)\s*(?=[;}])/g)) {
        const value = m[1].trim();
        if (!value) continue;
        const probe = `  border-radius: ${value};`;
        if (tokenizeCss(probe) !== probe) {
          offenders.push(`${rel}:${i + 1}  border-radius: ${value}`);
        }
      }
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `on-scale border-radius literals must use tokens (8px -> --radius-control, ` +
      `12px -> --radius-card, 16px -> --radius-panel, 999px -> --radius-pill).\n` +
      `These sit on compressed multi-declaration lines, so ` +
      `\`node scripts/codemods/tokenize-css.mjs\` will NOT fix them — edit by hand:\n  ` +
      offenders.join("\n  "),
  );
}

// ── tier 2: ratchets ────────────────────────────────────────────────────────

/** Strip block comments so commented-out CSS never counts as drift. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

const DECL_RE = /^(\s*)([a-zA-Z-]+)(\s*:\s*)([^;]*);/;
const PX_RE = /^([0-9]+(?:\.[0-9]+)?)px$/;

function countOffScale(
  source: string,
  props: Set<string>,
  table: Map<string, string>,
  sanctioned: Set<string> = new Set(),
): number {
  let count = 0;
  for (const line of stripComments(source).split("\n")) {
    if (line.includes(EXEMPT_MARKER)) continue;
    if (line.trimStart().startsWith("--")) continue;
    const m = DECL_RE.exec(line);
    if (!m || !props.has(m[2].toLowerCase())) continue;
    for (const piece of m[4].split(/\s+/)) {
      const px = PX_RE.exec(piece);
      if (!px) continue;
      const value = Number.parseFloat(px[1]);
      if (value === 0) continue; // zero needs no token
      if (sanctioned.has(`${value}px`)) continue;
      if (!table.has(`${value}px`)) count += 1;
    }
  }
  return count;
}

function countHexOutsideDefinitions(source: string): number {
  let count = 0;
  for (const line of stripComments(source).split("\n")) {
    if (line.trimStart().startsWith("--")) continue; // token definitions are sanctioned
    count += (line.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).length;
  }
  return count;
}

const totals = {
  offScaleFontSizePx: 0,
  offScaleSpacingPx: 0,
  offScaleRadiusPx: 0,
  hexOutsideDefinitions: 0,
};
for (const rel of files) {
  const source = readFileSync(rel, "utf8");
  totals.offScaleFontSizePx += countOffScale(
    source,
    FONT_SIZE_PROPS,
    FONT_SIZE_TOKENS,
    SANCTIONED_FONT_SIZE_LITERALS,
  );
  totals.offScaleSpacingPx += countOffScale(source, SPACING_PROPS, SPACE_TOKENS);
  totals.offScaleRadiusPx += countOffScale(source, RADIUS_PROPS, RADIUS_TOKENS);
  totals.hexOutsideDefinitions += countHexOutsideDefinitions(source);
}

function countInlineTsxStyles(dir: string): number {
  let count = 0;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) count += countInlineTsxStyles(full);
    else if (entry.endsWith(".tsx"))
      count += (readFileSync(full, "utf8").match(/style=\{\{/g) ?? []).length;
  }
  return count;
}
const inlineTsxStyles = countInlineTsxStyles("src");

function ratchet(name: keyof typeof BASELINES, actual: number) {
  assert.ok(
    actual <= BASELINES[name],
    `token-drift ratchet "${name}" went UP: ${actual} > baseline ${BASELINES[name]}. ` +
      `New hardcoded values need tokens (docs/coven-design-language.md §9 rule 1); ` +
      `if this one is genuinely dynamic/off-scale by design, raise the baseline in this PR and justify it.`,
  );
  if (actual < BASELINES[name]) {
    console.log(
      `[token-drift] ${name}: ${actual} < baseline ${BASELINES[name]} — lower the baseline to bank the progress`,
    );
  }
}

ratchet("offScaleFontSizePx", totals.offScaleFontSizePx);
ratchet("offScaleSpacingPx", totals.offScaleSpacingPx);
ratchet("offScaleRadiusPx", totals.offScaleRadiusPx);
ratchet("hexOutsideDefinitions", totals.hexOutsideDefinitions);
ratchet("inlineTsxStyles", inlineTsxStyles);

console.log(
  `design-token-drift: ok (codemod no-op over ${files.length} css files; ratchets ` +
    `font=${totals.offScaleFontSizePx} space=${totals.offScaleSpacingPx} radius=${totals.offScaleRadiusPx} ` +
    `hex=${totals.hexOutsideDefinitions} inline=${inlineTsxStyles})`,
);
