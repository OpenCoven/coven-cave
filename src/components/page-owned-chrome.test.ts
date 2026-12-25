// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The desktop title row is gone; its controls live on the pages they belong to.
// This file keeps the rules those controls brought with them.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const workspace = read("./workspace.tsx");
const desktopChrome = read("../styles/globals/desktop-chrome.css");
const foundations = read("../styles/globals/foundations.css");
const notificationBell = read("./notification-bell.tsx");
const needsYouPopover = read("./needs-you-popover.tsx");
const warmupRegistry = read("../lib/surface-warmup-registry.ts");

assert.match(
  needsYouPopover,
  /className="menu-bar__status focus-ring needs-you-trigger"[\s\S]{0,400}?aria-haspopup="dialog"[\s\S]{0,160}?aria-expanded=\{open\}/,
  "the trigger keeps the menu-bar status chrome and announces the popover",
);
// The badge counts ACTIONABLE work only. A count that is never zero is not a
// signal, which is the whole reason the running-activity trigger was retired.
assert.match(
  needsYouPopover,
  /count > 0 \? \(\s*<span[^>]*className="menu-bar__badge needs-you-trigger__badge"/,
  "the badge renders only when something actually needs you",
);
// The notification bell sits beside this trigger, so the trigger must not be a
// second bell (#6243). The raised hand is the app's "waiting on you" glyph.
assert.match(
  needsYouPopover,
  /<Icon name="ph:hand-palm" width=\{22\} height=\{22\} aria-hidden \/>/,
  "the Needs-you trigger uses the raised hand",
);
assert.doesNotMatch(
  needsYouPopover,
  /name="ph:bell/,
  "the Needs-you trigger never renders a bell, which belongs to notifications",
);
assert.doesNotMatch(
  needsYouPopover,
  /glass-overlay/,
  "the panel is opaque --bg-elevated, never glass: transcript text reading through this popover is the handoff's third P0 finding",
);
assert.match(
  notificationBell,
  /displayBadgeCount > 0 \? \(\s*<span[^>]*className="notification-bell__badge"[^>]*>[\s\S]{0,120}?\)\s*:\s*null/,
  "notification alerts render their badge only inside the displayBadgeCount conditional and fall back to null",
);
// #5956: a three-character count ("99+") at the old 15px size and -4px offset
// covered a third of its 14px glyph. The badge is smaller and sits off the
// button's top-right corner, so it overlaps the glyph by a sliver at most.
// #6781 (decision 2A): the count is set at the 10px label floor, not 9px.
{
  const rule = desktopChrome.match(/\.menu-bar__badge \{[^}]*\}/)?.[0] ?? "";
  assert.match(rule, /top:\s*-3px;/, "badge rides the button's top edge");
  assert.match(rule, /right:\s*-12px;/, "badge sits off the button's right edge, clear of the glyph");
  assert.match(rule, /padding:\s*0 3px;/, "tighter padding keeps 99+ narrow");
  assert.match(rule, /font-size:\s*var\(--text-2xs\);/, "the count sits at the 10px label floor");
}
assert.match(
  desktopChrome,
  /\.notification-bell__badge \{[\s\S]{0,180}?padding:\s*0 var\(--space-1\);/,
  "notification badges keep horizontal padding only on the base rule",
);
assert.match(
  desktopChrome,
  /\.notification-bell__badge \{[^}]*background:\s*color-mix\(in oklab, var\(--color-warning\) 14%, var\(--bg-raised\)\);/,
  "notification badges tint from the bell's warning hue over an opaque surface (the chip overlaps the glyph)",
);
assert.match(
  desktopChrome,
  /\.notification-bell__badge \{[^}]*border:\s*1px solid color-mix\(in oklab, var\(--color-warning\) 40%, var\(--bg-raised\)\);/,
  "the count chip is the bordered element — fill vs outline separates it from the solid glyph",
);
assert.match(
  foundations,
  /:root \{[\s\S]*?--color-danger:\s*oklch\(0\.74 0\.18 24\);\s*\n\s*--color-danger-foreground:\s*#111111;\s*\n\s*--color-danger-soft:/,
  "the default dark danger palette uses deterministic near-black foreground ink",
);
assert.match(
  foundations,
  /:root\[data-mode="light"\] \{[\s\S]*?--color-danger:\s*oklch\(0\.52 0\.20 24\);\s*\n\s*--color-danger-foreground:\s*#ffffff;\s*\n\s*--color-danger-soft:/,
  "the light danger palette overrides the foreground with deterministic white ink",
);
assert.match(
  desktopChrome,
  /\.notification-bell__badge \{[^}]*color:\s*var\(--color-warning\);/,
  "the count is solid warning text — same hue as the unread bell icon, per the one-token tint recipe",
);
assert.match(
  notificationBell,
  /name=\{displayBadgeCount > 0 \? "ph:bell-fill" : "ph:bell"\}/,
  "unread solidifies the bell glyph; idle keeps the outline — fill, not a second hue, is the unread channel",
);

// scheduleNeedsCount is still DERIVED in workspace — the sidebar Schedules
// badge consumes it .
assert.match(
  workspace,
  /const scheduleNeedsCount = inboxNeedsYou\.length;/,
  "the schedule needs-you count survives for the surfaces that still badge it",
);
assert.match(
  workspace,
  /<AskSalemView \/>/,
  "legacy Salem panes render only the retirement notice without a familiar binding",
);
assert.doesNotMatch(
  workspace,
  /SalemWidget|salemRetreating/,
  "Workspace should not render a floating Salem perch",
);

// The open (not-done) board cards are polled from /api/board — now through the
// warm-cache resource rather than a bare fetch — and kept with their familiar
// so the Tasks badge can scope the count.
assert.match(
  warmupRegistry,
  /defineResource\("board:cards", \(signal\) => json\(signal, "\/api\/board"\)/,
  "the board:cards resource is the one that reads /api/board",
);
assert.match(
  workspace,
  /readSurfaceResource<[\s\S]*?>\(\s*"board:cards"(?:, opts\?\.force === true)?,?\s*\)[\s\S]*\.filter\(\s*\(c\) => c\.status !== "done",?\s*\)[\s\S]*\.map\(\s*\(c\) => \(\{ familiarId: c\.familiarId \?\? null \}\)\s*\)/,
  "open (not-done) board cards are collected with their familiarId",
);

// The Tasks badge count is scoped: per-familiar when one is selected, the grand
// total only when "All familiars" (activeId === null) is selected.
assert.match(
  workspace,
  /boardTaskCount = useMemo\([\s\S]*activeId === null[\s\S]*openTaskCards\.length[\s\S]*openTaskCards\.filter\(\(c\) => c\.familiarId === activeId\)\.length/,
  "boardTaskCount is the active familiar's open-card count, or the grand total for All familiars",
);

assert.match(
  workspace,
  /<TopBar(?:(?!\/>)[\s\S])*onOpenQuickChat=\{startWorkspaceChat\}/,
  "workspace wires the surviving chrome quick-chat trigger to the shell-owned launch path",
);
assert.doesNotMatch(workspace, /QuickChatOverlay/, "the parallel in-app quick-chat overlay is retired");

console.log("page-owned-chrome.test.ts: ok");
