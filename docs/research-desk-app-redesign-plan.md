# Research Desk App redesign — implementation plan (cave-dl74)

> **Historical.** The five-tab redesign shipped in #3620 (2026-07-21) and was
> rebuilt in #4417. Research then left core for an optional package in #6025, so
> the surface's implementation no longer lives in this repository.

Source design: Claude Design project `dddf83d9-20fe-42eb-91ab-5fbf6584075f`
("Research Desk App Review"), primary file `Research Desk App.dc.html`.
Local copy: `/tmp/research-desk-handoff/research-desk-app-review/project/`.
The design is a five-tab reimagining of the existing Research Desk role surface.

## Target information architecture

`ResearcherSurface` becomes a tab host with five tabs (design header, line 34–46
of the design file):

| Tab | Design screen | Design lines (markup / logic) | Backing data |
| --- | --- | --- | --- |
| Prompt | "New research" | 537–621 / 770–875 | mission create API, the shared `usePromptEnhance` hook, `/api/research/links` |
| Desk | "Desk" | 48–259 / 1173–1461 | missions list/detail/actions APIs (existing) |
| Library | "Library" | 261–307 / 1260–1292 | aggregated `mission.artifacts` across missions |
| Studio | "Generations" | 309–533 / 877–1109 | NEW `/api/research/generations` |
| Resources | "Resources" | 623–762 / 1111–1171 + 1294–1403 | `/api/research/links` + mission sources cross-ref |

## Autoresearch loop as a Library-tab source (implemented 2026-07-26)

The Library also projects Sage's durable autoresearch receipts:

- `~/.coven/research/autoresearch/results.tsv` is the authoritative ledger.
  Its tab-separated schema is
  `timestamp\tkind\titer\tslug\tinbox_delta\tscore\tscore_delta\tverdict\tbranch\tsummary`.
  Historical rows are preserved as written; the UI never edits or derives rows
  back into this file.
- `~/.coven/logs/autoloop.jsonl` is the optional per-iteration completion event
  stream written by the `coven-autoloop` skill. Its
  `{ts, iter, slug, score, verdict, synthesis, staged_skill}` records may
  enrich a matching ledger receipt with document paths, but cannot create a
  Library row.
- `~/.coven/research/synthesis/INDEX.md` is a read-only path fallback for
  legacy ledger rows that predate completion events.

The projection contract is:

```ts
type AutoresearchRow = {
  timestamp: string;
  kind: string;
  iter: number;
  slug: string;
  score: number | null; // 0–30 only; historical word-count fields render as —
  verdict: "PROMOTE" | "ACCEPT" | "REJECT" | "REVISE"; // REVISE is legacy
  branch: string;
  summary: string;
  synthesisPath: string | null;
  stagedSkillPath: string | null;
};
```

The collapsed `Autoresearch iterations` region renders above mission artifacts,
newest first, with iter, date, synthesis, score, verdict, and staged-skill
columns. `PROMOTE` derives its fill and border from `--color-success`;
`REJECT` and legacy `REVISE` derive theirs from `--color-warning`; `ACCEPT`
uses the neutral surface tokens. Synthesis and staged-skill Markdown open in a
focus-trapped in-app reader.

The browser receives bounded snapshots from a local-origin-only SSE route.
Server-side `fs.watch` invalidates the three source locations; no data polling
or mtime loop is used. Document reads resolve real paths and remain contained
under `~/.coven/research/synthesis` or `~/.coven/research/skills`, including
symlink checks and file-size bounds. The integration is read-only end to end.

