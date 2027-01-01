// Route inventory (issue #3283, cave-m4ih.5): every page route must carry a
// declared IA classification, mirroring how api-contracts.test.ts governs API
// routes. Adding a page.tsx without classifying it here fails the suite, so
// the route surface can only grow deliberately. The classifications also
// carry teeth: redirect stubs must actually redirect into the canonical
// /dashboard tree, and dev-only pages must stay out of every navigation host.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { escapeRegExp } from "../lib/string-literals.ts";
import { isWorkspaceMode } from "../lib/workspace-mode.ts";

const appDir = fileURLToPath(new URL(".", import.meta.url));

// kinds:
//   workspace   — the single-page workspace shell (all WorkspaceMode surfaces)
//   destination — a real standalone page with an IA slot (breadcrumb back to /,
//                 or linked from the workspace/dashboard)
//   redirect    — compatibility stub that forwards into a canonical route;
//                 kept so old deep links never 404
//   window-host — not navigation: a route loaded by a dedicated native window
//   access-gate — pre-approval pairing, without authenticated workspace chrome
//   dev-only    — design/review reference pages; never linked from nav hosts
type RouteEntry = { file: string; pattern: RegExp };
type RouteSpec =
  | { kind: "workspace" | "window-host" | "dev-only" }
  | { kind: "destination"; entry: RouteEntry }
  | { kind: "access-gate"; component: string; entry: RouteEntry }
  | { kind: "redirect"; target: string; leaf?: string };
const ROUTE_INVENTORY: Record<string, RouteSpec> = {
  "/": { kind: "workspace" },
  "/connect": {
    kind: "access-gate",
    component: "DevicePairing",
    entry: {
      file: "./api/mobile-handoff/route.ts",
      pattern: /new URL\("\/connect", discovery\.serveUrl\)/,
    },
  },
  "/dashboard": {
    kind: "destination",
    entry: {
      file: "../components/sidebar-footer.tsx",
      pattern: /href="\/dashboard"/,
    },
  },
  "/dashboard/familiars/growth": {
    kind: "destination",
    entry: {
      file: "../components/dashboard/bento-dashboard.tsx",
      pattern: /href="\/dashboard\/familiars\/growth"/,
    },
  },
  "/dashboard/familiars/[id]/analytics": {
    kind: "destination",
    entry: {
      file: "../components/familiars-view-sections.tsx",
      pattern: /href=\{`\/dashboard\/familiars\/\$\{encodeURIComponent\(familiar\.id\)\}\/analytics`\}/,
    },
  },
  "/dashboard/familiars/[id]/profile": {
    kind: "destination",
    entry: {
      file: "../components/familiars-view-sections.tsx",
      pattern: /href=\{`\/dashboard\/familiars\/\$\{encodeURIComponent\(familiar\.id\)\}\/profile`\}/,
    },
  },
  "/settings": {
    kind: "destination",
    entry: {
      file: "../components/workspace.tsx",
      pattern: /nextRouter\.push\("\/settings"\)/,
    },
  },
  "/weaves": {
    kind: "destination",
    entry: {
      file: "../components/grimoire-view.tsx",
      pattern: /href="\/weaves"/,
    },
  },
  "/proposals": {
    kind: "destination",
    // The Weaves header carries the one primary action into the queue; both
    // threads surfaces share that header component. Weaves passes its own
    // query along (#6746), so the link defaults to the bare route.
    entry: {
      file: "../components/threads-chrome.tsx",
      pattern: /proposalsHref = "\/proposals"/,
    },
  },
  "/profile": {
    kind: "destination",
    entry: {
      file: "../components/settings-profile.tsx",
      pattern: /href="\/profile"/,
    },
  },
  "/daily-report/[date]": {
    kind: "destination",
    entry: {
      file: "../lib/daily-summary-notifications.ts",
      pattern: /return `\/daily-report\/\$\{dateSlug\(now\)\}`/,
    },
  },
  "/quick-chat": { kind: "window-host" },
  "/retro": { kind: "redirect", target: "/dashboard/familiars/growth" },
  "/dashboard/retro": { kind: "redirect", target: "/dashboard/familiars/growth" },
  "/familiars/growth": { kind: "redirect", target: "/dashboard/familiars/growth" },
  "/familiars/[id]/analytics": { kind: "redirect", target: "/dashboard/familiars/", leaf: "/analytics" },
  "/familiars/[id]/profile": { kind: "redirect", target: "/dashboard/familiars/", leaf: "/profile" },
  "/aesthetic": { kind: "dev-only" },
  // Same standing as /aesthetic and for the same reason: a contributor-facing
  // reference, not a destination. It renders the vendored Beautiful UI set so a
  // palette switch can be checked against all 19 at once (docs/beautiful-ui.md).
  "/aesthetic/beautiful": { kind: "dev-only" },
  // The chart gallery: every chart variant with data and empty, for the same
  // contributor audience (docs/coven-design-language.md, "Charts").
  "/aesthetic/charts": { kind: "dev-only" },
  // CovenWiki Phase 2 (#5440) ships the read-only render route with no
  // navigation entry: nothing links /wikis yet and its empty state points at
  // the generate CLI. Classified dev-only until a Phase 3 entry point exists;
  // promoting it to a destination means mounting AnalyticsPageShell and
  // declaring the link that reaches it.
  "/wikis": { kind: "dev-only" },
  "/wikis/[repo]/[[...slug]]": { kind: "dev-only" },
};

