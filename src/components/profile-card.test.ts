import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildProfileCardViewModel,
  loadProfileCardData,
} from "./profile-card-data.ts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

describe("Profile card wiring (cave-ujbr)", () => {
  it("mounts ProfileCardView on the canonical familiar profile route and the human /profile route", () => {
    const source = read("../app/dashboard/familiars/[id]/profile/page.tsx");
    assert.match(source, /import \{ ProfileCardView \} from "@\/components\/profile-card"/);
    assert.match(source, /<AnalyticsPageShell>/);
    assert.match(source, /<ProfileCardView kind="familiar" familiarId=\{id\} \/>/);
    assert.match(source, /force-dynamic/);
    // The old top-level twin is a redirect stub into the canonical tree
    // (route consolidation, cave-m4ih.5) — deep links keep working.
    const stub = read("../app/familiars/[id]/profile/page.tsx");
    assert.match(stub, /import \{ redirect \} from "next\/navigation"/);
    assert.match(stub, /redirect\(`\/dashboard\/familiars\/\$\{encodeURIComponent\(id\)\}\/profile\$\{suffix\}`\)/);
    assert.doesNotMatch(stub, /ProfileCardView/, "the stub renders nothing of its own");
    const human = read("../app/profile/page.tsx");
    assert.match(human, /<ProfileCardView kind="human" \/>/);
    assert.match(human, /<AnalyticsPageShell>/);
  });

  it("renders the reference card's regions: rail, stat band, heatmap, panels, collaborators, footer", () => {
    const source = read("./profile-card.tsx");
    assert.match(source, /import "@\/styles\/profile-card\.css"/);
    for (const region of [
      "pfc-rail",
      "pfc-wordmark",
      "pfc-nameplate",
      "pfc-stat-band",
      "pfc-heatmap",
      "pfc-panels",
      "pfc-collab",
      "pfc-foot",
    ]) {
      assert.match(source, new RegExp(region), `missing region class ${region}`);
    }
    // Numbers come from the pure model; the heatmap carries an SR summary.
    assert.match(source, /buildProfileCardViewModel/);
    assert.match(source, /role="img" aria-label=\{summary\}/);
    assert.doesNotMatch(source, /pfc-rail-chip/);
    assert.match(source, /pfc-collab-name">\{familiar\.display_name\}/, "collaborator names display without hover");
    assert.match(source, /trend \? \([\s\S]*?<Sparkline/, "trend chart is conditional");
    // The restyle (#6738): the card's own data ink, a unit and a readable week
    // in the tooltip, and hover marks on the card's surface in every app theme.
    assert.match(source, /const SPARK_COLOR = "var\(--pfc-mint-4\)";/, "the sparkline draws in the heatmap's mint, not the text colour");
    assert.match(source, /<Sparkline points=\{trend\} color=\{SPARK_COLOR\} height=\{44\} formatValue=\{sessionsLabel\} \/>/);
    assert.match(source, /label: weekOfLabel\(point\.label\)/, "a week is named in words, not by its ISO key");
    const sparkline = read("./ui/sparkline.tsx");
    assert.match(sparkline, /stroke="var\(--spark-surface, var\(--bg-raised\)\)"/, "the hover marker's ring follows the surface behind it");
    assert.match(sparkline, /stroke="var\(--spark-rule, var\(--border-strong\)\)"/, "the hover rule follows that surface's border");
    const sheet = read("../styles/profile-card.css");
    assert.match(sheet, /\.pfc-panel-spark \{[^}]*--spark-surface: var\(--pfc-card\);[^}]*--spark-rule: var\(--pfc-border\);/);
    assert.match(sheet, /\.pfc-panel-spark \.spark-line \{\s*stroke-width: 2px;/, "the card's sparkline takes a plot's 2px line");
    assert.match(sheet, /\.pfc-panel-spark \.spark-area \{\s*opacity: 0\.1;/, "and a 10% wash");
    assert.match(sparkline, /className="spark-line"/);
    assert.match(sparkline, /className="spark-area"/);
    // Live like the analytics page, avatar via the sidecar-auth-safe image.
    assert.match(source, /usePausablePoll/);
    assert.match(source, /AuthedImage/);
  });

  it("keeps the card's heatmap legend and names its adaptive time range", () => {
    const source = read("./profile-card.tsx");
    assert.match(source, /coven session activity/);
    assert.match(source, /LESS/);
    assert.match(source, /MORE/);
    assert.match(source, /past \$\{vm\.model\.heatmap\.windowDays\} days/);
    assert.match(source, /COVEN CAVE \(based on the \{activityWindowLabel\}\)/);
    assert.match(source, /top collaborators/);
  });

  it("links roster cards to per-familiar profiles beside the analytics link", () => {
    const source = read("./familiars-view-sections.tsx");
    assert.match(source, /href=\{`\/dashboard\/familiars\/\$\{encodeURIComponent\(familiar\.id\)\}\/profile`\}/);
    assert.match(source, /aria-label=\{`Open profile for \$\{familiar\.display_name\}`\}/);
    assert.match(source, />\s*Profile\s*</);
  });

  it("cross-links analytics → profile and settings → the human profile card", () => {
    // The analytics workbench carries the crossing link in its familiar dock
    // (the surface's breadcrumb column), not the stage composition.
    const analytics = read("./familiar-analytics-dock.tsx");
    assert.match(analytics, /href=\{`\/dashboard\/familiars\/\$\{encodeURIComponent\(model\.familiarId\)\}\/profile`\}/);
    const settings = read("./settings-profile.tsx");
    assert.match(settings, /href="\/profile"/);
    assert.match(settings, /View profile card →/);
  });

  it("returns familiar and human profiles to real parent destinations", () => {
    const source = read("./profile-card.tsx");
    assert.match(source, /href="\/\?mode=agents"/, "familiar profiles return to the Familiars surface");
    assert.match(source, /href="\/settings"/, "the human profile returns to Settings");
    assert.doesNotMatch(source, /\/\?mode=(?:familiars|settings)/, "profile navigation never targets invalid workspace modes");
  });

  it("keeps the fixed-dark card's data monospace and sets plain serif headings and square heatmap cells", () => {
    const css = readFileSync(new URL("../styles/profile-card.css", import.meta.url), "utf8");
    assert.match(css, /\.pfc-page \{[^}]*--font-mono/);
    for (const heading of ["pfc-wordmark", "pfc-nameplate"]) {
      const rules = css.match(new RegExp(`\\.${heading} \\{([^}]+)\\}`))?.[1] ?? "";
      assert.match(rules, /var\(--font-serif\)/);
      assert.doesNotMatch(rules, /gradient/);
    }
    const cell = css.match(/\n\.pfc-cell \{[^}]*\}/)?.[0] ?? "";
    assert.match(cell, /aspect-ratio: 1/);
    assert.doesNotMatch(cell, /height:/);
    // The mint activity ramp — all five heatmap levels are styled.
    for (const level of [0, 1, 2, 3, 4]) {
      assert.match(css, new RegExp(`\\.pfc-cell\\[data-level="${level}"\\]`));
    }
  });

  it("stretches the card to fill the page height and width (no 1200px island)", () => {
    const css = readFileSync(new URL("../styles/profile-card.css", import.meta.url), "utf8");
    // The page is a flex column so the card can absorb the remaining height…
    assert.match(css, /\.pfc-page \{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;/);
    // …and the card takes it, pinning the footer row to the card's bottom edge.
    assert.match(css, /\.pfc-card \{[\s\S]*?flex: 1;/);
    assert.match(css, /\.pfc-card \{[\s\S]*?grid-template-rows: 1fr auto;/);
    // The metric panels absorb vertical growth inside the main column.
    assert.match(css, /\.pfc-panels \{[\s\S]*?flex: 1;/);
    // No fixed width caps anywhere — the card, topnav and callout track the page.
    assert.doesNotMatch(css, /max-width: 1200px/);
  });

  it("says a familiar's memory count is unavailable rather than a dash or a zero", async () => {
    // #6357: the card used to print "—" while the roster showed a count. It now
    // reads the roster's workspace-memory source; when that read fails the tile
    // says "unavailable" (never "0", never a bare dash).
    //
    // Memory availability still never lands in `errors`. That list is what makes
    // ProfileCard abort a refresh and keep stale data, so an enrichment landing
    // there meant every refresh off Cave's own host failed permanently over data
    // that had loaded fine.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const value = String(url);
      const body =
        value === "/api/familiars"
          ? {
              ok: true,
              familiars: [{ id: "cody", display_name: "Cody", role: "agent" }],
            }
          : value.startsWith("/api/memory")
            ? { ok: false, error: "memory offline" }
            : { ok: true, sessions: [] };
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as typeof fetch;

    try {
      const data = await loadProfileCardData("familiar", "cody");
      const viewModel = buildProfileCardViewModel(data);
      const memoryTile = viewModel.model.statTiles.find(
        (tile) => tile.label === "memories",
      );

      assert.equal(data.memoryAvailability, "unavailable");
      assert.equal(memoryTile?.value, "unavailable");
      assert.deepEqual(viewModel.errors, []);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("counts the same workspace memory the roster does", async () => {
    const originalFetch = globalThis.fetch;
    const requested: string[] = [];
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const value = String(url);
      requested.push(value);
      const body =
        value === "/api/familiars"
          ? { ok: true, familiars: [{ id: "cody", display_name: "Cody", role: "agent" }] }
          : value.startsWith("/api/memory")
            ? {
                ok: true,
                entries: [
                  { familiarId: "cody", relPath: "a.md", modified: "2026-10-30T00:00:00.000Z" },
                  { familiarId: "cody", relPath: "b.md", modified: "2026-10-30T00:00:00.000Z" },
                  { familiarId: "nova", relPath: "c.md", modified: "2026-10-30T00:00:00.000Z" },
                ],
              }
            : { ok: true, sessions: [] };
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as typeof fetch;

    try {
      const data = await loadProfileCardData("familiar", "cody");
      const viewModel = buildProfileCardViewModel(data);
      assert.ok(requested.includes("/api/memory?familiarId=cody"));
      assert.ok(requested.includes("/api/sessions/list?classifyFamiliarWorkspace=1"));
      assert.equal(viewModel.model.statTiles.find((tile) => tile.label === "memories")?.value, "2");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
