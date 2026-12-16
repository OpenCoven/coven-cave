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
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?html\[data-backdrop-on\] \.shell-detail-panel::before\s*\{[\s\S]*?background-size:\s*\n?\s*100% var\(--space-2\),\s*\n?\s*var\(--space-2\) 100%,\s*\n?\s*100% var\(--space-2\),\s*\n?\s*var\(--shell-detail-lead, var\(--space-2\)\) 100%;/,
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
// One frame, one canvas. The sidepanel used to be a sibling card of the
// content (cave-x1hk6): its own margin, hairline, radius and elevation. Beside
// the familiar column that read as three separate boxes, so the owner asked
// for a seamless shell: the sidepanel now sits ON the frame (the same
// --shell-floor as the title bar and the familiar column) and only the
// content is raised. This inverts the cave-x1hk6 contract.
assert.match(
  shellCss,
  /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-frame,\s*\.shell-body,\s*\.shell-root\s*\{\s*background:\s*var\(--shell-floor\);/,
  "desktop frame surfaces share the frame tone",
);
for (const [property, value] of [["border", "0"], ["box-shadow", "none"], ["background", "transparent"]]) {
  assert.match(
    shellCss,
    new RegExp(String.raw`@media \(min-width: 1024px\)\s*\{[\s\S]*?\.shell-nav-panel > \.shell-nav\s*\{[^}]*` + property + String.raw`:\s*` + value + ";"),
    `desktop sidepanel sits on the frame: ${property} ${value}`,
  );
}
// In the browser layout the expanded page list then takes the collapsed
// rail's shape and tone (desktop-titlebar.css): a darker tab off the
// window's edge, rounded toward the content.
assert.match(
  readFileSync(new URL("../styles/desktop-titlebar.css", import.meta.url), "utf8"),
  /:root:not\(\[data-tauri-titlebar\]\) \.shell-nav-panel > \.shell-nav \{[^}]*background: color-mix\(in oklch, var\(--bg-panel\) 88%, black\);[^}]*border-start-end-radius: var\(--radius-panel\);[^}]*border-end-end-radius: var\(--radius-panel\);/,
  "the expanded page list matches the collapsed rail's tone and rounded edge",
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
// The frame's row and main wrappers exist for the desktop familiar column.
// Without the column they must take no box: an extra flex layer around the
// title bar and body stalled WebKit (iPhone) once a dialog opened, so Escape
// and Close stopped closing the image preview (#6794).
const titlebarCss = readFileSync(new URL("../styles/desktop-titlebar.css", import.meta.url), "utf8");
assert.match(
  titlebarCss,
  /\.shell-frame__row,\s*\.shell-frame__main\s*\{\s*display:\s*contents;/,
  "the frame wrappers are boxless unless the familiar column is shown",
);
assert.match(titlebarCss, /\.shell-frame__row--column\s*\{\s*display:\s*flex;/, "only the column row lays out as a flex row");
// The column's tone runs on as a lip along the window's top, and the floor
// rounds both top corners beneath it.
assert.match(
  titlebarCss,
  /\.shell-frame__row--column > \.shell-frame__main\s*\{[^}]*margin-block-start:\s*var\(--shell-lip\);[^}]*border-start-start-radius:\s*var\(--radius-panel\);[^}]*border-start-end-radius:\s*var\(--radius-panel\);/,
  "the floor drops below the lip and rounds both top corners",
);
console.log("shell-inset-layout.test.ts: ok");

// One icon axis down the left edge (desktop-titlebar.css): the strip's end
// hairline is paid back in its padding so its buttons centre on the strip,
// the toggle above them sits on that centre, and the open list's rows
// start where the strip's buttons do.
{
  const titlebar = readFileSync(new URL("../styles/desktop-titlebar.css", import.meta.url), "utf8");
  assert.match(
    titlebar,
    /\.shell-compact-nav \{[^}]*padding: var\(--space-1\) calc\(var\(--space-1\) - 1px\) var\(--space-1\) var\(--space-1\);/,
    "the collapsed strip's buttons centre on the strip despite its end hairline",
  );
  assert.match(
    titlebar,
    /\.shell-compact-nav > \.shell-nav-head \{\s*justify-content: center;\s*padding-inline: 0;/,
    "the collapsed strip centres its toggle on the icon axis",
  );
  assert.match(
    titlebar,
    /:root:not\(\[data-tauri-titlebar\]\) \.shell-nav-panel > \.shell-nav \{[^}]*padding-inline-start: var\(--space-1\);/,
    "the open list's rows start where the strip's buttons do",
  );
  assert.match(
    titlebar,
    /\.shell-nav-head \.shell-top-toggle svg \{\s*width: var\(--icon-sm\);\s*height: var\(--icon-sm\);/,
    "the sidebar's top row draws one glyph size",
  );
}

// One gutter between the open sidebar and the content, and a frame that stays
// solid over a backdrop image: the familiar column, the top lip and the
// collapsed strip all paint above the fixed z-0 layer.
{
  const titlebar = readFileSync(new URL("../styles/desktop-titlebar.css", import.meta.url), "utf8");
  const column = readFileSync(new URL("../styles/familiar-column.css", import.meta.url), "utf8");
  assert.match(
    titlebar,
    /\[data-panel\]:has\(> \.shell-nav-panel--open\) \+ \.shell-separator \+ \[data-panel\] > \.shell-detail-panel \{\s*--shell-detail-lead: 0px;\s*padding-inline-start: 0;/,
    "the open sidebar's margin is the whole gutter",
  );
  assert.match(
    column,
    /html\[data-backdrop-on\] \.shell-familiar-column \{[^}]*z-index: 1;[^}]*background: var\(--familiar-column-bg\);/,
    "the familiar column is solid over a backdrop image",
  );
  assert.match(titlebar, /html\[data-backdrop-on\] \.shell-compact-nav \{[^}]*z-index: 1;/, "so is the collapsed strip");
  assert.match(titlebar, /html\[data-backdrop-on\][^{]*\.shell-frame__row--column::after \{[^}]*box-shadow: 0 0 0 var\(--space-4\) var\(--familiar-column-bg\);/, "and the lip above the floor");
}
