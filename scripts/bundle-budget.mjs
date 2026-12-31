// Bundle-size budget gate. Runs automatically after `pnpm build` (as the
// `postbuild` lifecycle hook), so the existing "Frontend build" CI check fails
// if client JS regresses past budget — no new required status check needed.
//
// What it guards:
//   1. HOME ROUTE — Next's complete first-load JS graph for `/`, including
//      App Router page/layout entries and shared root chunks.
//   2. SHELL — the always-loaded root chunks (build-manifest `rootMainFiles`):
//      the JS every page load pays for, regardless of surface. This is the
//      clearest health signal and what code-splitting protects.
//   3. CATASTROPHIC chunk — a loose ceiling on the single largest chunk, to
//      catch a heavy dep ballooning one chunk back toward the pre-split ~3 MB.
//
// Next 16 writes `.next/diagnostics/route-bundle-stats.json` from the same App
// Router client-reference manifests it uses for its build report. Consuming
// that diagnostic avoids reconstructing Turbopack's route graph ourselves.
//
// Tune by lowering the budgets as splitting work lands. Override at runtime with
// BUNDLE_MAX_HOME_KB / BUNDLE_MAX_SHELL_KB / BUNDLE_MAX_CHUNK_KB for
// experiments.
//
// Run: `node scripts/bundle-budget.mjs` (wired as `pnpm test:bundle` + postbuild).

