import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Modern-Apple polish pass (cave-v6eq): six optimization vectors across the
// chat interface and the shared chrome every surface reuses.
//   1. Haptics — cached, prepare()d generators (no per-tap allocation/latency)
//   2. Streaming scroll — never yank a reader who scrolled up; flash-free open
//   3. Composer — one elevated authored panel with a focus accent halo
//   4. Bubbles — accent-gradient user bubble w/ luminance-aware foreground,
//      theme-tracking assistant bubble
//   5. Indicators — PhaseAnimator waves that respect Reduce Motion
//   6. Press states — GlassPressStyle on the shared glass controls

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
const haptics = await read("apps/ios/CovenCave/CovenCave/Haptics.swift");
const chatView = await read("apps/ios/CovenCave/CovenCave/Views/ChatView.swift");
const bubble = await read("apps/ios/CovenCave/CovenCave/Views/MessageBubble.swift");
const prose = await read("apps/ios/CovenCave/CovenCave/Views/MessageProseView.swift");
const markdownCss = await read("apps/ios/markdown/markdown.css");
const theme = await read("apps/ios/CovenCave/CovenCave/Theme/Theme.swift");
const chrome = await read("apps/ios/CovenCave/CovenCave/Theme/ChatChrome.swift");

// ── 1. Haptics: cached generators, kept prepared ─────────────────────────────
assert.match(
  haptics,
  /private static var impacts: \[UIImpactFeedbackGenerator\.FeedbackStyle: UIImpactFeedbackGenerator\]/,
  "impact generators should be cached per style, not allocated per tap",
);
assert.match(
  haptics,
  /generator\.impactOccurred\(\)\s*\n\s*generator\.prepare\(\)/,
  "the impact generator should be re-prepared after firing so the Taptic Engine stays primed",
);
assert.match(
  haptics,
  /notifier\.notificationOccurred\(\.success\)\s*\n\s*notifier\.prepare\(\)/,
  "the notification generator should be shared and re-prepared",
);
assert.doesNotMatch(
  haptics,
  /static func tap[\s\S]{0,120}?UIImpactFeedbackGenerator\(style: style\)\.impactOccurred/,
  "tap() must not allocate a throwaway generator per call",
);

