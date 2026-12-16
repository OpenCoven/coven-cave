// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const view = readFileSync(new URL("./familiar-growth-view.tsx", import.meta.url), "utf8");
const report = readFileSync(new URL("./familiar-growth-report.tsx", import.meta.url), "utf8");
// Read the sheet this view actually imports, not globals.css. cave-ii7xi
// (1cd3d940d) split surface-reporting.css: globals.css now carries
// shell-cards-and-controls.css in that slot, and surface-reporting.css became a
// route-level import — familiar-growth-view.tsx pulls it in directly. Every
// `.growth-*` rule asserted below moved with it, so pointing at globals.css
// asserts against a sheet that no longer contains them. That split updated
// css-module-order.test.ts and mobile-shell-smoke.test.ts but not this file,
// which is what turned main red.
const globals = readFileSync(
  new URL("../styles/globals/surface-reporting.css", import.meta.url),
  "utf8",
);

describe("Familiar growth view", () => {
  it("sorts the roster attention-first (stalled → quiet → steady → active)", () => {
    assert.match(view, /HEALTH_ORDER/);
    assert.match(view, /stalled: 0/);
    assert.match(view, /quiet: 1/);
    assert.match(view, /active: 3/);
  });

  it("summarizes roster health as triage chips in the hero", () => {
    assert.match(view, /growth-triage__chip/);
    assert.match(globals, /\.growth-triage__chip--stalled/);
    assert.match(globals, /\.growth-triage__chip--active/);
  });

  it("renders the 14-day session pulse in the report", () => {
    assert.match(report, /buildSessionPulse/);
    // Drawn by the shared bar chart (#6738): a keyboard path to each day, not a pointer-only tip.
    assert.match(report, /<BarChart\b/);
    assert.doesNotMatch(report, /<PulseBars|from "recharts"/);
    assert.match(report, /ariaLabel=\{pulseSummary\(pulse, familiarName\)\}/, "the chart is described by its data");
    assert.match(report, /totalSessions14d === 0 \? \[\]/, "a window with no sessions shows the empty state, not empty columns");
    assert.match(report, /emptyHint=\{[\s\S]{0,500}?href="\/\?mode=chat"/, "the empty state offers a next step");
  });

  it("shows week-over-week movement on the sessions tile", () => {
    assert.match(report, /pulseDelta/);
    assert.match(report, /<DeltaChip delta=\{weekDelta\.delta\}/);
    assert.match(report, /vs prior 7d/);
  });

  it("selects familiars via a dropdown so the roster scales to any count (cave-4d3n)", () => {
    assert.match(view, /import \{ StandardSelect, type StandardSelectGroup \} from "@\/components\/ui\/select"/);
    assert.match(view, /label="Select familiar"/, "the dropdown carries an accessible label");
    assert.match(view, /className="growth-picker__select focus-ring"/);
    assert.doesNotMatch(view, /growth-sidebar/, "the fixed sidebar roster list is gone");
    assert.match(globals, /\.growth-picker\s*\{/, "the picker bar has its own styles");
  });

  it("groups dropdown options by health, attention-first, and hides empty groups", () => {
    assert.match(view, /HEALTH_KEYS\.map\(\(key\) => \(\{/, "groups follow the stalled → active order");
    assert.match(view, /HEALTH_GROUP_LABELS\[key\]/);
    assert.match(view, /\$\{triage\[key\]\}/, "each group heading carries its familiar count");
    assert.match(view, /filter\(\(group\) => group\.options\.length > 0\)/);
    assert.match(view, /reportSummary\(familiarStats, retro\)/, "options keep the per-familiar summary as detail text");
  });

  it("shows the selected familiar's health dot in the dropdown trigger", () => {
    assert.match(view, /growth-picker__value/);
    assert.match(view, /growth-dot growth-dot--\$\{selected\.report\.healthLabel\}/);
  });

  it("announces quiet refreshes to assistive tech", () => {
    assert.match(view, /useAnnouncer/);
    assert.match(view, /announce\("Growth data refreshed\."\)/);
  });

  it("drops stale load settles — only the latest issued load writes state (cave-5p5m)", () => {
    // Mount, manual refresh, 60s poll, and on-focus refresh interleave; an
    // older slower response must not overwrite fresher data or raise a stale
    // error over it.
    assert.match(view, /const gen = \+\+generation\.current/);
    assert.match(view, /if \(generation\.current !== gen\) return;/);
    assert.match(view, /if \(generation\.current === gen\) \{\s*setLoading\(false\);/);
  });

  it("carries a truthful freshness stamp, set when data lands (cave-5p5m)", () => {
    assert.match(view, /setUpdatedAt\(new Date\(\)\.toISOString\(\)\)/, "stamped on load settle, not render");
    assert.match(view, /Updated <RelativeTime iso=\{updatedAt\} \/>/, "renders as a semantic relative time");
    assert.match(globals, /\.growth-hero__updated/, "the stamp has its own class");
  });

  it("responds to pane width via container queries", () => {
    assert.match(globals, /container-name: growth/);
    assert.match(globals, /@container growth \(max-width: 920px\)/);
  });

  it("tints signal cards by severity with a left border (not color alone)", () => {
    assert.match(globals, /\.growth-signal--crit \{ border-left-color: var\(--color-danger\); \}/);
  });

  it("keeps the triage surface live with a silent pausable poll", () => {
    assert.match(view, /usePausablePoll\(\(\) => void load\(\{ quiet: true, silent: true \}\), 60_000\)/);
    assert.match(view, /if \(quiet && !silent && errors\.length === 0\) announce\("Growth data refreshed\."\)/, "polls refresh without announcing; manual refresh still announces");
  });

  it("reads workspace memory without reporting false zeroes", () => {
    // Growth combined the canonical vault with the workspace file scan. The
    // vault is in the dedicated memory application now, so the file scan is the
    // source — and the property that mattered survives unchanged: an
    // unavailable read is reported as unavailable, never as a zero.
    assert.doesNotMatch(
      view,
      /loadCanonicalMemoryList|covenEntries/,
      "the retired vault loader and its entries are gone",
    );
    assert.match(view, /fetchResource<FileMemoryResponse>\("\/api\/memory"/);
    assert.match(
      view,
      /memoryAvailability:\s*fileMemoryReady \? "ready" : "unavailable"/,
    );
    assert.match(
      report,
      /stats\?\.memoryAvailability === "ready"/,
      "the visible memory summary checks availability before presenting a count",
    );
    assert.match(report, /Memory unavailable/);
  });

  it("gives every non-healthy growth signal a next-step action link", () => {
    assert.match(report, /function signalAction/, "signal kinds map to the surface where the fix happens");
    assert.match(report, /case "session-gap":/);
    assert.match(report, /Resume latest session/, "activity gaps resume the newest thread when one exists");
    assert.match(report, /case "no-memory":/);
    assert.match(report, /case "low-accept-rate":/);
    assert.match(report, /analytics#fa-confidence/, "retro signals drill into the confidence impact");
    assert.match(report, /className="growth-signal__action focus-ring"/, "actions render as styled links");
    assert.match(globals, /\.growth-signal__action\s*\{/);
  });

  it("turns the 14d session count into a drill-through to the analytics sessions list", () => {
    assert.match(report, /analytics#fa-sessions/, "activity head links to the recent-sessions section");
    assert.match(report, /className="growth-section__link focus-ring"/);
  });
});