import { readdirSync, statSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { headroomOf } from "./budget-headroom.mjs";
import { BUILD_GATE_EXIT_CODE } from "./build-gate-exit.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextDir = path.join(root, ".next");
const chunksDir = path.join(nextDir, "static", "chunks");
const routeStatsFile = path.join(nextDir, "diagnostics", "route-bundle-stats.json");

// Budgets, seeded with headroom over the post-split measured values so ordinary
// feature growth doesn't trip them — only a structural regression does.
// Measured at introduction: shell ~447 KB, largest chunk ~1713 KB (the lazy
// code-editor surface: @uiw/react-codemirror + @xterm).
// #3262 baseline (origin/main d5ed41b): 4,796,271 bytes across 30 first-load
// chunks. After splitting non-conversation surfaces: 2,452,293 bytes across 20
// chunks. 2,800 KiB preserves ~17% growth headroom without allowing the old
// 4.57 MiB graph back in unnoticed.
// Wave 5 Stage 7 ratchet (2026-12-30, origin/main 6ccacb547): measured 1,687 KiB
// home JS, 435 KiB shell JS, 741 KiB largest chunk across both macOS and Linux
// CI. Tightened to 1,950 / 500 / 860 KiB (~13%–14% headroom) so Waves 1–5
// code-splitting gains stay banked without tripping on ordinary feature work.
const MAX_HOME_BYTES = (Number(process.env.BUNDLE_MAX_HOME_KB) || 1950) * 1024;
const MAX_SHELL_BYTES = (Number(process.env.BUNDLE_MAX_SHELL_KB) || 500) * 1024;
const MAX_CHUNK_BYTES = (Number(process.env.BUNDLE_MAX_CHUNK_KB) || 860) * 1024;
// CSS budgets (#3264). ROOT CSS is what EVERY route pays (measured via the
// minimal _not-found route, which only loads the root layout's styles);
// HOME CSS is the complete first-load stylesheet set for `/`. The Phase A
// stylesheet facades preserve the same cascade, but Turbopack emits the
// imported home/chat/markdown modules as independently optimized chunks:
// current measurements are 665 KiB root / 904 KiB home. Budget raised 900→910
// in the home-minimal PR (2026-07-22): new home Continue cards + context-chip
// styles are home-startup surface CSS (not cross-route), +~18 KiB net.
// Raised 910→915 (2026-07-23, cave-c7hy): --accent-presence-hover token
// definitions (foundations + 15 theme overrides) are cascade-wide a11y
// tokens, +~1 KiB; the measured home set was already at 910.
// Raised 915→920 (2026-07-24, cave-99s9): Blaze backdrop-style rules in
// backdrop.css (fill + reduced-motion hide) are home-startup surface CSS,
// +<1 KiB; the measured home set already sat exactly at the 915 boundary
// after the 3a dashboard redesign (#3758/#3763).
// Raised root 690→696 / home 920→936 (2026-07-24, cave-q8uc): the Familiar
// Analytics modernization (Familiar Analytics.dc.html handoff) grows the
// .fa-* analytics rules in surface-reporting.css — the new 3-column hero,
// needs-attention banner, featured self-heal grid, collapsible panels,
// contract detail panel, pager, and action-modal styling (+~13 KiB home /
// +~3 KiB root). This surface's CSS has always lived in the global bundle;
// follow-up cave-5rqi tracks extracting it to a component-imported sheet.
// Raised home 936→940 (2026-07-25, cave-2l7h): the hearth-Home restore /
// dashboard-to-new-chat swap returns the hearth sheets (landing-composer +
// hearth-continuations) to the home graph while home-dashboard.css stays in
// it (now imported via chat-view's ChatNewDashboard); the pruned dashboard
// chrome/dock offsets most but not all of the restored hearth CSS (+2 KiB
// measured, 938).
// LOWERED root 696→660 / home 940→900 (2026-07-24, cave-5rqi): did that #3264
// extraction — the whole .fa-* analytics surface (~46 KiB) moved from the
// global surface-reporting.css into component-imported src/styles/
// familiar-analytics.css (+ .trace-* → session-trace-overlay.css), so it now
// code-splits out of the every-route/home first load entirely. Net after the
// hearth restore above: ~646 KiB root / ~890 KiB home — still below even the
// pre-modernization budgets (690/920). Banked with headroom.
// Raised home 900->910 (2026-08-01, cave-iktbc): the home set had drifted to
// 899.6 KiB as the chat surfaces landed through 2026-07-31 — the find band
// (#4131), title-row participants (#4127), familiar drag-into-thread (#4132),
// launch-readiness gating (#4141) and the Hermes API card (#4138) — leaving
// ~0.04% of margin. A 378-byte spine-gutter fix was enough to fail the gate,
// which means the NEXT css PR of any size would have failed it too. This bump
// is restoring working headroom for what already merged, not paying for one
// change; root is untouched and still 22 KiB under at 638 KiB.
// LOWERED root 660→640 / home 910→900 (2026-08-01, cave-ii7xi): the second #3264
// extraction — surface-marketplace.css (34 KiB) left the globals.css facade for a
// component import in marketplace-view.tsx, so it code-splits with the
// MarketplaceView next/dynamic chunk. Measured on the same commit (39164745f),
// baseline vs branch: home 908.0 → 882.2 KiB, root 644.1 → 618.5 KiB, −26 KiB each.
// The sheet did NOT move whole: 5 KiB of it was the shared project picker and
// undo toast — components in the always-loaded shell, both labelled "Shared" in
// comments written while they sat in a file named for one surface. Those stay
// in the facade as
// shared-pickers-and-toasts.css, in the exact slot surface-marketplace.css held,
// because primitives.css defines their base rules and these override at equal
// specificity. Moving the file wholesale would have unstyled the project picker
// and the undo toast on the home route with every test still green.
// Home goes back to 900 — reverting cave-iktbc's stopgap raise exactly, since this
// extraction is the fix that raise was buying time for. That leaves 17.8 KiB
// (1.98%), which the headroom reporter still calls THIN, and that is the honest
// reading: one extraction is not enough to make this budget comfortable. Choosing
// a laxer cap to silence the warning would be the exact move cave-7fd41 exists to
// discourage. The remaining facade sheets are the work — see cave-ii7xi.
// LOWERED root 640→600 / home 900→865 (2026-08-01, cave-ii7xi): the third #3264
// extraction — surface-reporting.css. Measured on ad12a391b: home 882.2 → 844.9
// KiB, root 618.5 → 581.2 KiB, −37 KiB each, the largest single reclaim in this
// series and nearly 1.5x what the .fa-* extraction (cave-5rqi) bought.
// The file was four tenants, not one surface: dr-* (daily report, 86 classes),
// growth-* (55) and retro-* (40) are reached ONLY from /dashboard/... and
// /daily-report/... routes, while ~14 KiB of chat and shell chrome — edit cards,
// review modal, tool IO, the thread-signal card, quick-chat keyframes, the
// GitHub reward flare, group-chat next-path and the tools-update fill button —
// sat in the same file under a name that made it look route-scoped. The reporting
// families are now component-imported by the dashboard and daily-report views;
// the shell chrome stayed in the facade as shell-cards-and-controls.css, in the
// slot surface-reporting.css held, so cascade order is unchanged.
// Home lands at 2.32% and root at 3.14% — both above the THIN threshold for the
// first time in this series, which is what two extractions bought that one could
// not. 35 of the 37 reclaimed KiB are given back rather than banked.
// RAISED home 865→880 (2026-08-03, cave-vkegj): the Thread Signal card became a
// triage surface — six score tiles with a per-metric rationale strip and a ranked
// signal queue whose row detail opens as an overlay — which is +6.8 KiB of source
// CSS in shell-cards-and-controls.css. Home measured 862.2 KiB against the 865
// ceiling: within budget but 0.3% headroom, i.e. the gate would have failed the
// NEXT css PR of any size, which is the same stopgap situation cave-iktbc hit.
// The obvious reclaim — a #3264 extraction — is the wrong tool here: cave-ii7xi
// deliberately KEPT this file in the facade three days ago because every consumer
// (chat-view, group-chat-view, github-card, thread-signal-card, quick-chat,
// tools-update) is always-loaded shell, and extracting it would move CSS out of
// the root layout only to have `/` pay for it again through the chat surface.
// Root is untouched at 588 KiB (2.1% headroom) and every declaration in the new
// block is tokenized — tokenize-css.mjs is a no-op over it and the drift ratchets
// for font/space/radius all held. 880 is the smallest ceiling that clears the 2%
// THIN threshold (17.8 KiB / 2.0% headroom) rather than landing still-thin and
// handing the same warning to whoever ships next — which is the whole failure
// this raise exists to end. It is a ceiling for this surface's growth, not a
// licence for the next one.
// RAISED home 880→940 (2026-08-05, cave-yizcb), and root deliberately LEFT at
// 600. The convention above — "the smallest ceiling that clears the 2% THIN
// threshold" — is what put us back here: 880 was chosen on 2026-08-03 as exactly
// that, and home was under the threshold again two days later. Measured:
//
//   home: 862.2 KiB (2026-08-03) → 869 KiB = ~3.4 KiB/day. The 10.7 KiB left is
//         ~3 days; even a fresh 2% (17.6 KiB) would be ~5. 940 leaves 71 KiB,
//         about 21 days at the observed rate.
//   root: 588 KiB (2026-08-03) → 589 KiB = ~0.5 KiB/day. Its 10.9 KiB is ALREADY
//         ~21 days. It reads 1.8% and warns, but the warning is a proportion
//         artifact: root is large, so a healthy absolute margin still looks thin.
//         Raising it would buy growth that is not happening.
//
// That asymmetry is the point. A percentage says how much is left, never how
// long — and it misleads in BOTH directions: root warns with three weeks of
// room, while the standalone byte ceiling sat SILENT at 3.9% with about six days
// (see scripts/standalone-budget.mjs, same bead). Derive the next raise from
// measured growth and record the rate, not just the number.
//
// Reclaiming instead of raising (#3264) remains the better long-term answer for
// home, and is deliberately not attempted here: the extraction candidates are in
// files several concurrent sessions are editing right now, so it would conflict
// badly. That is a scheduling constraint, not an argument that the raise is free.
// RAISED root 600→615 (2026-08-16, cave-ltl38.4): the global shell-owned right
// Chat panel — a persistent fourth Shell panel plus its mobile drawer, both
// mounted unconditionally alongside nav/detail — added 137 lines of new,
// already-tokenized rules to shell-navigation.css and shell-responsive.css
// (`.right-chat*`, `.mobile-right-chat-drawer*`). Both files are part of the
// always-loaded shell chain by design, same as the nav/detail panel CSS
// already there, so this is genuine root growth, not a #3264 mis-scoping: the
// panel is globally mounted, not a lazy surface. Measured: 616,253 B
// (601.8 KiB) against the 600 KiB ceiling, ~1.8 KiB over. No reclaim
// candidate exists in the new rules themselves — codemod:design:check is a
// no-op over them and every declaration already uses tokens. Per the
// documented convention above, 615 is the smallest ceiling that clears the 2%
// THIN threshold here (13.2 KiB / 2.1% headroom) for this one-time addition;
// this is a ceiling for this feature's CSS, not a licence for the next one.
// RAISED root 615→640 (2026-08-21, repairing red `main`), after first
// reclaiming what was NOT genuine root cost. The gate failed at 630,421 B
// (615.65 KiB) — 661 bytes over — on the desktop chrome refresh (#4791).
// Attribution, measured as facade source bytes per commit:
//   dd93af6b1 (the 600→615 raise) 449,195 → 8aaaf2f21 465,310 = +16.1 KiB source
//   of which #4758 (recovered product work) +11.7 KiB and #4791 +3.2 KiB;
//   built root CSS moved 601.8 → 615.65 KiB over the same span.
// All of it is always-loaded shell chrome, so none of it is a #3264
// mis-scoping: #4791 added the Dia-style connected-rail titlebar to
// desktop-chrome.css (`:root[data-tauri-titlebar]`, globally mounted), #4758
// added .split-host__* focus-mode and carousel rules to
// surface-chat-overlays.css and moved the rail's scope controls into
// workspace-context-switcher.css. Every declaration is tokenized;
// codemod:design:check is a no-op over them.
// The one thing that WAS accidental is now gone: dev-shell-recovery.css
// (1,864 B) reached the root layout through a static import in a component
// that compiles away in production, so every production page load paid for a
// dev-only overlay's styles. Loading the overlay through next/dynamic drops it
// out of the root set — measured 630,421 → 628,557 B (613.83 KiB).
// That reclaim alone would clear the gate by 1,203 bytes (0.19%), which is the
// cave-iktbc stopgap exactly: green today, and the next CSS PR of any size
// fails. So the ceiling moves as well, derived from the rate rather than from
// the 2% THIN line (cave-yizcb):
//   2026-08-05 589 KiB → 2026-08-21 615.65 KiB = 1.67 KiB/day over 16 days
//   2026-08-16 601.8 KiB → 2026-08-21 615.65 KiB = 2.8 KiB/day over the last 5
// The rate has roughly doubled. 640 leaves 26.2 KiB (4.1%) — about 15 days at
// the 16-day average, about 9 at the recent one. Reclaiming rather than raising
// (#3264) is still the better answer for root: the remaining candidates in the
// facade are settings-familiars.css, calendar-agenda.css,
// surface-compact-calendar.css and surface-role-workspaces.css, and none was
// attempted here because this branch exists to un-red `main`, not to re-order
// the cascade under several concurrent sessions. This is a ceiling for the
// shell chrome that already landed, not a licence for the next surface.
// RAISED home 940→945 (2026-08-28, cave-4snk9): the full-bleed right Chat
// drawer's close strip — the drawer's own top dismiss bar, shown at ≤480px
// where the drawer is width:100vw and covers the backdrop — is always-loaded
// shell CSS in shell-responsive.css, the same class as the cave-ltl38.4
// drawer rules that raised root. Measured on this branch: home 962,643 B
// (940.08 KiB) against the 940 KiB ceiling, 83 B over — the strip adds ~1 KiB
// and the set already sat at the boundary, exactly the cave-iktbc situation
// (a 378-byte fix was enough to fail then). 945 leaves 4.9 KiB (0.52%), still
// THIN by the 2% rule — the honest reading, and the warning stays visible.
// The real reclaim remains the #3264 extraction candidates for home
// (settings-familiars.css, calendar-agenda.css, surface-compact-calendar.css,
// surface-role-workspaces.css), untouched here; this is a ceiling for this
// feature's CSS, not a licence for the next one.
// LOWERED root 640→500 / home 945→600 (2026-12-12, #3264 extraction pass):
// extracted document-reader.css, .agentic-recommendation-card*, calendar-agenda
// (.cal-agenda-*, .chat-list-*), surface-compact-calendar (.rituals-*,
// .workflow-*, .automation-*, .cave-next-paths*, .board-kanban-card--grabbed),
// shell-cards-and-controls (.tsc-*, .cave-edit-card*, .cave-review-modal*), and
// surface-chat-overlays (.quick-chat-*, .chat-split-*, .streaming-turn-*) into
// component-imported stylesheets while keeping global utilities and cascade
// order intact (settings-familiars.css was already component-imported).
// Measured on this branch: root 439 → 375 KiB (−64 KiB), home 487 → 423 KiB
// (−64 KiB); 500 / 600 KiB preserves ~25%–30% growth headroom while locking in
// the reduction.
// LOWERED root 500→430 / home 600→490 (2026-12-30, Wave 5 Stage 7 ratchet):
// measured 371 KiB root CSS and 421 KiB home CSS on origin/main 6ccacb547
// across both macOS and Linux CI; 430 / 490 KiB preserves ~13.7% / ~14.1%
// headroom while permanently banking the Waves 1–5 CSS gains.
const MAX_ROOT_CSS_BYTES = (Number(process.env.BUNDLE_MAX_ROOT_CSS_KB) || 430) * 1024;
const MAX_HOME_CSS_BYTES = (Number(process.env.BUNDLE_MAX_HOME_CSS_KB) || 490) * 1024;

if (!existsSync(chunksDir)) {
  console.error(
    `✗ bundle-budget: ${path.relative(root, chunksDir)} not found — run \`pnpm build\` first.`,
  );
  process.exit(1);
}

const kb = (n) => (n / 1024).toFixed(0).padStart(6) + " KB";

// Warn while there is still room to act. Every budget below used to print only
// its total and its cap, so accretion was invisible until a PR crossed the line
// and ate the failure — the home CSS set drifted to 0.04% of margin over a
// single day of small merges before anyone noticed (cave-7fd41). Reporting the
// remaining headroom on every build turns that into a visible slope.
//
// Deliberately does NOT fail: this is signal, not a new gate. A thin budget is
// information for the next author, not a reason to block the current one.
//
// The threshold and line formatting now live in scripts/budget-headroom.mjs
// (cave-yizcb) so standalone-budget.mjs shares them rather than going without.
// It had no thin detection at all, which is how it reached 0.10% headroom while
// printing a clean check - the gates with the MOST room were the only ones
// warning. A duplicated constant would have drifted the same way.
const thin = [];

function headroom(label, bytes, budget) {
  const report = headroomOf(bytes, budget);
  if (!report) return; // the caller's failure branch reports the overage
  if (report.thin) thin.push(label);
  console.log(report.line);
}
const sizeOf = (relToNext) => {
  try {
    return statSync(path.join(nextDir, relToNext)).size;
  } catch {
    return 0;
  }
};

// --- All chunks, largest first (for the catastrophic-chunk net + visibility) ---
function walk(dir, acc) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith(".js"))
      acc.push({ file: path.relative(chunksDir, full), bytes: statSync(full).size });
  }
  return acc;
}
const chunks = walk(chunksDir, []).sort((a, b) => b.bytes - a.bytes);