// ── 2. Streaming scroll: reader position is sacred ───────────────────────────
assert.match(
  chatView,
  /onChange\(of: thread\.messages\.last\?\.text\) \{ _, _ in\s*\n\s*guard scrollState\.isFollowingLatest else \{ return \}/,
  "token streaming must only auto-scroll while the reader is following latest",
);
assert.match(
  chatView,
  /let ownSend = ChatOwnSend\.isOwnSend\(from: old, to: new, messages: thread\.messages\)\s*\n\s*guard scrollState\.isFollowingLatest \|\| ownSend else \{ return \}/,
  "a new message auto-reveals only while following latest, or when it's the user's own send (#5933: decided from the appended messages, since the reply placeholder is last)",
);
assert.match(
  chatView,
  /\.defaultScrollAnchor\(\.bottom, for: \.initialOffset\)/,
  "the transcript should open anchored at the latest message (no post-layout jump)",
);
assert.match(
  chatView,
  /let target = thread\.messages\.last\?\.id \?\? "bottom"[\s\S]{0,160}?proxy\.scrollTo\(target, anchor: \.bottom\)/,
  "jump-to-latest should target the newest message row before falling back to the sentinel",
);
assert.doesNotMatch(
  chatView,
  /proxy\.scrollTo\("unread-divider"/,
  "the unread divider stays informational; opening a thread must not override latest landing",
);
assert.match(
  chatView,
  /ForEach\(rows\) \{ row in[\s\S]{0,500}?\.onGeometryChange\(for: ChatScrollGeometry\?\.self\)[\s\S]{0,200}?row\.id == rows\.last\?\.id[\s\S]{0,180}?geometry\.bounds\(of: \.scrollView\)/,
  "one stable row collection must retain history geometry across sends and observe the actual latest row (#6090)",
);
assert.doesNotMatch(chatView.slice(chatView.indexOf("private var messageScroll"), chatView.indexOf("private func transcriptRow")),
  /LazyVStack|rows\[\.\.<|rows\[turnStart/,
  "the transcript must not re-estimate history height or move a row between layout branches");
assert.match(
  chatView,
  /viewportRecovery\.noteLatestRow\(id: row\.id, height: geometry\.contentHeight\)/,
  "shrink recovery must be armed by the latest reply's own height, not lazy history re-estimation (#5613)",
);
assert.match(
  markdownCss,
  /#root\s*\{[^}]*display:\s*flow-root/,
  "nested markdown margins must be included in the height reported to the native bubble",
);
assert.match(
  prose,
  /markdownLoadingPlaceholder\(projection\)/,
  "rich replies should keep native text visible until the WebView reports a measured height",
);
assert.doesNotMatch(
  bubble + prose,
  /\.accessibilityElement\(children: \.ignore\)/,
  "rendered markdown must retain its accessible links and headings",
);

// ── 3. Composer: one neutral floating panel with a focus outline ─────────────
assert.match(
  chatView,
  /\.chatSurface\(\.elevated, cornerRadius: ChatChrome\.composerRadius/,
  "the composer controls should share one elevated authored panel",
);
assert.match(
  chatView,
  /active: composerFocused \|\| dictation\.isRecording/,
  "focus and recording strengthen the shared panel outline",
);

// ── 4. Bubbles: neutral palette elevations and readable themed text ─────────
assert.match(
  theme,
  /var accentForeground: Color \{[\s\S]{0,400}?return onBlack > onWhite \? nearBlack : \.white/,
  "ChromePalette.accentForeground should pick black or white by measured contrast",
);
assert.match(
  theme,
  /var accentGradient: LinearGradient/,
  "ChromePalette should expose the soft vertical accent gradient for filled surfaces",
);
assert.match(
  prose,
  /if isUser \{ return AnyShapeStyle\(chrome\.bgElevated\) \}/,
  "the user bubble uses the neutral elevated surface",
);
assert.match(
  prose,
  /return AnyShapeStyle\(chrome\.bgRaised\)/,
  "the assistant bubble should sit on the theme's raised surface",
);
assert.match(
  prose,
  /foregroundStyle\(chrome\.textPrimary\)/,
  "neutral bubbles use the palette's primary text",
);
assert.doesNotMatch(prose, /chrome\.accentGradient|chrome\.accentForeground/,
  "neutral prose surfaces do not inherit accent-fill text contrast");
assert.match(
  chatView,
  /\.transition\(\.asymmetric\([\s\S]{0,220}?: \.opacity\.combined\(with: \.scale\(scale: 0\.9\d, anchor: \.bottom\)\)/,
  "new bubbles should rise-and-fade in rather than popping",
);
assert.match(
  chatView,
  /\.animation\(reduceMotion \? nil : \.spring\(duration: 0\.3\), value: thread\.messages\.count\)/,
  "bubble insertion animates on count changes and honours Reduce Motion",
);

// ── 5. Indicators: PhaseAnimator waves, Reduce Motion fallback ───────────────
assert.match(
  bubble,
  /struct TypingIndicator: View \{[\s\S]{0,700}?PhaseAnimator\(\[0, 1, 2\]\)/,
  "the typing indicator should be a PhaseAnimator stagger wave",
);
assert.match(
  bubble,
  /struct StreamingDot: View \{[\s\S]{0,500}?PhaseAnimator\(\[0\.2, 1\.0\]\)/,
  "the streaming dot should breathe via PhaseAnimator",
);
const indicatorGuards = bubble.match(
  /accessibilityReduceMotion\) private var reduceMotion/g,
);
assert.ok(
  (indicatorGuards?.length ?? 0) >= 2,
  "both indicators must read Reduce Motion and fall back to static dots",
);
assert.doesNotMatch(
  bubble,
  /repeatForever/,
  "no unguarded repeat-forever animations in the transcript",
);

// ── 6. Press states: shared GlassPressStyle across the chrome ────────────────
assert.match(chrome, /struct GlassPressStyle: ButtonStyle/, "the pressed-state style is shared chrome");
assert.match(
  chrome,
  /scaleEffect\(reduceMotion \? 1 : \(configuration\.isPressed \? scale : 1\)\)/,
  "the press dip collapses to a dim under Reduce Motion",
);
for (const [component, pattern] of [
  ["CircularIconButton", /\.buttonStyle\(\.glassPress\)/],
  ["PillSelector", /\.buttonStyle\(\.glassPress\)/],
  ["FloatingActionMenu", /\.buttonStyle\(GlassPressStyle\(scale: 0\.98\)\)/],
  ["EmptyChatSuggestionRow", /\.buttonStyle\(GlassPressStyle\(scale: 0\.98\)\)/],
]) {
  const start = chrome.indexOf(`struct ${component}`);
  assert.notEqual(start, -1, `${component} exists`);
  const next = chrome.indexOf("\nstruct ", start + 1);
  const source = chrome.slice(start, next < 0 ? undefined : next);
  assert.match(source, pattern, `${component} should answer touches with the press style`);
}
assert.match(
  bubble,
  /struct SuggestionPills: View[\s\S]*?\.buttonStyle\(GlassPressStyle\(scale: 0\.98\)\)/,
  "suggestion pills should answer touches with the press style",
);

console.log("ios-modern-polish: ok");
