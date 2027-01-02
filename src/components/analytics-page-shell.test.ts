import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
async function source(path: string) {
  return readFile(new URL(path, root), "utf8");
}

const routePage = await source("app/familiars/[id]/analytics/page.tsx");
const dashPage = await source("app/dashboard/familiars/[id]/analytics/page.tsx");
const shell = await source("components/analytics-page-shell.tsx");
const workspaceShell = await source("components/shell.tsx");
const css = await source("styles/analytics-page-shell.css");
const desktopChrome = await source("styles/globals/desktop-chrome.css");
const navigation = await source("lib/workspace-navigation.ts");
const analyticsView = await source("components/familiar-analytics-view.tsx");

// ── The canonical analytics route wraps the view in the left-sidepanel shell ──
assert.match(dashPage, /import \{ AnalyticsPageShell \} from "@\/components\/analytics-page-shell"/, "/dashboard/familiars/[id]/analytics imports the shell");
assert.match(
  dashPage,
  /<AnalyticsPageShell>[\s\S]*<FamiliarAnalyticsView familiarId=\{id\} \/>[\s\S]*<\/AnalyticsPageShell>/,
  "/dashboard/familiars/[id]/analytics renders the analytics view inside AnalyticsPageShell (left sidepanel)",
);

// ── The old top-level twin is a redirect stub into the canonical tree
//    (route consolidation, cave-m4ih.5) — deep links keep working ─────────────
assert.match(routePage, /import \{ redirect \} from "next\/navigation"/, "/familiars/[id]/analytics is a redirect stub");
assert.match(
  routePage,
  /redirect\(`\/dashboard\/familiars\/\$\{encodeURIComponent\(id\)\}\/analytics\$\{suffix\}`\)/,
  "/familiars/[id]/analytics forwards into the canonical dashboard route (query preserved)",
);
assert.doesNotMatch(routePage, /AnalyticsPageShell/, "the stub renders nothing of its own");