// ── Discover every page.tsx under src/app ────────────────────────────────────
function discoverRoutes(dir: string, prefix = ""): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      // Route groups "(group)" and parallel routes "@slot" don't add segments,
      // but this app uses neither — treat them as plain segments if they appear
      // so they surface in the inventory diff and force a classification call.
      routes.push(...discoverRoutes(path.join(dir, entry.name), `${prefix}/${entry.name}`));
    } else if (entry.name === "page.tsx" || entry.name === "page.ts") {
      routes.push(prefix === "" ? "/" : prefix);
    }
  }
  return routes;
}

const discovered = discoverRoutes(appDir).sort();
const declared = Object.keys(ROUTE_INVENTORY).sort();

for (const route of discovered) {
  assert.ok(
    ROUTE_INVENTORY[route],
    `new page route "${route}" must be classified in ROUTE_INVENTORY (workspace / destination / redirect / window-host / access-gate / dev-only) — see issue #3283`,
  );
}
for (const route of declared) {
  assert.ok(
    discovered.includes(route),
    `ROUTE_INVENTORY declares "${route}" but no page file exists — remove the stale entry`,
  );
}

// ── Redirect stubs actually redirect, into their declared canonical target ───
for (const [route, spec] of Object.entries(ROUTE_INVENTORY)) {
  if (spec.kind !== "redirect") continue;
  const file = path.join(appDir, route.replace(/^\//, ""), "page.tsx");
  const source = readFileSync(file, "utf8");
  const executableSource = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(
    executableSource,
    /import \{ redirect \} from "next\/navigation"/,
    `${route} must import next/navigation's redirect`,
  );
  const leafPattern = spec.leaf ? `[^\\r\\n]*${escapeRegExp(spec.leaf)}[^\\r\\n]*` : "";
  const redirectPattern = new RegExp(
    `^\\s*redirect\\(\\s*(["'\\\`])${escapeRegExp(spec.target)}${leafPattern}\\1\\s*\\);?`,
    "m",
  );
  assert.match(
    executableSource,
    redirectPattern,
    `${route} must redirect into ${spec.target}${spec.leaf ?? ""}…`,
  );
  assert.doesNotMatch(source, /return \(|return </, `${route} is a pure stub — it must not render JSX of its own`);
}

// ── Destination pages carry the standalone left side-panel ───────────────────
// Destination routes render outside the SPA workspace, so every one mounts
// AnalyticsPageShell. That adapter now delegates to the canonical Shell and
// sidebar primitives instead of maintaining parallel app chrome. Window-hosts
// (overlay windows), pre-approval access gates and dev-only pages stay bare.
for (const [route, spec] of Object.entries(ROUTE_INVENTORY)) {
  if (spec.kind !== "destination" && spec.kind !== "access-gate") continue;
  const file = path.join(appDir, route.replace(/^\//, ""), "page.tsx");
  const source = readFileSync(file, "utf8");
  if (spec.kind === "destination") {
    assert.ok(
      source.includes("AnalyticsPageShell"),
      `${route} is a destination route — it must mount AnalyticsPageShell so the universal page frame is present`,
    );
  } else {
    assert.match(source, new RegExp(`<${spec.component}\\s*/>`), `${route} must render its access gate`);
    assert.ok(!source.includes("AnalyticsPageShell"), `${route} must not mount authenticated chrome before approval`);
  }
  assert.ok(spec.entry, `${route} must declare its entry point`);
  const entrySource = readFileSync(path.resolve(appDir, spec.entry.file), "utf8");
  assert.match(
    entrySource,
    spec.entry.pattern,
    `${route} must stay reachable from ${spec.entry.file}`,
  );
}

// ── Static workspace deep links use the accepted mode vocabulary ────────────
// A typo such as `/?mode=familiars` silently falls back to the startup surface
// because readModeParam rejects it. Scan production source strings so invalid
// links fail here instead of becoming dead-end UI.
function discoverSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...discoverSourceFiles(fullPath));
    else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.")
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

const srcDir = path.resolve(appDir, "..");
for (const file of discoverSourceFiles(srcDir)) {
  const source = readFileSync(file, "utf8");
  for (const match of source.matchAll(/(["'`])\/\?mode=([a-z-]+)(?=[&#"'`])/g)) {
    const mode = match[2];
    assert.ok(
      isWorkspaceMode(mode),
      `${path.relative(srcDir, file)} links to invalid workspace mode "${mode}"`,
    );
  }
}

// ── Dev-only pages stay out of every navigation host ─────────────────────────
const componentsDir = new URL("../components/", import.meta.url);
const navHosts = [
  ["sidebar-minimal.tsx", componentsDir],
  ["mobile-bottom-tabs.tsx", componentsDir],
  ["command-palette.tsx", componentsDir],
  ["sidebar-footer.tsx", componentsDir],
  ["workspace.tsx", componentsDir],
  ["keyboard-shortcuts.ts", new URL("../lib/", import.meta.url)],
];
const devOnlyRoutes = Object.entries(ROUTE_INVENTORY)
  .filter(([, spec]) => spec.kind === "dev-only")
  .map(([route]) => route);
for (const [file, base] of navHosts) {
  const source = readFileSync(new URL(file, base), "utf8");
  for (const route of devOnlyRoutes) {
    assert.ok(
      !source.includes(`"${route}"`) && !source.includes(`'${route}'`) && !source.includes(`\`${route}\``),
      `${file} must not link the dev-only route ${route}`,
    );
  }
}

console.log(`route-inventory: ${discovered.length} routes classified`);
