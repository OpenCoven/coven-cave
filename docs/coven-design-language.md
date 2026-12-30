# Coven design language

The consolidated reference for how Coven Cave looks, moves, speaks, and behaves —
written from the shipped product, with citations, so it stays verifiable. The
token contract itself lives in code — `src/styles/globals/foundations.css` (the
annotated token contract) plus per-theme overrides in
`src/styles/globals/themes.css`; `src/app/globals.css` is only the import
facade over the `src/styles/globals/*` modules — and on the live reference page
at `/aesthetic`; per-surface decisions live in `docs/superpowers/specs/`
(`docs/specs/` is the frozen predecessor — see its README). This document
ties them together and codifies the rules that were previously only implicit.
Factual claims below (palette counts, token values, cited paths) are pinned by
`scripts/ui-consistency.test.mjs`, so drift fails CI instead of accumulating.

**Code is authoritative for implemented visual and token behavior.
Section 10 is authoritative for interface language; tracked product deviations
are migration debt, not precedent. Reconcile every mismatch rather than
letting it drift.**

---

## 1. Brand foundations

- **Coven uses neutral surfaces and lavender accents.** The default palette is the OpenCoven UI v2 canon in both modes: graphite structures, lavender acts (§2). All shared components consume the surface and type roles below. Light mode has its own contrast adjustments and every one of the 7 theme palettes ships both modes.
- **One palette, two vocabularies.** Tokens exist under shadcn-style names
  (`--background`, `--card`, `--muted`) *and* semantic aliases (`--bg-base`,
  `--bg-raised`, `--border-hairline`, `--text-*`). They resolve to the same
  colors (`src/styles/globals/foundations.css`). New CSS should prefer the
  semantic aliases.