// --- Complete first-load graph for `/` (App Router entries + shared shell) ---
let homeRoute;
try {
  const routeStats = JSON.parse(readFileSync(routeStatsFile, "utf8"));
  homeRoute = routeStats.find((entry) => entry.route === "/");
} catch {
  // The explicit failure below also covers an unreadable diagnostic.
}

if (!homeRoute || !Number.isFinite(homeRoute.firstLoadUncompressedJsBytes)) {
  console.error(
    `✗ bundle-budget: ${path.relative(root, routeStatsFile)} has no valid "/" route — run \`pnpm build\` first.`,
  );
  process.exit(1);
}

const homeBytes = homeRoute.firstLoadUncompressedJsBytes;
const homeFiles = Array.isArray(homeRoute.firstLoadChunkPaths)
  ? homeRoute.firstLoadChunkPaths
  : [];

// --- Always-loaded shell (rootMainFiles from the build manifest) ---
let shellFiles = [];
try {
  const manifest = JSON.parse(readFileSync(path.join(nextDir, "build-manifest.json"), "utf8"));
  shellFiles = (manifest.rootMainFiles || []).filter((f) => f.endsWith(".js"));
} catch {
  console.error("✗ bundle-budget: could not read .next/build-manifest.json");
  process.exit(1);
}
const shellBytes = shellFiles.reduce((a, f) => a + sizeOf(f), 0);

