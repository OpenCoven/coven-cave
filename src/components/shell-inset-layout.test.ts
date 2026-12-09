// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const shellCss = readFileSync(
  new URL("../styles/globals/shell-navigation.css", import.meta.url),
  "utf8",
);
const responsiveCss = readFileSync(
  new URL("../styles/globals/shell-responsive.css", import.meta.url),
  "utf8",
);
const foundationsCss = readFileSync(
  new URL("../styles/globals/foundations.css", import.meta.url),
  "utf8",
);
const backdropCss = readFileSync(
  new URL("../styles/backdrop.css", import.meta.url),
  "utf8",
);

assert.match(
  shellCss,
  /\.shell-body\s*\{[^}]*background:\s*var\(--bg-panel\);/,
  "the nav pane's ground stays --bg-panel — the rail's shade is that ground plus .shell-nav's translucent paint, and moving it would move the rail",
);
// The gutter is the frame, so it reads the rail's own rendered shade rather
// than the bare ground beneath the rail. Pinned because the two used to be the
// same token, which made the mismatch invisible in review.
assert.match(
  foundationsCss,
  /--shell-floor:\s*color-mix\(in oklch, var\(--bg-raised\) 88%, var\(--bg-panel\)\);/,
  "the frame token should be the flat equivalent of .shell-nav's 88% --bg-raised over --bg-panel",
);
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-detail-panel\s*\{[^}]*padding:\s*var\(--space-2\);[^}]*background:\s*var\(--shell-floor\);/,
  "desktop detail should reserve an even tokenized inset around the main content, painted in the frame color",
);
// With a backdrop up, the pane goes transparent so the image shows through the
// content — which also handed the gutter to the fixed z-0 layer. The band is
// repainted above it; without these the frame silently bleeds again.
assert.match(
  backdropCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?html\[data-backdrop-on\] \.shell-detail-panel::before\s*\{[\s\S]*?background-image:[\s\S]*?linear-gradient\(var\(--shell-floor\) 0 0\)/,
  "a backdrop-on gutter should be repainted in the frame color above the backdrop layer",
);
assert.match(
  backdropCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?html\[data-backdrop-on\] \.shell-detail-panel::before\s*\{[\s\S]*?background-size:\s*\n?\s*100% var\(--space-2\),\s*\n?\s*var\(--space-2\) 100%,\s*\n?\s*100% var\(--space-2\),\s*\n?\s*var\(--space-2\) 100%;/,
  "the repaint must be four strips the width of the gutter, never a fill over the content box",
);
assert.match(
  backdropCss,
  /html\[data-backdrop-on\] \.shell-detail\s*\{\s*box-shadow:\s*\n?\s*0 0 0 var\(--space-2\) var\(--shell-floor\),/,
  "the content's rounded corners need the same color spread behind them, or the image shows in the four wedges the strips cannot reach",
);
// The pane must stay transparent even though it is positioned for the strips:
// positioning lifts it over the z-0 layer, so any opaque paint here covers the
// image across the whole box, hero included.
assert.match(
  backdropCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?html\[data-backdrop-on\] \.shell-detail-panel\s*\{[^}]*position:\s*relative;[^}]*background:\s*transparent;/,
  "the positioned detail pane must paint nothing itself — the strips own the gutter",
);
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-detail\s*\{[^}]*border:\s*1px solid var\(--border-hairline\);[^}]*border-radius:\s*var\(--radius-panel\);[^}]*box-shadow:/,
  "desktop main content should read as a rounded elevated panel",
);
// The sidepanel now gets the SAME inset treatment as the main content: a
// tokenized margin pulls it off the shell floor, and the hairline border,
// rounded corners, and elevation make it read as a sibling card around the
// content rather than flush edge-to-edge. This inverts the older "nav stays
// flush" contract — the two can never pass together.
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-nav-panel > \.shell-nav\s*\{[^}]*margin:\s*var\(--space-2\);/,
  "desktop sidepanel should keep its inset margin around the main content",
);
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-nav-panel > \.shell-nav\s*\{[^}]*border:\s*1px solid var\(--border-hairline\);/,
  "desktop sidepanel should keep its hairline border",
);
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-nav-panel > \.shell-nav\s*\{[^}]*border-radius:\s*var\(--radius-panel\);/,
  "desktop sidepanel should keep its rounded corners",
);
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-nav-panel > \.shell-nav\s*\{[^}]*box-shadow:/,
  "desktop sidepanel should keep its elevation",
);
assert.match(
  responsiveCss,
  /@media \(max-width: 1023px\)\s*\{[\s\S]*?\.shell-detail-panel\s*\{[^}]*padding:\s*0;[^}]*background:\s*var\(--bg-base\);/,
  "mobile should remove the desktop inset gutter",
);
assert.match(
  responsiveCss,
  /@media \(max-width: 1023px\)\s*\{[\s\S]*?\.shell-detail\s*\{[^}]*border:\s*0;[^}]*border-radius:\s*0;[^}]*box-shadow:\s*none;/,
  "mobile detail should remain full-bleed without desktop card chrome",
);

// Carried over from sidebar-floating-edge.test.ts, which this file replaced.
// That test encoded the "Dia-style floating sidebar edge" contract. The inset
// layout reversed it (sidebar flush, content elevated), and this bead
// (cave-x1hk6) restores the inset sidepanel as a SIBLING of the elevated
// content — both float on the shell floor now. These two claims are orthogonal
// to whether the expanded sidebar floats or sits flush, still hold, and were
// covered nowhere else. They are kept so retiring the obsolete file is not a
// silent loss of coverage.
assert.match(
  shellCss,
  /\.shell-nav\s*\{[\s\S]*?overflow-y:\s*auto;/,
  "the shared sidebar remains vertically scrollable",
);
console.log("shell-inset-layout.test.ts: ok");
