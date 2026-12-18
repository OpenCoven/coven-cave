// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./use-viewport.ts", import.meta.url), "utf8");

assert.match(
  source,
  /export function useIsMobile\(\)\s*:\s*boolean/,
  "exports useIsMobile() returning boolean",
);
assert.match(
  source,
  /export function useIsCoarsePointer\(\)\s*:\s*boolean/,
  "exports useIsCoarsePointer() returning boolean",
);
assert.match(
  source,
  /export function useVisualViewport\(\)\s*:\s*VisualViewportState/,
  "exports useVisualViewport()",
);

assert.match(
  source,
  /\(max-width:\s*(?:767|1023)px\)/,
  "useIsMobile reads the shell's mobile breakpoint (767px or 1023px)",
);
assert.match(
  source,
  /\(pointer:\s*coarse\)/,
  "useIsCoarsePointer reads (pointer: coarse)",
);

assert.match(source, /typeof window === "undefined"/, "visual viewport is SSR-safe");
assert.match(source, /return useMediaQuery\(MOBILE_QUERY\)/, "mobile viewport uses the shared subscription");
assert.match(source, /return useMediaQuery\(COARSE_POINTER_QUERY\)/, "coarse pointer uses the shared subscription");

assert.match(source, /useState\(false\)/, "viewport matches default to false");
assert.match(source, /media\.addEventListener\("change"/, "matches follow live query changes");
assert.match(source, /media\.removeEventListener\("change"/, "matches remove their listeners");

assert.match(
  source,
  /window\.visualViewport/,
  "useVisualViewport reads window.visualViewport",
);
assert.match(
  source,
  /window\.innerHeight/,
  "useVisualViewport falls back to window.innerHeight",
);

assert.match(
  source,
  /vv\.addEventListener\(\s*"resize"/,
  "useVisualViewport subscribes to visualViewport resize",
);
assert.match(
  source,
  /vv\.removeEventListener\(\s*"resize"/,
  "useVisualViewport cleans up the resize listener",
);

console.log("use-viewport.test.ts OK");