console.log(`\nbundle-budget — initial / route JavaScript:`);
console.log(`  ${kb(homeBytes)}  TOTAL first-load JS across ${homeFiles.length} chunks  (budget: ${kb(MAX_HOME_BYTES)})`);
headroom("first-load JS", homeBytes, MAX_HOME_BYTES);

console.log(`\nbundle-budget — always-loaded shell (rootMainFiles):`);
for (const f of shellFiles) console.log(`  ${kb(sizeOf(f))}  ${f.replace("static/chunks/", "")}`);
console.log(`  ${kb(shellBytes)}  TOTAL shell  (budget: ${kb(MAX_SHELL_BYTES)})`);
headroom("always-loaded shell", shellBytes, MAX_SHELL_BYTES);

console.log(`\nbundle-budget — largest client chunks:`);
for (const c of chunks.slice(0, 8)) console.log(`  ${kb(c.bytes)}  ${c.file}`);
const largest = chunks[0];
console.log(`  largest: ${kb(largest?.bytes ?? 0)}  (budget: ${kb(MAX_CHUNK_BYTES)})`);

// A measured budget breach fails every retry, so it exits with the build-gate
// status and CI does not rebuild (#6087). A measurement that could not be taken
// sets `failed` instead: the output may be incomplete, and a retry may pass.
let breached = false;
let failed = false;