Component files (one owner each — do not edit files you don't own):

- `src/components/role-surfaces/researcher-surface.tsx` — tab host (Phase A)
- `src/components/role-surfaces/research-tab-prompt.tsx`
- `src/components/role-surfaces/research-tab-desk.tsx`
- `src/components/role-surfaces/research-tab-library.tsx`
- `src/components/role-surfaces/research-tab-studio.tsx`
- `src/components/role-surfaces/research-tab-resources.tsx`

CSS: one file per tab (imported from `src/app/globals.css`, created empty in
Phase A):

- `src/styles/globals/surface-research-desk.css` (shell/tab strip + Desk tab)
- `src/styles/globals/surface-research-prompt.css`
- `src/styles/globals/surface-research-library.css`
- `src/styles/globals/surface-research-studio.css`
- `src/styles/globals/surface-research-resources.css`

Existing research styles in `surface-role-workspaces.css:682–1154` stay until
Phase C, which prunes what's dead.

## Tab-host contract (fixed in Phase A — B agents do not change it)

```ts
type ResearchDeskTab = "prompt" | "desk" | "library" | "studio" | "resources";
// Each tab component receives:
//   research: ReturnType<typeof useResearchMissions>  (missions, selectedId, select, act, start, …)
//   context: RoleSurfaceContext                        (activeFamiliar, openSession, openUrl, runtimeState)
//   onNavigate(tab: ResearchDeskTab, opts?: { missionId?: string; mode?: ResearchMissionMode }): void
```

Tab selection persists per familiar in localStorage (`cave:research:tab`).
Default tab: `desk` when missions exist, else `prompt`. Tabs are buttons in a
`role="tablist"` strip under the surface header; header right shows engine
status ("Engine ready · N runs live" — daemonRunning + count of running
missions). Desk tab label gets a dot badge when a mission is at checkpoint and
the desk tab is not active.

## Design→coven token mapping (no Nocturne hexes in shipped CSS)

| Design | Ship as |
| --- | --- |
| `--color-bg` #1C1C1C | `var(--bg-base)` |
| `--color-surface` | `var(--bg-raised)` / glass panels per existing desk |
| `--color-text` | `var(--text-primary)` |
| `--color-divider` | `var(--border)` (hairlines: `--border-hairline`) |
| `--color-neutral-500/600` | `var(--text-muted)` |
| `--color-neutral-300/400` | `var(--text-secondary)` |
| `--color-accent` #… | `var(--research-accent)`; soft fills `--research-accent-soft` |
| ok #6cbd92 | `oklch(0.75 0.14 155)` (existing desk success) |
| warn #cfa86a | `oklch(0.8 0.13 75)` (existing desk warn) |
| err #cf7a70 | `var(--destructive)` |
| JetBrains Mono | existing mono stack (`font-mono` usage in desk) |
| radii/shadows | `--radius-*`, existing glass/elevation patterns |

Layout numbers from the design (column widths 264px runs rail / 312px right
rail, 48px header, paddings, font sizes) are kept, adapted responsively with
the desk's existing `@container` breakpoints (900/760/560).

## Data mapping (stay truthful — no fabricated content)

- Design "runs" = `ResearchMission`. Status → design blocks: `checkpoint` →
  checkpoint block + evidence delta rail; `failed` → failed block + artifacts
  rail; `running|planning|queued` → live block + recent-sources rail;
  `completed` → completed block + artifacts rail; `paused` → checkpoint-style
  with Resume; archived stays in a collapsed group (existing behavior).
- Stepper: display the 6 phases scope→publish from `researchPhaseStatuses()`
  (omit `trigger` from display only). Keep reconciled statuses.
- Bounds row: from existing bound readings (time, sources, checkpoint cadence,
  spend). Keep over/met badges not-color-only.
- Checkpoint "What changed in pass N": derive from the latest completed
  iteration — `summary`, count of sources added in that iteration (compare
  ids), conflicting count, artifact version (iteration number on artifact).
  If data is missing, omit the tile rather than invent numbers.
- Evidence delta rail: mission sources with status chips used / conflicting /
  candidate; Keep→`used`, Reject→`rejected`, "Verify next pass" keeps
  `conflicting` and appends a note. Reuse the exact source-update mechanism the
  current evidence ledger uses.
- Running activity: latest iteration `steps[]` detail lines + most recently
  added sources. No fake timestamps.
- Completed block: iteration `summary` as abstract; artifact cards with
  Grimoire link (`knowledgeId`), md export via existing artifact paths. No
  "Findings 1/2/3" chips unless derivable (skip them).
- Desk command bar `/…`: implement only commands with real destinations:
  `/brief /sweep /paper /deep` → Prompt tab with mode preselected (deep =
  `autoresearch`), `/save` → Resources tab (save box focused), `/find` →
  filters the runs rail + Library by query, `/chat` → `context.openSession` on
  the selected mission's latest session. Omit `/task` if there is no real
  board-create API reachable from here (check `src/app/api/board`).
- Prompt tab: keep `RESEARCH_INTENT_MIN_LENGTH` validation, mode auto-routing
  (`research-mission-routing.ts`), bounds editor semantics. "✦ Improve" uses the
  shared `usePromptEnhance` hook (the template-only `/api/prompt/enhance` route
  was retired in #5920); "Suggest angles"
  derives chips from saved links + recent mission titles (real data), not
  canned copy. Mode cards: Brief / Sweep / Paper / Deep loop (display name for
  `autoresearch`). Quick saves list = `/api/research/links`; attaching adds the
  link as a candidate source right after mission creation (same attach
  mechanism as the ledger).
- Library: flatten `mission.artifacts` across missions; filters All / Findings
  / Source maps / In progress (working-state artifacts on live missions, with
  iteration progress). Cards/rows toggle persisted (`cave:research:lib-view`).
  Ticker banner when any mission is running → "Watch" selects it on Desk.
- Resources: groups from the links API categories (GitHub, Papers, Docs,
  Articles, Videos, Discussions, Other). "Cited by runs" = cross-reference
  link URL against mission source URLs. Add-to-run = attach as candidate
  source to the selected/active mission. Detail overlay shows only real stored
  metadata (title, url, category, savedAt, publisher fields that exist) —
  no fabricated stats. Remove = existing DELETE.

## Studio (new, bounded honestly)

New store + API, modeled on research links/missions patterns:

- `src/lib/research-generations.ts` — types + pure helpers + client fetchers.
  `ResearchGeneration` v2 covers extractive kinds `diagram | blog | slides |
  infographic | thread` and media kinds `podcast | short-video | long-video`.
  Extractive rows are terminal; media rows use explicit `draft | queued |
  rendering | ready | failed | cancelled` state, frozen render configuration,
  and persisted stage/chapter progress. Content is **extractive**: drafted
  server-side from the source
  mission's published/working artifact markdown —
  - blog → the artifact markdown itself as an editable draft copy
  - slides → outline from headings + bullets
  - thread → hook + key claims pulled from headings/emphasised lines
  - diagram → mermaid flow built from the mission's phase steps + artifact
    section headings (structural, not invented)
  - infographic → numbers extracted from the artifact with their line context
  If the mission has no artifact yet, creation fails with a clear error.
- Podcast / short video / long video cards follow the async media contract:
  each card is enabled only when its selected local or ElevenLabs voice and,
  for video, ffmpeg/ffprobe prerequisites are ready. Media creation freezes
  provider, voice, and a bounded length preset on a reviewable script,
  storyboard, or chapter draft, then queues a persistent single-flight render
  only after explicit approval. Kept drafts reopen, retries return to review,
  and long video reports real chapter progress. Do NOT create queued records
  that cannot complete.
- `src/lib/server/research-generations.ts` — JSON store under
  `~/.coven/cave/research-generations/<familiarId>.json` (follow `research-links.ts`
  patterns incl. path safety), drafting functions reading mission artifacts via
  `research-mission-store`.
- Routes: `/api/research/generations` GET (list by familiarId), POST (create =
  draft synchronously), DELETE (remove). Add to `api-contracts.test.ts`
  (alphabetical: `generations` sorts before `links` — verify ordering rule in
  that file). localOriginGuard like siblings.
- Viewer modal per design: slides deck w/ thumb strip, diagram preview through
  the shared Mermaid renderer plus inspectable source, blog → Markdown editor
  modal with rich/source modes, and points list with per-row copy for threads.
  Until generation update persistence lands, the editor honestly offers
  `Copy updated draft` rather than claiming it saved. Copy buttons flash ✓ like
  the design.

## Testing / gates

- Adapt `researcher-surface.test.ts` to the tab host (it pins hook usage,
  roving list, composer validation, action semantics — move pins to the tab
  files' tests rather than deleting them).
- New: `research-tab-prompt.test.ts`, `research-tab-desk.test.ts` (can fold
  into researcher-surface.test.ts), `research-tab-library.test.ts`,
  `research-tab-studio.test.ts`, `research-tab-resources.test.ts`,
  `src/lib/research-generations.test.ts`,
  `src/lib/server/research-generations.test.ts`,
  `src/app/api/research/generations/route.test.ts`.
- B agents run their tests directly (`node --test` with the repo's alias
  loader — copy invocation style from scripts/run-tests.mjs) but do NOT edit
  `scripts/run-tests.mjs`; Phase C wires all new files at once (repo gotcha:
  unwired tests silently don't run; CI `check:tests-wired` enforces).
- e2e (Phase C): one self-contained `tests/research-desk-tabs.spec.ts` driving
  the five tabs with `page.route` mocks (daemon-less, dismiss onboarding).
- Gates: `pnpm exec tsc --noEmit` (never through a pipe), targeted node --test,
  full suite in Phase C, `pnpm build` before PR.

## Phases

- **A (parallel):** A1 tab host + CSS scaffolding + adapt surface test;
  A2 generations backend (lib + server + routes + contracts + tests).
- **B (parallel, after A):** B1 Prompt, B2 Desk, B3 Library, B4 Studio UI,
  B5 Resources. Each owns exactly its component file(s), its CSS file, its
  test file. No edits to shared files.
- **C (serial):** integration pass, run-tests wiring, dead-CSS prune from
  surface-role-workspaces.css, e2e spec, full gates, screenshots via run-cave-app,
  PR.

## Conventions

- Signed commits (`git commit -S`), push after every commit.
- All work in `.worktrees/feat-research-desk-app` on `feat/research-desk-app`.
- Coven design language (docs/coven-design-language.md): semantic tokens only,
  16 themes × dark/light must hold; accent = presence not CTA; pill radius for
  chips; a11y non-negotiables (focus trap + announcer for modals, roving lists,
  aria-invalid on errors, reduced-motion).
