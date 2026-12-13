// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sidebar = readFileSync(new URL("./sidebar-minimal.tsx", import.meta.url), "utf8");
const chatSurface = readFileSync(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const titlebarCss = readFileSync(new URL("../styles/desktop-titlebar.css", import.meta.url), "utf8");
const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const statusBar = readFileSync(new URL("./status-bar.tsx", import.meta.url), "utf8");
const statusBarCss = readFileSync(new URL("../styles/status-bar.css", import.meta.url), "utf8");
const globals = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const desktopChrome = readFileSync(new URL("../styles/globals/desktop-chrome.css", import.meta.url), "utf8");

const shell = readFileSync(new URL("./shell.tsx", import.meta.url), "utf8");
assert.doesNotMatch(
  shell,
  /<ShellPeelReveal|import \{ ShellPeelReveal \}/,
  "the zero-width sidebar leaves the detail pane unwrapped",
);

// ── 1. Sidebar ─────────────────────────────────────────────────────────────
assert.match(
  sidebar,
  /<nav className="sidebar-minimal" aria-label="Primary">/,
  "the sidebar is a labelled navigation landmark",
);
assert.match(
  sidebar,
  /<SidebarFooter onOpenSettings=\{onOpenSettings\} \/>\s*<\/nav>/,
  "the shared footer closes the sidebar",
);

// ── 2. No desktop title row ──────────────────────────────────────────────────
// The sidebar carries the toggle, history and search (shell-edge-rails.test.ts);
// everything else sits on the page it belongs to.
assert.match(
  titlebarCss,
  /@media \(min-width: 1024px\)[\s\S]*?\n  \.shell-top \{ display: none; \}/,
  "the top bar takes no row from 1024px",
);
assert.doesNotMatch(workspace, /FamiliarMenuBar/, "the desktop menu bar stays retired");
assert.match(
  workspace,
  /needsYou=\{isMobile \? null : \(\s*<NeedsYouPopover\s+sessions=\{sessions\}\s+familiars=\{familiars\}[\s\S]{0,200}?onOpenSessions=\{showFamiliarChatList\}/,
  "Chat hosts the Needs-you inbox, and All sessions lands on the list",
);
assert.match(chatSurface, /\{needsYou\}/, "Chat draws the Needs-you trigger it is given");
assert.match(
  workspace,
  /notifications=\{isMobile \? null : \(\s*<NotificationBell\s+items=\{inboxItemsWithEphemeral\}[\s\S]{0,200}?badgeCount=\{notificationUnreadCount\}/,
  "Routines hosts the bell, with the same items and unread count as phones",
);
assert.match(
  sidebar,
  /chatNeedsCount/,
  "the Chat row counts what needs you, so it shows from every page",
);
// The bell popover must not be clipped by the slim band.
assert.match(
  desktopChrome,
  /\.shell-top \{[^}]*overflow: visible;/,
  "shell-top no longer clips (the bell popover hangs below the band)",
);
assert.match(
  desktopChrome,
  /\.shell-top:has\(\.notification-bell__popover\) \{[^}]*z-index: 140;/,
  "an open notification dropdown lifts its title-bar stacking context above shell content",
);
// The identity strip used to sit ABOVE the functional toolbar, separated from
// it by a horizontal hairline. The desktop chrome refresh (#4791) made them one
// row: the resizable rail owns the window's top-left corner, including the
// native traffic-light area, and workspace chrome begins at the rail's live
// edge. So the boundary turned vertical and both `border-bottom` declarations
// went to 0 — the strip has nothing below it to divide from any more.
// The guarantee is unchanged and re-pointed at where it now lives: native
// chrome does not run into workspace chrome, it is divided by a quiet hairline
// built from the design tokens.
const nativeTitleRailRule = desktopChrome.match(
  /:root\[data-tauri-titlebar\] \.shell-window-titlebar__rail \{[^}]*\}/,
)?.[0];
assert.ok(nativeTitleRailRule, "the native title strip has a rail region");
assert.match(
  nativeTitleRailRule,
  /border-right: 1px solid var\(--border-hairline\);/,
  "native macOS divides the title-strip rail from the workspace chrome beside it with a quiet hairline",
);
const nativeNavPanelRule = desktopChrome.match(
  /:root\[data-tauri-titlebar\] \.shell-nav-panel \{[^}]*\}/,
)?.[0];
assert.ok(nativeNavPanelRule, "the native layout styles the nav panel below the strip");
assert.match(
  nativeNavPanelRule,
  /box-shadow: inset -1px 0 0 var\(--border-hairline\);/,
  "that same hairline continues down the nav panel, so the divide is one unbroken line",
);

// ── 3. Bottom status bar ─────────────────────────────────────────────────────
assert.match(
  statusBar,
  /<footer className="status-bar" aria-label="Workspace status">/,
  "the status bar is a labelled footer landmark",
);
// Display-only chips are spans (no chevron, no pointer); actions are buttons.
assert.match(
  statusBar,
  /function InfoChip[\s\S]{0,400}?<span className="status-bar__chip"/,
  "context chips are non-interactive spans",
);
assert.doesNotMatch(
  statusBar,
  /status-bar__chip"[^>]*onClick/,
  "non-interactive chips carry no click handler",
);
assert.doesNotMatch(statusBar, /onViewTasks|taskCount/, "the strip carries no Tasks chip; the Tasks row and page do");
assert.match(
  statusBar,
  /onClick=\{\(\) => onOpenPr\(pr\.url\)\}/,
  "the PR chip opens the PR when a handler is wired",
);
assert.match(
  statusBarCss,
  /\.status-bar \{[\s\S]{0,400}?border-top: 1px solid var\(--border-hairline\);\s*\n\s*background: var\(--bg-panel\);/,
  "the strip is a hairline-topped panel band (semantic tokens)",
);
assert.doesNotMatch(
  statusBarCss,
  /#[0-9a-fA-F]{3,8}\b/,
  "status-bar.css uses semantic tokens only — no raw hex colors",
);
assert.match(
  statusBarCss,
  /\.status-bar__chip--action \{[\s\S]{0,200}?cursor: pointer;/,
  "only action chips take the pointer cursor",
);
assert.match(
  globals,
  /@import "\.\.\/styles\/status-bar\.css";/,
  "status-bar.css is imported app-wide (shell-level chrome)",
);
// Workspace wiring: session-scoped data on chat, graceful home fallback,
// mounted as a flex sibling under the detail content, hidden behind the gate.
assert.match(
  workspace,
  /const statusSession =\s*\n\s*mode === "chat" && statusSessionId\s*\n\s*\? sessions\.find\(\(s\) => s\.id === statusSessionId\) \?\? null\s*\n\s*: null;/,
  "session chips are scoped to chat mode's active session",
);
assert.match(
  workspace,
  /branch=\{statusSession \? statusSession\.workBranch \?\? statusSession\.git\?\.branch \?\? null : null\}/,
  "the branch chip prefers the per-session workBranch over the poll-time checkout branch",
);
assert.match(
  workspace,
  /const statusPr = sessionPrStatus\(statusSession\?\.pullRequest\);/,
  "the PR chip derives from the shared sessionPrStatus mapping",
);
assert.match(
  workspace,
  /normalizeProjectRoot\(p\.root\) === normalizeProjectRoot\(statusSession\.project_root\)/,
  "the project chip resolves the registered project by normalized root",
);
assert.match(
  workspace,
  /const primaryStatusPageId = primaryPaneRequest\?\.requestedPageId \?\? mode;/,
  "workspace derives the status-policy page from the requested primary pane before falling back to mode",
);
assert.match(
  workspace,
  /const statusBarVisibility = statusContextPolicy\(primaryStatusPageId\);/,
  "workspace derives strip visibility from the shared destination policy using the effective primary page",
);
assert.match(
  workspace,
  /const statusBarHasContext = Boolean\(/,
  "contextual surfaces only render the strip when existing shell context is present",
);
assert.match(
  workspace,
  /statusBarVisibility === "persistent" \|\| \(statusBarVisibility === "contextual" && statusBarHasContext\)/,
  "the strip stays visible for persistent surfaces and contextual surfaces with real context",
);
assert.doesNotMatch(
  workspace,
  /mode === "home" \|\| mode === "chat" \? \(\s*\n\s*<StatusBar/,
  "the strip no longer hardcodes Home and Chat as the only visible pages",
);
assert.match(
  workspace,
  /<StatusBar[\s\S]{0,700}?onOpenPr=\{\(url\) => openUrlInApp\(url\)\}/,
  "the PR chip opens in-app",
);
assert.match(
  workspace,
  /const primaryDetail = primaryPaneRequest[\s\S]*renderPaneRequest\(primaryPaneRequest, \(\) => setPrimaryPaneRequest\(null\)\)[\s\S]*: defaultDetail;/,
  "workspace resolves a single primary page before mounting the shared status-strip chrome",
);
assert.match(
  workspace,
  /const detail = \(\s*<div className="flex h-full min-h-0 min-w-0 flex-col">[\s\S]*<div className="min-h-0 min-w-0 flex-1">\{primaryDetail\}<\/div>[\s\S]*\{firstProjectGateOpen \? null : statusBar\}\s*<\/div>\s*\);/,
  "the strip mounts in shared primary-pane chrome and hides while the first-project gate is up",
);

console.log("shell-chrome-revamp.test.ts: ok");
