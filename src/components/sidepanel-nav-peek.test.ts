// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const shell = readFileSync(new URL("./shell.tsx", import.meta.url), "utf8");
const css = readFileSync(
  new URL("../styles/globals/shell-navigation.css", import.meta.url),
  "utf8",
);

assert.match(
  shell,
  /const NAV_COLLAPSED_PX = 0;/,
  "the desktop sidebar closes to zero width",
);
assert.match(
  shell,
  /collapsedSize=\{NAV_COLLAPSED_PX\}/,
  "every shell policy uses the zero-width collapsed size",
);
assert.doesNotMatch(shell, /navPeeking|navPeekEnabled|navPeekVisible/, "hover-peek state is removed");
assert.match(shell, /!isMobile && \(!navOpen \|\| navMotion !== null\) \? \(\s*<aside\s+className=\{`shell-compact-nav/, "closed desktop navigation keeps an accessible icon strip, mounted through a rail swing");
assert.match(shell, /aria-label="Compact sidebar"\s+aria-hidden=\{navOpen \|\| undefined\}\s+inert=\{navOpen \|\| undefined\}/, "the strip leaves the accessibility tree while the rail is open mid-swing");
assert.match(shell, /markNavMotion\(panel\.isCollapsed\(\) \? "open" : "close"\);/, "a user toggle marks the rail's swing");
const titlebarMotion = readFileSync(new URL("../styles/desktop-titlebar.css", import.meta.url), "utf8");
assert.match(titlebarMotion, /@media \(prefers-reduced-motion: reduce\) \{\s*\.shell-body\[data-nav-motion\] \.shell-root\[data-group\] > \[data-panel\],[^}]*transition: none;[^}]*animation: none;/, "reduced motion keeps the rail's swing immediate");
assert.match(
  shell,
  /aria-hidden=\{isMobile \? mobileDrawer !== "nav" : !navOpen\}[\s\S]*?inert=\{isMobile \? mobileDrawer !== "nav" : !navOpen\}/,
  "hidden navigation is removed from keyboard and accessibility interaction",
);
assert.match(
  shell,
  /shell-separator--collapsed-nav/,
  "the nav resize handle closes with the panel",
);
assert.match(
  css,
  /\.shell-separator--collapsed-nav \{\s*display: none;/,
  "the collapsed nav leaves no resize-handle sliver",
);
assert.doesNotMatch(css, /\.shell-nav-panel:has\(> \.shell-nav--peek\)/, "peek overlay CSS is removed");

// #6687: the icon-only rail reads as one step below the panel floor in every
// palette. It derives from --bg-panel, as --bg-sunken does from --bg-base, so
// no theme needs its own value; light surfaces take a smaller step.
const titlebarCss = readFileSync(
  new URL("../styles/desktop-titlebar.css", import.meta.url),
  "utf8",
);
assert.match(
  titlebarCss,
  /\n  \.shell-compact-nav \{[^}]*background: color-mix\(in oklch, var\(--bg-panel\) 88%, black\);/,
  "the collapsed rail is darker than the panel floor it sits beside",
);
assert.match(
  titlebarCss,
  /:root\[data-mode="light"\] \.shell-compact-nav \{\s*background: color-mix\(in oklch, var\(--bg-panel\) 96%, black\);/,
  "light mode darkens the collapsed rail by a smaller step",
);
assert.match(
  titlebarCss,
  /\.shell-nav-panel > \.shell-nav \{[^}]*background: var\(--bg-panel\);/,
  "the expanded navigation keeps the panel floor",
);

console.log("sidepanel-nav-peek.test.ts: ok");
