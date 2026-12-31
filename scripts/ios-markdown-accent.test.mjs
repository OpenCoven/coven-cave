import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// The native chat markdown should colour inline code / links / list markers off
// the *selected* desktop theme's accent, not a fixed lavender. The accent flows:
//   ChromePalette.accentHex (from --accent-presence)
//     → MessageBubble passes it to MarkdownWebView
//     → MarkdownWebView hands it to caveRender/caveStyle as `accent`
//     → entry.mjs applyAccent() overrides the CSS --accent
//     → markdown.css inline code is color-mixed off var(--accent), so it follows.
// This test locks each link of that chain (source-text) so a refactor can't
// silently drop it. The runtime colour behaviour is covered by a headless render.

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");

const base = "apps/ios/CovenCave/CovenCave";
const theme = await read(`${base}/Theme/Theme.swift`);
const bubble = await read(`${base}/Views/MessageBubble.swift`);
const chat = await read(`${base}/Views/ChatView.swift`);
const prose = await read(`${base}/Views/MessageProseView.swift`);
const webview = await read(`${base}/Views/MarkdownWebView.swift`);
const entry = await read("apps/ios/markdown/entry.mjs");
const css = await read("apps/ios/markdown/markdown.css");

// --- ChromePalette exposes the published accent as a hex --------------------
assert.match(
  theme,
  /var accentHex: String\?/,
  "ChromePalette should expose the accent as a hex string for the WebView",
);
assert.match(
  theme,
  /Color\(hex: t\["--accent-presence"\]\)\s*\{[^}]*accentHex = t\["--accent-presence"\]/,
  "ChromePalette.init(snapshot:) should capture the --accent-presence hex into accentHex",
);

// --- MessageBubble threads the chrome accent into the renderer --------------
assert.match(chat, /@Environment\(\\\.chrome\) private var chrome/,
  "The installed ChatView resolves the selected chrome palette");
assert.match(chat, /MessageBubble\(message: message,[\s\S]*?chrome: chrome,/,
  "ChatView must pass the resolved palette into the equatable bubble");
assert.match(bubble, /let chrome: ChromePalette/,
  "Bubble equality must compare a resolved palette, not an uninstalled environment wrapper");
assert.doesNotMatch(bubble, /@Environment\(\\\.chrome\)/,
  "Bubble equality must not read an uninstalled chrome environment");
assert.match(
  prose,
  /accentHex: chrome\.accentHex/,
  "Each prose span should pass chrome.accentHex to MarkdownWebView",
);
assert.match(bubble, /MessageProseView\(message:/, "MessageBubble retains the shared prose renderer");

// --- MarkdownWebView carries accentHex into the JS options ------------------
assert.match(
  webview,
  /var accentHex: String\? = nil/,
  "MarkdownWebView should accept an optional accentHex",
);
assert.match(
  webview,
  /"accent": o\.accentHex \?\? ""/,
  "MarkdownWebView should pass the accent into the caveRender opts",
);
assert.match(
  webview,
  /accent:\\\(accent\)/,
  "MarkdownWebView should pass the accent into the style-only caveStyle call",
);
// A style-only accent change must re-style without a full re-render.
assert.match(
  webview,
  /MarkdownStyleSignature\(fontScale: fontScale, theme: theme, accentHex: accentHex,\s*textSize: textSize\)/,
  "An accent change should be part of the typed style signature (re-styles in place)",
);

// --- entry.mjs overrides --accent from the published accent -----------------
assert.match(
  entry,
  /function applyAccent\(accent\)/,
  "entry.mjs should define applyAccent to override --accent",
);
assert.match(
  entry,
  /setProperty\("--accent",/,
  "applyAccent should set the CSS --accent custom property",
);
// Validates the hex so junk/empty cleanly falls back to the per-theme accent.
assert.match(
  entry,
  /\[0-9a-fA-F\]\{6\}/,
  "applyAccent should validate the accent is a hex before applying it",
);
assert.match(
  entry,
  /applyStyle[\s\S]*applyAccent\(accent\)/,
  "applyStyle should call applyAccent so renders and style-only updates both apply it",
);

// --- markdown.css derives inline code off --accent --------------------------
assert.match(
  css,
  /--code-inline-bg: color-mix\(in srgb, var\(--accent\)/,
  "inline code background should be color-mixed off var(--accent)",
);
assert.match(
  entry,
  /function classifyInlineTokens[\s\S]*code:not\(pre code\)[\s\S]*text\.length <= 28[\s\S]*classList\.add\("inline-token"\)/,
  "short metadata tokens should be classified after markdown rendering",
);
assert.match(
  css,
  /code\.inline-token\s*\{\s*white-space:\s*nowrap;/,
  "classified metadata tokens should move as a unit instead of breaking mid-identifier",
);
assert.match(
  css,
  /--code-inline-fg: color-mix\(in srgb, var\(--accent\)/,
  "inline code text should be color-mixed off var(--accent)",
);

console.log("ios-markdown-accent: OK");
