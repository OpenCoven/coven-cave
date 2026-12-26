// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const component = readFileSync(new URL("./tray-quick-chat.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/quick-chat/page.tsx", import.meta.url), "utf8");
const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const controls = readFileSync(new URL("./quick-chat-controls.tsx", import.meta.url), "utf8");
// Quick-chat state + send logic lives in the shared useQuickChat hook — one
// instance per tab, so every quick chat holds its own thread.
const hook = readFileSync(new URL("../lib/use-quick-chat.ts", import.meta.url), "utf8");
const glassCss = readFileSync(new URL("../styles/quick-chat-glass.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("../../src-tauri/src/window_geometry.rs", import.meta.url), "utf8");
const tauriConf = readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8");
const cargo = readFileSync(new URL("../../src-tauri/Cargo.toml", import.meta.url), "utf8");

assert.match(
  page,
  /import \{ TrayQuickChat \} from "@\/components\/tray-quick-chat"/,
  "quick-chat route renders the tray quick chat component",
);
assert.match(
  component,
  /useQuickChat\(\{ preferredFamiliarId: initialFamiliarId \}\)/,
  "each tab pane runs its own useQuickChat, opening on the familiar it inherited",
);
assert.match(hook, /fetch\("\/api\/familiars"/, "quick chat loads the familiar roster");
// Suspense hide / StrictMode re-runs effects with refs preserved: the roster
// effect's cleanup must abort AND un-latch (unless a load completed), or a
// tab pane that suspends on a cold chunk sticks on "Loading…" forever.
assert.match(
  hook,
  /controller\.abort\(\);\s*\n\s*if \(!rosterLoadedRef\.current\) rosterStartedRef\.current = false;/,
  "the roster load un-latches on cleanup so an effect re-run refetches",
);
assert.match(
  hook,
  /resolveQuickChatTarget\(raw, familiars, selectedFamiliarId\)/,
  "quick chat resolves @familiar mentions before sending (sendText pipeline)",
);
assert.match(
  hook,
  /streamFamiliarText\(\{[\s\S]*familiarId: target\.familiarId,[\s\S]*prompt: target\.prompt/,
  "quick chat sends through the sanctioned familiar chat bridge",
);

// ── Multiple quick chats ─────────────────────────────────────────────────────
// New tabs restore the configured default rather than a recent actor.
assert.match(
  component,
  /useState<TabDescriptor\[]>\(\[\{ id: 1, initialFamiliarId: null, showAgentPicker: false \}\]\)/,
  "the boot tab starts with compact controls (agent picker hidden)",
);
assert.match(
  component,
  /setTabs\(\(prev\) => \[\.\.\.prev, \{ id, initialFamiliarId: null, showAgentPicker: true \}\]\)/,
  "clicking + opens a new chat with the agent picker visible",
);
assert.match(component, /aria-label="New chat"/, "the header exposes an add-chat button");
assert.match(
  component,
  /if \(key === "n"\) \{\s*\n\s*event\.preventDefault\(\);\s*\n\s*addTab\(\)/,
  "⌘/Ctrl+N opens a new quick chat",
);
assert.match(
  component,
  /else if \(key === "w"\) \{\s*\n\s*event\.preventDefault\(\);\s*\n\s*closeTab\(activeIdRef\.current\)/,
  "⌘/Ctrl+W closes the active quick chat",
);

// Tabs are real tabs to assistive tech, and background panes stay mounted so
// an in-flight reply keeps streaming behind the active tab.
assert.match(component, /role="tablist" aria-label="Quick chats"/, "the tab strip is a labelled tablist");
assert.match(component, /role="tab"/, "each chat pill is a tab");
assert.match(component, /role="tabpanel"/, "each chat body is a tabpanel");
assert.match(component, /hidden=\{!active\}/, "background tabs hide without unmounting");
assert.match(
  glassCss,
  /\.tray-quick-chat__pane\[hidden\] \{\s*\n\s*display: none;/,
  "the pane's display:flex must not defeat the hidden attribute",
);
const threadCss = readFileSync(new URL("../styles/quick-chat.css", import.meta.url), "utf8");
const threadLayout = threadCss.match(/\.quick-chat-thread \{([^}]*)\}/)?.[1] ?? "";
assert.match(threadLayout, /flex: 1;\s*min-height: 0;/, "the thread fills the available tray height");
assert.doesNotMatch(threadLayout, /max-height:/, "the thread has no viewport height cap");

// ── Closing the quick chat ───────────────────────────────────────────────────
assert.match(component, /aria-label="Close quick chat"/, "the header exposes a window close button");
assert.match(
  component,
  /getCurrentWindow\(\)\.hide\(\)/,
  "closing hides the tray window through the Tauri window API",
);
assert.match(
  component,
  /if \(next\.length === 0\) \{[\s\S]{0,400}void hideTrayWindow\(\)/,
  "closing the last chat closes the quick chat itself (with a fresh tab waiting behind it)",
);

// ── Glassmorphism ────────────────────────────────────────────────────────────
// The Rust shell only sends ?glass=1 when it actually made the window
// transparent with vibrancy behind it (macOS); the page mirrors it on <html>.
assert.match(
  component,
  /get\("glass"\) === "1"/,
  "the page reads the glass handshake from the window URL",
);
assert.match(
  glassCss,
  /html\[data-glass\],\s*\nhtml\[data-glass\] body \{\s*\n\s*background: transparent !important;/,
  "glass mode clears the opaque page background",
);
assert.match(glassCss, /backdrop-filter: blur/, "glass surfaces blur the content beneath them");
assert.match(
  glassCss,
  /@media \(prefers-reduced-transparency: reduce\)/,
  "reduced-transparency users get solid surfaces back",
);
assert.match(
  shell,
  /let builder = builder\.transparent\(true\);/,
  "the quick-chat window opens transparent on macOS",
);
assert.match(
  shell,
  /apply_vibrancy\(&window, NSVisualEffectMaterial::HudWindow, None, Some\(14\.0\)\)/,
  "macOS puts NSVisualEffectView vibrancy behind the transparent window, rounded to match the CSS frame",
);
assert.match(
  shell,
  /append_pair\("glass", "1"\)/,
  "the shell tells the page it is running over vibrancy",
);
assert.match(
  tauriConf,
  /"macOSPrivateApi": true/,
  "transparent webviews on macOS require the private API flag",
);
assert.match(cargo, /window-vibrancy = "0\.8"/, "the vibrancy crate is pinned");
assert.match(
  cargo,
  /\[target\.'cfg\(target_os = "macos"\)'\.dependencies\]\s*\nwindow-vibrancy/,
  "window-vibrancy stays scoped to the macOS target",
);

// ── Shared pieces (one source of truth with the overlay-era components) ─────
assert.match(component, /<QuickChatControlsRow/, "tray renders the shared controls row");
assert.match(
  component,
  /showFamiliarPicker=\{showAgentPicker && !pickerDismissed && messages\.length === 0\}/,
  "agent selection is only shown for fresh + chats (hidden once the thread starts)",
);
assert.match(
  component,
  /if \(id\) setPickerDismissed\(true\)/,
  "picking a familiar dismisses the agent picker — the selection UI goes away once the choice is made",
);
assert.match(
  component,
  // Window widened from 900 for the labelled chips (#6421) and the Speed chip
  // (#7104): each chip now
  // carries a key span ("Model") and a separately truncating value span.
  /selectedFamiliar \? \([\s\S]{0,700}?quick-chat-meta-chips[\s\S]{0,1800}?\) : \(\s*\n\s*<p className="min-w-0 truncate text-xs text-\[var\(--fg-muted\)\]">\s*\n\s*@id switches familiars · \{platformizeHint\("⌘N new chat", keys\)\}/,
  "once a familiar is chosen, the composer hint area shows negotiated capabilities (e.g. Thinking) plus Model as quiet meta chips; the @id switch hint remains for the unpicked state",
);
// #6421: each chip names what it shows ("Model Auto", "Thinking High"), so an
// unexplained "auto" pill never reads as a toggle.
assert.match(
  component,
  /<span className="quick-chat-meta-chip__key">Model<\/span>\s*\n\s*<span className="quick-chat-meta-chip__value">\{modelLabel\}<\/span>/,
  "the model chip shows a visible Model key beside its value",
);
assert.match(
  component,
  /<span className="quick-chat-meta-chip__key">\{controlChipLabel\(capability\)\}<\/span>/,
  "capability chips show their own key (Thinking) beside the value",
);
assert.match(
  component,
  /\{speedLabel \? \([\s\S]*?<span className="quick-chat-meta-chip__key">Speed<\/span>\s*\n\s*<span className="quick-chat-meta-chip__value">\{speedLabel\}<\/span>/,
  "the speed chip shows a visible Speed key beside its value (#7104)",
);
// #6421: before the first reply there is no chat to open, so the hand-off
// button waits for a session instead of sitting permanently disabled.
assert.match(
  component,
  /\{sessionId \? \(\s*\n\s*<IconButton\s*\n\s*icon="ph:arrow-square-out"/,
  "Open in CovenCave appears once a session exists",
);
assert.doesNotMatch(
  component,
  /disabled=\{!sessionId\}/,
  "Open in CovenCave is never rendered as a dead disabled control",
);
// #6421: the composer names why a typed message is held, and the project
// picker it is waiting on is marked and described by that same reason.
assert.match(
  component,
  /launchBlockedReason=\{projectLaunchMessage\}/,
  "the tray hands the hook's launch reason to the composer",
);
assert.match(
  component,
  /projectAttention=\{projectAttention\}\s*\n\s*projectHintId=\{quickChatSendHintId\(inputId\)\}/,
  "the project picker is marked and described by the composer's send-blocked reason",
);
assert.match(
  component,
  /launchBlockedReason=\{projectLaunchMessage\}\s*\n\s*onSendBlockedChange=\{setProjectAttention\}/,
  "the picker's attention follows the composer's own held-send state (text or staged files), not a re-derived text-only predicate",
);
assert.doesNotMatch(
  component,
  /const projectAttention =/,
  "the tray must not re-derive the held-send predicate; attachment-only drafts and the reading/disabled states would drift from the rendered hint",
);
assert.match(
  component,
  /setSelectedProjectRoot\(root\);\s*\n\s*requestAnimationFrame\(\(\) => composerRef\.current\?\.focus\(\)\);/,
  "choosing a project hands focus back to the waiting message",
);
assert.match(
  component,
  /aria-label=\{`\$\{modelCapabilities\s*\n\s*\.map\(\(capability\) => `\$\{controlChipLabel\(capability\)\} \$\{controlValueLabel\(capability, modelControls\)\}`\)\s*\n\s*\.concat\(speedLabel \? `Speed \$\{speedLabel\}` : \[\], `Model \$\{modelLabel\}`\)\s*\n\s*\.join\(", "\)\}`\}/,
  "the chips group carries one full accessible reading built from whichever capabilities the selected runtime/model actually negotiates, plus Model",
);
assert.match(component, /<QuickChatComposer/, "tray renders the shared composer");
assert.match(
  component,
  /onSteerQueued=\{steerQueued\}/,
  "tray wires queued-message steering into the shared composer",
);
assert.match(
  controls,
  /export function QuickChatControlsRow/,
  "quick chat keeps the shared compact controls row without global response-control selectors",
);
assert.doesNotMatch(
  controls,
  /COMMAND_THINKING_OPTIONS|COMMAND_RESPONSE_SPEED_OPTIONS|label="Thinking"|label="Speed"/,
  "quick chat must not advertise global Thinking or Speed controls without selected-model capabilities",
);
assert.match(
  controls,
  /\(event\.metaKey \|\| event\.ctrlKey\) && event\.key === "Enter"/,
  "the shared composer sends the draft on Cmd/Ctrl+Enter",
);
assert.match(component, /useSuggestionPicker\(setDraft\)/, "tray suggestion picks land the caret in the composer");
assert.match(component, /autoFocus=\{active\}/, "the active tab focuses its composer (no focus trap to fight)");
assert.match(
  component,
  /requestAnimationFrame\(\(\) => composerRef\.current\?\.focus\(\)\)/,
  "switching tabs lands the caret in the newly active composer",
);
assert.match(
  component,
  /emit\("quick-chat:open-session"/,
  "quick chat emits an event that opens the saved session in the full app",
);
assert.match(
  workspace,
  /listen\("quick-chat:open-session"/,
  "the main workspace listens for quick chat open-session events",
);

// ── Closing the window actually works ────────────────────────────────────────
// The header × (and closing the last tab) call getCurrentWindow().hide() from
// the quick-chat webview. Tauri v2 denies any IPC the webview isn't granted a
// capability for — and the catch-fallback window.close() is a no-op inside a
// webview — so without an explicit allow-hide grant the close button silently
// does nothing. Same story for the open-in-app emit(). Pin the grant.
const quickChatCapability = JSON.parse(
  readFileSync(new URL("../../src-tauri/capabilities/loopback-quick-chat.json", import.meta.url), "utf8"),
);
assert.deepEqual(
  quickChatCapability.webviews,
  ["quick-chat"],
  "the quick-chat capability is scoped to the quick-chat webview only",
);
assert.ok(
  quickChatCapability.permissions.includes("core:window:allow-hide"),
  "the quick-chat webview may hide its own window (header × / last-tab close)",
);
assert.ok(
  quickChatCapability.permissions.includes("core:event:allow-emit"),
  "the quick-chat webview may emit the open-session hand-off event",
);
assert.ok(
  Array.isArray(quickChatCapability.remote?.urls) && quickChatCapability.remote.urls.length > 0,
  "the quick-chat capability stays restricted to trusted loopback origins",
);
assert.match(
  component,
  /getCurrentWindow\(\)\.hide\(\)/,
  "the header close button hides the tray window via the Tauri window API",
);

console.log("tray-quick-chat.test.ts OK");