// ── Standalone routes use the real application shell ───────────────────────────
assert.match(
  shell,
  /import \{ Shell, type ShellHandle, type ShellNavPolicy \} from "@\/components\/shell"/,
  "destination pages reuse the canonical workspace Shell",
);
assert.match(
  shell,
  /nav=\{<DestinationSidebar pathname=\{pathname\} \/>\}/,
  "the canonical Shell receives the standalone sidebar",
);
assert.match(
  shell,
  /navPolicy=\{destinationNavPolicy\(pathname\)\}/,
  "the standalone shell picks its navigation policy per destination",
);
assert.match(
  shell,
  /return pathname\.startsWith\("\/settings"\) \? "visit-collapsed" : "remembered";/,
  "Settings opens with the rail collapsed without touching the remembered preference (#6083); every other standalone route shares it",
);
assert.doesNotMatch(
  shell,
  /\baps(?:-|")/,
  "the deleted parallel aps frame is no longer rendered",
);

// ── The sidebar and mobile navigation share canonical registries/primitives ───
// The Home/Chat section switcher is retired (cave-fh9so): Chat is a
// destination in one flat list rather than a mode the rail toggles between, so
// there is no switcher left to share. What must still hold is that this
// standalone shell derives its rows from the SAME registry the workspace uses
// rather than hard-coding a second list.
assert.doesNotMatch(shell, /NavSectionTabs/, "the retired section switcher is not resurrected here");
// Same list, same order as the workspace rail: both read sidebarDestinations().
// Reading VISIBLE_WORKSPACE_NAV_ITEMS here listed Explore as Memories, Browser,
// Canvas while every workspace page showed Browser, Canvas, Memories (#6724).
assert.match(
  shell,
  /import \{ sidebarDestinations \} from "@\/lib\/workspace-destination-policy";/,
  "standalone sidebar rows come from the workspace rail's own destination list",
);
assert.doesNotMatch(shell, /VISIBLE_WORKSPACE_NAV_ITEMS/, "the standalone rail no longer keeps its own ordering");

// Settings, Dashboard and Analytics render THIS rail, not the workspace's, so
// anything the workspace rail leads with and this one lacks reads as a
// different sidebar rather than the same one on a different route. New chat
// was exactly that gap (cave-10kr8).
const railHeader = await source("components/sidebar-rail-header.tsx");
assert.match(railHeader, /rail-header__new/, "the workspace rail leads with New chat");
assert.match(shell, /rail-header__new/, "…and so does the standalone rail");
assert.match(shell, /rail-header__new-label[^>]*>\s*New chat\s*</, "with the same label");
// A client link, not a button or raw anchor: there is no workspace mounted on
// these routes to hand a compose to, so it deep-links without reloading the
// Next/Tauri document.
assert.match(shell, /import Link from "next\/link";/, "the standalone control uses Next Link");
assert.match(
  shell,
  /<Link\s+className="rail-header__new focus-ring"\s+href="\/\?mode=chat"\s+title=\{platformizeHint\("New chat \(⌘N\)", keys\)\}>[\s\S]*?<span className="rail-header__new-label">New chat<\/span>[\s\S]*?<\/Link>/,
  "the standalone control preserves its link destination, styling, shortcut title, and accessible label",
);
// The same header box as SidebarRailHeader, not a lookalike: the control sat
// outside .rail-header, so it rode higher than the workspace's and touched the
// Workspace heading, and it had no ⌘N hint (#6724).
assert.match(
  shell,
  /<div className="rail-header">\s*<div className="rail-header__actions">\s*<Link\s+className="rail-header__new focus-ring"/,
  "New chat sits in the same .rail-header box the workspace rail uses",
);
assert.match(
  shell,
  /<kbd className="rail-header__new-kbd">\{platformizeHint\("⌘N", keys\)\}<\/kbd>/,
  "with the same ⌘N hint",
);
assert.doesNotMatch(shell, /sidebar-minimal__new/, "the lookalike padding wrapper is gone");
assert.doesNotMatch(
  await source("styles/sidebar-minimal/sidebar-sections.css"),
  /\.sidebar-minimal__new/,
  "…and so is its stylesheet rule",
);
// The hint has to be true here too: on a standalone route ⌘N opens a new chat
// in the workspace, the destination the button itself links to.
assert.match(
  shell,
  /event\.key\.toLowerCase\(\) === "n"[\s\S]{0,200}router\.push\("\/\?mode=chat"\)/,
  "⌘N on a standalone route opens a new chat",
);
assert.doesNotMatch(shell, /<a\b[^>]*\bhref="\/\?mode=chat"/, "New chat is not a raw same-origin anchor");

// Settings and Dashboard render through this shell, so its rail is the one the
// user sees on those pages. It must be grouped the way the workspace rail is —
// a flat list here made them the only two pages whose sidebar looked different.
assert.match(shell, /import \{ SidebarSection \}/, "the standalone rail uses the shared section primitive");
assert.match(
  shell,
  /<SidebarSection id="navigation" label="Daily" labelHidden>/,
  "with the same unheaded daily rows as the workspace rail",
);
assert.match(
  shell,
  /<SidebarSection\s+id="explore"\s+label="Explore"\s+hideWhenEmpty/,
  "…and the same Explore group for the quiet destinations",
);
// The unlabelled step that used to separate the quiet rows is gone: the
// heading carries that meaning, and both together read as a gap inside a
// titled group.
assert.doesNotMatch(shell, /sidebar-folder-row--quiet-lead/, "no unlabelled step survives beside the Explore heading");
assert.match(shell, /className="sidebar-minimal"/, "standalone sidebar uses the canonical sidebar host");
assert.match(shell, /className=\{`sidebar-folder-row focus-ring/, "standalone links use canonical destination-row styling");
assert.match(shell, /<SidebarFooter[\s\S]*activeDestination=/, "standalone sidebar reuses the shared Dashboard/Settings footer");
assert.match(shell, /<MobileBottomTabs/, "mobile destinations use the same bottom navigation as the workspace");
assert.match(navigation, /\{ id: "chat", label: "Chat"/, "canonical navigation registry includes Chat");
assert.match(navigation, /\{ id: "chat", label: "Chat"/, "canonical navigation registry includes Chat");
assert.match(navigation, /\{ id: "board", label: "Tasks"/, "canonical navigation registry includes Tasks");

// ── Desktop and mobile chrome come from the shared Shell implementation ──────
assert.match(workspaceShell, /<DesktopHistoryNav \/>/, "the canonical Shell owns browser history controls");
assert.match(workspaceShell, /className="shell-detail-panel"/, "the canonical Shell owns the inset detail frame");
assert.match(workspaceShell, /<MobileDrawer/, "the canonical Shell owns responsive sidebar drawers");
assert.match(shell, /shellRef\.current\?\.toggleNav\(\)/, "the destination mobile bar toggles the canonical nav drawer");
assert.match(css, /\.destination-shell__mobile-title/, "destination-only CSS is limited to the mobile title slot");
assert.doesNotMatch(css, /\.aps/, "no parallel shell geometry remains");
assert.match(desktopChrome, /\.shell-frame \.settings-shell__header/, "settings avoids a duplicate traffic-light inset inside the shared Shell");
assert.match(desktopChrome, /\.shell-frame \.dr-topbar/, "dashboard breadcrumbs avoid a duplicate traffic-light inset inside the shared Shell");
assert.doesNotMatch(analyticsView, /<main className="fa-page"/, "familiar analytics does not nest a second main landmark inside Shell");

console.log("analytics-page-shell guard passed");

assert.doesNotMatch(shell, /<SidebarSection id="planning"/, "Planning rows join the daily run instead of their own heading");
assert.match(shell, /section === "workspace" \|\| section === "planning"/, "the daily run is Workspace + Planning, in policy order");