if (homeBytes > MAX_HOME_BYTES) {
  breached = true;
  console.error(
    `\n✗ bundle-budget: initial / route JavaScript ${kb(homeBytes).trim()} exceeds budget ` +
      `${kb(MAX_HOME_BYTES).trim()}.\n` +
      `  A mode- or open-gated dependency likely entered the Chat-first startup graph.\n` +
      `  Inspect the / route with \`pnpm analyze:bundle\` and move non-critical UI\n` +
      `  behind src/components/lazy-surfaces.tsx, or raise BUNDLE_MAX_HOME_KB deliberately.`,
  );
}

// --- Full familiar glyph catalogue must stay out of the initial `/` graph ---
// Turbopack records the concrete entry files in the page client-reference
// manifest. Identify the generated catalogue chunk by several names sampled
// from the committed collection, then prove none of those chunks are startup
// entries. This remains valid when content hashes change between builds.
try {
  const clientManifestPath = path.join(nextDir, "server", "app", "page_client-reference-manifest.js");
  const source = readFileSync(clientManifestPath, "utf8");
  const assignment = 'globalThis.__RSC_MANIFEST["/page"] = ';
  const start = source.indexOf(assignment);
  if (start < 0) throw new Error("missing /page manifest assignment");
  const manifest = JSON.parse(source.slice(start + assignment.length).replace(/;\s*$/, ""));
  const pageEntries = new Set(
    (manifest.entryJSFiles?.["[project]/src/app/page"] ?? []).map((file) =>
      file.replace(/^static\/chunks\//, ""),
    ),
  );
  if (pageEntries.size === 0) throw new Error("/page manifest has no JavaScript entries");

  const glyphSource = JSON.parse(
    readFileSync(path.join(root, "src", "lib", "ph-glyph-catalog.json"), "utf8"),
  );
  const glyphNames = Object.keys(glyphSource.icons ?? {});
  const sentinels = [0.08, 0.31, 0.57, 0.83].map(
    (position) => glyphNames[Math.floor(glyphNames.length * position)],
  );
  const catalogChunks = chunks.filter((chunk) => {
    const contents = readFileSync(path.join(chunksDir, chunk.file), "utf8");
    return sentinels.every((name) => contents.includes(JSON.stringify(name)));
  });
  if (catalogChunks.length === 0) {
    throw new Error("could not identify the generated glyph catalogue chunk");
  }
  const eagerCatalogChunks = catalogChunks.filter((chunk) => pageEntries.has(chunk.file));
  console.log(
    `\nbundle-budget — familiar glyph catalog: ${catalogChunks.map((chunk) => `${kb(chunk.bytes).trim()} ${chunk.file}`).join(", ")}`,
  );
  if (eagerCatalogChunks.length > 0) {
    breached = true;
    console.error(
      `\n✗ bundle-budget: full familiar glyph catalogue is eager in /: ` +
        eagerCatalogChunks.map((chunk) => chunk.file).join(", "),
    );
  } else {
    console.log("✓ bundle-budget: full familiar glyph catalogue is lazy for /.\n");
  }
} catch (error) {
  failed = true;
  console.error(`\n✗ bundle-budget: could not verify lazy familiar glyph catalogue: ${error.message}`);
}

if (shellBytes > MAX_SHELL_BYTES) {
  breached = true;
  console.error(
    `\n✗ bundle-budget: always-loaded shell ${kb(shellBytes).trim()} exceeds budget ` +
      `${kb(MAX_SHELL_BYTES).trim()}.\n` +
      `  A dependency likely entered the shared bundle. Check for a new static import\n` +
      `  of a heavy module reachable from the app shell and route it through\n` +
      `  src/components/lazy-surfaces.tsx, or raise BUNDLE_MAX_SHELL_KB deliberately.`,
  );
}

if (largest && largest.bytes > MAX_CHUNK_BYTES) {
  breached = true;
  console.error(
    `\n✗ bundle-budget: largest chunk ${largest.file} (${kb(largest.bytes).trim()}) exceeds ` +
      `budget ${kb(MAX_CHUNK_BYTES).trim()}.\n` +
      `  A heavy dependency ballooned a single chunk. Split it or raise BUNDLE_MAX_CHUNK_KB.`,
  );
}

// --- Route-level CSS budgets (#3264) ---
// The client-reference manifests record every stylesheet a route injects.
// `_not-found` renders nothing but the root layout, so its CSS set IS the
// root stylesheet cost every route pays; `/page` is the home first load.
function routeCssBytes(manifestRelPath, label) {
  const manifestPath = path.join(nextDir, "server", "app", manifestRelPath);
  const source = readFileSync(manifestPath, "utf8");
  const files = [...new Set(source.match(/static\/chunks\/[\w-]+\.css/g) ?? [])];
  if (files.length === 0) throw new Error(`${label}: no css entries in ${manifestRelPath}`);
  const sized = files
    .map((file) => ({ file: file.replace("static/chunks/", ""), bytes: sizeOf(file) }))
    .sort((a, b) => b.bytes - a.bytes);
  return { files: sized, bytes: sized.reduce((a, f) => a + f.bytes, 0) };
}

try {
  const rootCss = routeCssBytes(path.join("_not-found", "page_client-reference-manifest.js"), "root");
  const homeCss = routeCssBytes("page_client-reference-manifest.js", "home");

  console.log(`bundle-budget — root-layout CSS (every route pays this):`);
  for (const f of rootCss.files) console.log(`  ${kb(f.bytes)}  ${f.file}`);
  console.log(`  ${kb(rootCss.bytes)}  TOTAL root CSS  (budget: ${kb(MAX_ROOT_CSS_BYTES)})`);
  headroom("root-layout CSS", rootCss.bytes, MAX_ROOT_CSS_BYTES);
  console.log(`\nbundle-budget — initial / route CSS:`);
  console.log(
    `  ${kb(homeCss.bytes)}  TOTAL first-load CSS across ${homeCss.files.length} stylesheets  (budget: ${kb(MAX_HOME_CSS_BYTES)})`,
  );
  headroom("initial / route CSS", homeCss.bytes, MAX_HOME_CSS_BYTES);

  if (rootCss.bytes > MAX_ROOT_CSS_BYTES) {
    breached = true;
    console.error(
      `\n✗ bundle-budget: root-layout CSS ${kb(rootCss.bytes).trim()} exceeds budget ` +
        `${kb(MAX_ROOT_CSS_BYTES).trim()}.\n` +
        `  A surface stylesheet likely re-entered src/app/globals.css (or a component\n` +
        `  in the always-loaded shell imported one). Import surface CSS from the\n` +
        `  surface's own components instead (#3264), or raise BUNDLE_MAX_ROOT_CSS_KB\n` +
        `  deliberately.`,
    );
  }
  if (homeCss.bytes > MAX_HOME_CSS_BYTES) {
    breached = true;
    console.error(
      `\n✗ bundle-budget: initial / route CSS ${kb(homeCss.bytes).trim()} exceeds budget ` +
        `${kb(MAX_HOME_CSS_BYTES).trim()}.\n` +
        `  A stylesheet for a mode- or open-gated surface entered the home first load.\n` +
        `  Check new css imports on components reachable from the / startup graph, or\n` +
        `  raise BUNDLE_MAX_HOME_CSS_KB deliberately.`,
    );
  }
} catch (error) {
  failed = true;
  console.error(`\n✗ bundle-budget: could not measure route CSS: ${error.message}`);
}

if (breached) process.exit(BUILD_GATE_EXIT_CODE);
if (failed) process.exit(1);
if (thin.length > 0) {
  console.log(
    `\n\u26a0 bundle-budget: within budget, but thin on ${thin.join(", ")}.\n` +
      `  Reclaim room (move surface CSS to component imports, #3264) or raise the\n` +
      `  cap deliberately with a justification — before it lands on someone else.`,
  );
}
console.log(`\n✓ bundle-budget: within budget.\n`);