- **State tints derive from semantic colors** using oklch mixing:
  `color-mix(in oklch, <token> N%, transparent)` (see §3).
  `color-mix()` needs Chrome 111 or Safari 16.2. The build targets Chrome 111
  and Safari 16.4 (Next's default browser list), so each mix ships once, with
  no fallback: `scripts/postcss-drop-color-mix-fallback.cjs` removes the pair
  Tailwind would otherwise write.
- **The accent is presence first, call-to-action sparingly.**
  `--accent-presence` (`#b3a7e6` dark / `#5d4d9f` light — "Coven
  Lavender") marks familiar presence — presence dots, the health strip — and
  may tint **at most one designated primary CTA per surface**. A primary is a
  **quiet primary**, never a solid block of accent: a top-lit accent tint
  (16% → 8%), one accent-tinted hairline, `--text-primary` ink with the glyph
  in the accent, and a soft lift on hover (#7116). New chat set the recipe;
  `Button variant="primary"`, `IconButton variant="primary"` and the
  `.cave-action-primary` class for hand-made buttons all share it, from
  `primitives.css`. The `--accent-presence` + `--accent-presence-foreground` +
  `--accent-presence-hover` trio (WCAG-AA pair, cave-c7hy) stays for the rare
  solid mark that must carry text, such as a selected day. Never for secondary
  buttons, links, or decorative color: the brand color signals that something
  is alive, or the one thing to do next.
- **Desktop-app density.** Body baseline is **13px** (`--text-base`), labels
  go down to 10-11px, and `--text-muted` is deliberately tuned to
  clear AA at those sizes on the full palette roster (a11y audit 2026-07,
  `src/styles/globals/foundations.css`). Density is a feature; illegibility
  is a bug.

### OpenCoven UI component ownership

The version of `@opencoven/ui` pinned in Cave’s manifest and lockfile supplies shared component implementations and the public Coven presentation. The specimen and Cave import the same `@opencoven/ui/coven.css` stylesheet. Cave maps the public roles to its existing surface tokens and owns the alternate palettes, user appearance preferences and locally bundled font files.

Use the package’s public component subpaths for shared rendering. Keep an adapter in `src/components/ui` when callers depend on Cave field descriptions, focus restoration, keyboard shortcuts, announcement policy or the native shell. Product state, workspace access and network requests belong in Cave. An upstream package release is the unit of production updates.

Run `pnpm dev:ui /path/to/OpenCoven/ui` from the consumer worktree to watch upstream edits locally. Normal builds use the pinned artifact in `vendor/opencoven-ui`. See [the component update workflow](workflows/canonical-ui.md).

### Inline disclosure inventory

Use `Disclosure` for a button-shaped summary that reveals content in place. Pass a concise label and, when the caller has one, a meaningful status or count in `preview`. The shared button exposes its expanded state and supports Enter and Space. Standard disclosures render one public OpenCoven Card with a CardContent panel. Transcript and streaming rows use DisclosurePanel when their surrounding conversation already provides a surface. Escape closes the innermost open disclosure and returns focus. The expanded panel uses the same radius, surface, spacing, and focus tokens across appearances.

Compose each disclosure body from shared parts. Use `DisclosureStatusCards` for current state and timestamps, `DisclosureFacts` for labelled values, `DisclosureList` for rows, and `DisclosureSection` for narrative, forms, or technical output. Use `DisclosureNote` for interpretation and `DisclosureActions` for footer buttons. Inline form actions use Cave’s `Button` variants. The UI consistency check enforces these boundaries in production JSX. Status cards stack on narrow containers and long values wrap inside the card.

| Category | Surfaces |
| --- | --- |
| Activity and history | Home activity details, settled sessions, additional observations, device access history, flow execution history, and session trace payloads |
| Setup and recovery | First-use guidance, familiar creation, setup diagnostics, installation output, shell alerts, phone pairing, and release notes |
| Work and decisions | Board proposals and verification, task creation options, recommendation checks, composer rationale, revision conflicts, and marketplace diagnostics |
| Content and configuration | Journal automation and entry errors, familiar note backfill, familiar capabilities, vault storage options, chat document metadata, and filesystem tool parameters |
| Parent-controlled sections | The dashboard heatmap and familiar roster use `DisclosureButton` to keep existing state and adjacent controls. |

Specialized Home observation rows and chat transcript, progress, and tool rows keep their own summary layouts for identity, live status, and lazy loading. The compact chat context trigger opens an action panel. Selection menus use the existing menu, listbox, or select primitives.

## 2. Token contract (summary — authority is `src/styles/globals/foundations.css` + `/aesthetic`)

Coven's own colours follow the OpenCoven UI v2 canon: graphite structures,
lavender acts. They live in the `html:root[data-theme="coven"]` blocks of
`foundations.css`; `:root` is the shared base the other palettes inherit from.
`src/lib/coven-canon-palette.test.ts` pins every role to its canon value.

### Surfaces (Coven)
| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg-base` | `#131313` | `#f7f6f8` | page background |
| `--bg-panel`, `--bg-raised` | `#1b1b1b` | `#ffffff` | shell and sidebar floor, cards, panels |
| `--popover` | `#1b1b1b` | `#ffffff` | menus, tooltips |
| `--bg-elevated` | `#232323` | `#f0eef2` | quiet fills, dropdowns |
| `--bg-hover` | `#2c2c2c` | `#e6e1ee` | hovered and selected rows |
| `--bg-subtle` | 72% raised-surface mix | same | inline fills: chips, keycaps, recent-search pills |
| `--bg-sunken` | 88% base-toward-black mix | 96% | recessed wells: sticky strips, modal inputs |
| `--code-surface` | `oklch(0.12 0.012 280 / 92%)` | same | fixed "ink" for code |

Coven's tinted neutrals are written `oklch(L C var(--graphite-hue))`. Keep
that form when you add one: Chromium drops the hue of a low-chroma hex when
`color-mix()` converts it, and the mix comes out pink.

Elevation is expressed by **stepping lightness up the same hue**, not by
shadows alone. A popover is lighter than a card is lighter than the page.

### Text
`--text-primary` (`#f1eff4` dark / `#1c1a21` light) › `--text-secondary`
(`#c0bbc7` / `#56515d`) › `--text-muted` (`#9c97a4` / `#65606c`). Three tiers;
don't invent a fourth. The shared base mixes `--text-muted` from each palette's
own foreground, `color-mix(… 72%, transparent)` dark / 76% light, because lower
mixes failed AA at 10-11px.

### Semantic state
`--color-success` (green 158) · `--color-warning` (amber 78) ·
`--color-danger` (red 24) · `--color-info` (= accent). Each has a `-soft`
partner. Light mode retunes all of them for contrast — never hardcode a state
color. In Coven the first three are the canon's status inks, too pale or dark to
mix a chart series from, so its `--chart-from-*` tokens keep the shared ones.

### Structure
- Borders: `--border-hairline` (Coven `#333333` dark / `#dedae3` light) for
  nearly everything; `--border-strong` (`#747474` / `#8a8493`) for inputs and
  interactive boundaries — it must hold ≥3:1 against the base surface (WCAG
  1.4.11). The shared base mixes both from the palette's own ink (12% for the
  hairline, 76% dark / 60% light for the strong one), so they invert with the
  mode.
- Radii: `--radius-control: 8px` · `--radius-card: 12px` ·
  `--radius-panel: 16px` · and the signature **999px pill** (§3), tokenized as
  `--radius-pill` so it tracks the corner-radius appearance setting.
- Spacing: 4px grid (`--space-1` … `--space-10`).
- Type: EB Garamond (display/hero) + Inter (body/UI) + JetBrains Mono (code/labels) — Coven canon per OpenCoven DESIGN.md §4. Geist stays in the selectable catalog but is no longer the shipped default. Ladder: `--text-2xs` (10px) →
  `--text-display` (28px); eyebrow tracking `0.08em` + uppercase for tiny
  labels.
- Motion: `--duration-fast: 120ms` / `base: 180ms` / `slow: 260ms` with the
  standard/emphasized/decelerate easings. Reduced-motion collapses all of it
  globally (`src/styles/globals/foundations.css`).
- Focus: `--ring-focus` (always **solid**: Coven `#c9bff2` dark / `#5d4d9f`
  light, a 55% accent / 45% foreground mix elsewhere — a keyboard indicator must
  hit 3:1, WCAG 1.4.11/2.4.13; the translucent
  `--ring-focus-soft` is decoration only), 2px, applied only on
  `:focus-visible` via the `.focus-ring` / `.focus-ring-inset` utilities.

### Theming
`data-theme` (7 palettes: coven, ember, slate, ghosty, claymorphism, claude,
codex)
× `data-mode` (dark/light) are orthogonal attributes on `:root`, hydrated by
`theme-script.tsx`. External shadcn themes import via tweakcn and are enriched
with the Cave's derived semantic tokens (`settings-shell.tsx` →
`enrichTweakcnTheme`). **Consequence: never hardcode a color; every surface
must survive all 14 palette×mode combinations.**

## 3. Signature idioms

These recur across every surface. Reuse them; don't reinvent.

### The 999px pill
The app's signature shape (90+ uses across the global stylesheets): chips
(`.ui-pill`), origin/initiator chips, the composer control pills, presence
and status dots, skeleton avatars, the empty-state icon circle. If a small
piece of metadata needs a container, it's probably a hairline-bordered pill.

### The tint recipe
State-colored badges/chips/banners always derive from one solid token:

```css
color:        var(--color-danger);                                     /* text: solid */
background:   color-mix(in oklch, var(--color-danger) 14%, transparent);  /* fill: 6–18% */
border-color: color-mix(in oklab, var(--color-danger) 38%, var(--border-hairline)); /* border: 30–45% */
```

Mix a state, tone or familiar colour into another token `in oklab`. `oklch`
turns the hue on the way, so on a tinted neutral red goes lavender and green
goes brown (`src/lib/state-tint-space.test.ts`). Accent mixes stay in `oklch`.

Examples: board overdue cards (`src/styles/board/kanban-inspector.css`),
lifecycle badges (`.ui-lifecycle-badge`, `src/styles/globals/primitives.css`),
the flow failed badge, the host-status colors. For inline danger alerts the
recipe ships pre-mixed as `--danger-bg` / `--danger-border` / `--danger-text`.
This is why every badge survives theme switches.

### Status dots
6px circles, colored by semantic tokens, often with a soft `box-shadow` halo:
familiar presence (`.shell-presence-dot`, accent), host online/offline
(`.cave-host-dot`, success/danger/muted), growth/run states. A dot means
live state; pair it with text (`online` / `offline`) when space allows —
color is never the only channel.

### Hairline cards & dashed affordances
Content sits on `--bg-raised` cards with `--border-hairline` and
`--radius-card`. **Dashed** hairlines mean "something can happen here":
empty columns, drop zones, quick-add triggers, the flow canvas coach. Solid
hairline = content; dashed hairline = invitation.

### Coaches & nudges
When a surface is empty-but-actionable, teach in place:
- Full-empty: `EmptyState` (`role="status"`, accent-tinted 48px icon circle,
  headline + subtitle + actions).
- Mid-canvas guidance: the flow coach pattern — floating dashed card,
  `backdrop-filter: blur(4px)`, concrete buttons, a `<kbd>` hint.
- Field-level warnings: warning-colored inline hints
  (`board-drawer-field-hint--nudge`) explaining what's blocked and how to fix
  it.
Every one of these states *what to do next*, not just what's missing.

### Popovers & modals
- Popover: the shared `ui/popover` scaffold — portal, auto-flip, Escape /
  outside-click / focus-return; `PopoverLabel` + `PopoverItem`
  (`menuitemradio` + trailing check for exclusive choices) + separators.
- Modal: breadcrumb header (`["Chat", "Connect a new host"]`, `›` separators,
  final segment bold), focus-trapped, footer split into PropertyPills (left)
  and Cancel + primary (right).

### Loading & failure
`SkeletonRows` shimmer for loading (falls to static 0.65 opacity under
reduced motion); `EmptyState` for nothing-here; `ErrorState` (`role="alert"`,
danger accent) for failure — with a retry action wherever retrying makes
sense.

### Charts
One chart system: shadcn/ui charts on Recharts, ported to Cave tokens in
`src/components/ui/chart.tsx` and `src/styles/charts.css`. The gallery at
`/aesthetic/charts` shows every variant with data and empty; copy from it.

- **Use the ready-made charts first**: `TrendChart`, `BarChart` and
  `DonutChart` in `src/components/ui/charts/`. Keep `Sparkline`, `PulseBars`
  and the heatmap tip for marks too small for a plot; their tips match the
  chart tooltip.
- **A new chart is two files**: a light facade and a `*.recharts.tsx` body
  loaded with `next/dynamic` (`ssr: false`). Only a body may import `recharts`
  or the chart base, so no route pays for Recharts before a chart renders
  (`chart-import-boundary.test.ts`).
- **Colour**: series take `--chart-1` … `--chart-5` in order, through a
  `ChartConfig`. Stop at five; fold the rest into "Other". They are mixed from
  the state colours, and every palette takes the same five: a palette does not
  define its own. They are checked for contrast and colour-blind separation on
  the page, card and tooltip surfaces of every palette in both modes
  (`src/lib/chart-palette.test.ts`). A state colour means a state, never
  "series 4". Text stays in text tokens.
- **Never colour alone**: two or more series get a legend; the tooltip names
  every series; the value leads. The legend follows the `ChartConfig` order.
  Radar and radial charts take `ChartKey` below the plot instead, because a
  legend inside a polar plot sits on top of its rings.
- **Every chart** passes `chartA11yProps(summary)` (one image with a sentence
  that carries the data, plus arrow-key access to each point) and
  `useChartMotion()` (no animation under reduced motion), keeps the focus
  ring, uses tabular figures, and works at 390px.
- **Marks**: 2px lines, a 10% area wash, bars at most 24px thick with a 4px
  rounded data end, a gap in the surface between parts of a ring, solid
  hairline grids. A dashed line means a threshold and nothing else.
- **States**: `ChartEmpty`, `ChartLoading` and `ChartError` hold the chart's
  height. Empty says what is missing and what to do next; an error offers
  Retry.
- **Chart real data.** Never invent, smooth or pad a series to fill a plot.

## 4. Voice

The witchiness operates on **two levels, deliberately dosed**:

### Domain nouns (pervasive, load-bearing)
| Term | Meaning |
|---|---|
| **familiar** | an agent. Its identity contract is `SOUL.md` + `IDENTITY.md` + **`ward.toml`** (guardrails) + memory |
| **coven** | a multi-familiar group session; also the org/instance |
| **cave** | this app — the local control room (`~/.coven/cave`, `state.json`) |
| **sacrifice** | soft-delete a session (reversible; `sacrificedAt`) |
| **summon** | API and types: unarchive a session (`summonSessionLocal`, `SUMMON_GRACE_DAYS`). UI copy: create a familiar ("Summon a familiar", the Summoning Circle); session restore reads "Unarchive" in UI |
| **ward** | a familiar's guardrail file |
| **grimoire** | the external docs portal (mind.opencoven.ai) |

These are API- and type-level names. Use them consistently; do not introduce
synonyms ("agent", "workspace", "restore") in UI copy where a domain noun
exists.

### UI flourish (sparse, concentrated)
The magic appears at **brand moments only**: the composer hero
(*"Summon something magical"*), the theme catalog register (*"Lavender-inked
grimoire. The house default; mind the runes."*), the delete/restore verbs.
The very next placeholder is plain (*"Describe a new task…"*). **Rule: one
flourish per surface, then back to utility.** A settings pane or an error
message is never in character.

### Working copy tone
Terse, sentence case, contractions, typographic punctuation ("Couldn't load
projects", curly quotes in search-empty states). Empty-state headlines are
short status fragments; subtitles always end in a concrete next step:
*"No projects yet — Add a project folder to group chats by codebase."*
Errors are gentle and specific, never blaming, and offer retry.

## 5. Iconography

Phosphor via a **two-bundle system** (`scripts/generate-icon-subset.mjs`,
wired into `prebuild`):
1. **Chrome bundle** — exactly the `ICON_NAMES` whitelist in
   `src/lib/icon.tsx` (~350 icons). Names are `ph:`-prefixed
   (`<Icon name="ph:plus-bold" />`), and `IconName` is a union type, so an
   unlisted name is a compile error.
2. **Glyph catalog** — the familiar-glyph picker set, one variant per base
   name, preferring `-fill`.

Desktop and web interface icons use the local Phosphor registry. React components use the shared Icon component. Controls embedded in rendered Markdown and diagrams use the same subset through staticPhosphorIcon. CSS disclosure masks are generated from the same source. Brand artwork, charts, and diagrams retain their own vector geometry.

Weight conventions: `-bold` for chrome actions (`ph:plus-bold`, `ph:x-bold`,
`ph:magnifying-glass-bold`, `ph:gear-six-bold`), `-fill` for status/presence
glyphs (`ph:check-circle-fill`, `ph:warning-circle-fill`,
`ph:paw-print-fill`), regular for inline content. Sizes come from the
`--icon-2xs..xl` ladder / `CAVE_ICON_SIZE` map — top chrome is pinned to
14px, inline dismiss to 12px.

**Adding an icon:** add to `ICON_NAMES`, run
`node scripts/generate-icon-subset.mjs`, commit the regenerated subset —
`icon-subset.test.ts` fails CI otherwise.

## 6. Motion & accessibility

Non-negotiables, all with existing primitives:

- **Announce state changes**: `useAnnouncer()` → the root `LiveRegionProvider`
  (polite `role="status"` + assertive `role="alert"`, auto-clearing at 250ms).
  Any mutation a screen-reader user would otherwise miss gets an
  `announce("Saved '<name>'.")`.
- **Focus is visible and returns home**: `.focus-ring`/`.focus-ring-inset` on
  interactive elements; popovers/modals restore focus to their trigger;
  deletes hand focus somewhere stable instead of dropping it on `<body>`.
- **Dialogs trap**: `useFocusTrap(active, ref, { onEscape })` for anything
  modal, including in-canvas panels.
- **Roles**: `role="status"` for empty/loading/pending, `role="alert"` for
  errors, `role="menu"`/`menuitemradio` for exclusive menus, `role="img"` +
  `aria-label` for meaning-bearing dots.
- **Reduced motion is honored twice**: globally (durations collapse) and per
  component (shimmers freeze, pulses stop). New animation needs its
  `prefers-reduced-motion` story at birth.
- **Color never carries meaning alone**: dots get labels, badges get words
  ("failed", "online"), accessible names fold in the visual-only chips.

## 7. Layout DNA

- **Tri-pane shell**: nav (240px, collapses to rail/peek) · list (260px) ·
  detail, resizable. The window never scrolls (`html,body { overflow:hidden }`);
  every pane owns its overflow.
- **Threaded Reading Room**: long-form `DocumentReader` content uses one
  preference contract and a default prose measure near 66ch. Tables and code
  use a separate wider, locally scrolling track; Research adds evidence in an
  adaptive dock rather than restating base prose typography. The reader outline
  and Memories Continue / Recall / Weave home share the functional memory
  thread; reduced motion changes its state instantly.
- **Container queries over media queries**: surfaces respond to *their pane's*
  width (`@container composer (max-width: 480px)` …), because any surface can
  be split, docked, or narrowed independent of the viewport.
- **Heavy surfaces are lazy**: mode-gated views route through
  `lazy-surfaces.tsx` (`next/dynamic`, skeleton fallback) so the boot shell
  stays under the `bundle-budget.mjs` gate (650KB). A new heavy dependency
  belongs in a lazy chunk, full stop.
- **Compact by default, touch-safe on mobile**: 44px `--touch-target`,
  ≥16px inputs on touch (iOS zoom), safe-area insets tokenized. A control
  that must stay small takes `.ui-touch-reach`: the tap area grows to 44px and
  nothing moves. The boxes around it must not clip it.

## 8. Chrome discipline & progressive disclosure

Density (§1) is about how much *content* fits; chrome discipline is about how
little *machinery* is allowed to sit on top of it. Powerful ≠ busy: every
capability stays reachable, but visibility is earned, not granted.

### The chrome budget

A surface header (or toolbar) shows at most **three always-visible actions plus
one overflow**. Everything else moves down the disclosure ladder. Tab strips
count: two stacked strips on one surface is over budget — merge or demote one.
Badges are chrome too: a badge means **live state** (running, failed, unread);
static metadata is muted text, not a pill.

### The disclosure ladder

Place every control on the lowest rung it can live on, by
`frequency × destructiveness`:

1. **Always visible** — the surface's primary verb(s) and anything used
   constantly (search, the single CTA).
2. **Reveal on hover/focus** — per-row/per-card secondary actions. Use the
   shared `.reveal-scope` / `.reveal-on-hover` utilities
   (`src/styles/globals/foundations.css`), never ad-hoc opacity: they
   guarantee keyboard parity (`:focus-within` reveal),
   touch parity (permanently visible on coarse pointers), a11y-tree presence
   (opacity-hide only), and token-driven motion.
3. **Overflow menu** — occasional actions. Use
   `src/components/ui/overflow-menu.tsx`
   (`OverflowMenu`): the standard "⋯" trigger + `PopoverItem` menu with
   `aria-haspopup`/`aria-expanded`, auto-close on select, and the Popover
   scaffold's Escape/focus-return for free.
4. **⌘K only** — rare, global, or expert actions. Anything relocated off rungs
   1–3 **must** be registered in the command palette so it stays one keystroke
   away.

**Relocation, never removal.** Minimalism passes may move a control down the
ladder; deleting a capability needs its own decision. Every relocated control
stays reachable in ≤2 interactions.

### Quiet hierarchy

- **One hairline per boundary.** Where two panes or a card and its container
  meet, exactly one border owns the seam — no double hairlines.
- **Prefer surface steps to borders.** Inside a card, separate regions with
  the elevation ladder (§2) and spacing, not nested boxes.
- **Selection summons tools.** Bulk-action toolbars appear with selection and
  leave with it (`src/components/ui/selection-toolbar.tsx`), not as permanent
  chrome.
- **Panels open on demand, closed by default.** Inspectors, debug panes, and
  secondary rails start closed; opening is one action (toolbar, overflow, or
  ⌘K) and the state persists per the surface's conventions.

### Chat at rest

Chat is the screen people look at longest, so it holds these rules most
strictly (#7312). `tests/chat-quiet-*.spec.ts` checks them on desktop and
phones; a new Chat state adds a spec there.

- **Say each state once.** One place shows that a familiar is working, with one
  Stop. One place shows that a reply failed, with one Retry.
- **Success is quiet.** A finished chat or tool call has no badge, and the word
  stays for screen readers. A reply says how long it took, once. Running, failed
  and waiting are shown.
- **Neighbouring tool calls share one surface**, with a hairline between them.
  Each keeps its own row, so nothing moves when the next one arrives.
- **Cards share one surface.** Tool calls, tables, files, questions, saved
  results and Run details use `--bg-raised`, a hairline and `--radius-card`.
- **Name only what was recorded.** A tool call names the familiar its reply
  recorded and the time Cave saw it start, or leaves them out.
- **An open card is one surface.** Its parts are separated by space and a
  hairline, not by boxes inside the card.
- **No choice, no control.** A switch with one option, or a filter with nothing
  to filter, is not drawn.
- **Finding a skill or a connector opens over the chat.** The draft stays, and
  choosing one adds text to it. Only Send sends.
- **Say what is missing and what to do.** "Sign in before a familiar can use
  it" beside a Sign in button, never an empty list that hides a failure.

## 9. Shipping checklist for a new surface

1. Tokens only — no hardcoded colors, radii, or font sizes; verify in dark
   *and* light, plus one non-default theme. On-scale px literals are
   auto-fixable in CSS with `node scripts/codemods/tokenize-css.mjs` and in
   component TSX with `pnpm codemod:design`. CSS judgment cases remain
   down-only ratchets in `src/lib/design-token-drift.test.ts`; `pnpm lint`
   rejects raw pixel text classes, fully static JSX style objects, and
   hexadecimal render colors in components.

   **And the token you name has to exist.** An undefined custom property
   resolves to nothing, so `color: var(--fg-primary)` where nothing defines
   `--fg-primary` drops the declaration and the element silently inherits —
   invisible to every other gate and to a reviewer reading the diff.
   `pnpm check:tokens:defined` (also run by `pnpm lint`, and gated in the app
   suite by `src/lib/undefined-token-reference.test.ts`) resolves every
   `var(--x)` in CSS, in Tailwind arbitrary values and in inline styles
   against the defined set, and fails a token defined only inside a
   `[data-theme]`/`[data-mode]` block — such a token is undefined on every
   palette that does not define it. Give it a base value in `:root`.
2. Reuse the primitives (`src/components/ui/`: Button, EmptyState, Skeleton,
   Popover, Modal, ViewHeader, SearchInput…) before writing new ones.
3. Chrome within budget (§8): ≤3 always-visible actions + one `OverflowMenu`;
   secondary row actions on `.reveal-on-hover`; relocated actions in ⌘K.
4. Empty, loading, and error states designed — each ending with a next step.
5. Announcer calls on mutations; focus rings; Escape/focus-return on anything
   that opens; reduced-motion story for anything that moves.
6. Container queries for narrow-pane behavior; lazy-load if the chunk is
   heavy; respect the bundle budget.
7. Copy follows §10: sentence case, persistent labels, canonical placeholders,
   actionable state copy, one flourish maximum, and domain nouns rather than
   synonyms.
8. Source-text pin tests for the contracts you'd be sad to lose (this repo's
   convention — see the existing `*.test.ts` pin suites).

## 10. Interface copy and field contract

The visual rules above and the language rules below form one interface
contract. Contextual prose stays with its surface; reusable components own
control semantics, state hierarchy, and accessibility.

### Vocabulary

- **Tasks** is the top-level user-facing noun in navigation, mobile tabs,
  headings, commands, empty states, and actions. Use **task board** when the
  kanban/table layout itself matters. Do not use bare **Board** as a
  destination.
- Use **task** instead of visible **card** unless describing card-shaped
  presentation. Internal card types and APIs do not need cosmetic renames.
- Use **chat** for a conversation people open and **session** only for
  execution, debugging, or connection contexts where the distinction matters.
- Keep the domain nouns in §4. Use **scheduled job** in ordinary interface
  copy; reserve **cron** for cron syntax and scheduler diagnostics.
- Use **project** for the user-facing codebase container. Use **working
  directory** or `cwd` only when the filesystem concept is the actual field.

### Action copy

- Use sentence case, active voice, and the action's real verb: **Save changes**,
  **Create task**, **Open settings**, **Retry**.
- Avoid generic **Submit**, **OK**, and **Confirm** when the actual operation is
  known.
- Keep one verb through the lifecycle: **Publish** → **Publishing…** →
  **Published**.
- Icon-only controls need state-aware accessible names. Toggle names describe
  the next action: **Pin chat** / **Unpin chat**.
- Name destructive objects and consequences. Prefer undo for reversible
  actions; use confirmation for irreversible actions.

### Field semantics

- Every editable control has a persistent visible label or an equally durable
  accessible name for a self-explanatory global control. A placeholder never
  replaces a persistent label.
- Put purpose in the label, constraints in help text, and repair instructions
  in the error slot. One string does not perform multiple jobs.
- Mark optional fields beside the label with **Optional**. Required controls
  use native required semantics rather than decorative asterisks.
- Connect help and errors with `aria-describedby` on React and equivalent
  native accessibility semantics. Invalid controls expose their invalid state
  programmatically.

### Placeholder grammar

Placeholders show an example, expected format, or input intent. They do not
repeat the label, hold required instructions, disguise a default value, or
carry a keyboard shortcut that disappears while typing.

- Search a known collection: `Search <items>…`
- Narrow a visible collection: `Filter <items>…`
- Open a deferred choice: `Choose <item>…`
- Create or compose: `Describe the task…`, `Message Sage…`, `Add a note…`
- Show format: `e.g., owner/repository` or `e.g., 0 9 * * 1-5`
- Secret input: `Paste personal access token`, paired with a provider-specific
  label

Use the single ellipsis character `…`, never three periods. Put optionality,
shortcut hints, and critical constraints in persistent text outside the
placeholder.

### State copy

- Name small loads: **Loading tasks…**, not bare **Loading…**. Use skeletons
  when the content shape is known.
- A true empty state has a short status headline, a concrete next step, and an
  action when the person can resolve it.
- A filtered empty state names the scope or query and offers **Clear filters**
  where appropriate.
- Never render a failed request as a convincing empty collection. Use
  **Couldn't load <object>**, safe diagnostic detail, and a concrete recovery
  action such as **Retry** or **Open settings**.
- Match the action to the failure. Offer **Retry** when the same request can succeed. When a prerequisite is missing, show the control that can resolve it and keep eligible work for an explicit retry. When recovery depends on something outside Cave, explain what needs to change and give the person a route back to usable work.
- Announcements and toasts use the same action vocabulary as the visible
  control.

---

*Related: `/aesthetic` (live tokens) · `src/lib/theme-palettes.ts` (theme
roster + voice samples) · `docs/superpowers/specs/` (per-surface `*-design.md`
decisions; `docs/specs/` holds the frozen predecessors) ·
`src/styles/globals/foundations.css` (the annotated token contract) ·
`src/styles/globals/themes.css` (per-theme palettes) ·
`src/styles/globals/primitives.css` (shared `.ui-*` classes) ·
[ui.opencoven.ai](https://ui.opencoven.ai) (upstream component library and specimen).*
