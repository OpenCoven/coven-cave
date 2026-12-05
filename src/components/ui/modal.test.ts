// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./modal.tsx", import.meta.url), "utf8");

// A title or breadcrumb names the dialog. A caller without either one
// supplies its own accessible label.
assert.match(src, /const hasHeading = Boolean\(title \|\| breadcrumb\)/, "both visible headings can name the dialog");
assert.match(
  src,
  /aria-labelledby=\{hasHeading \? headingId : undefined\}/,
  "dialog names itself from the visible heading when present",
);
assert.match(
  src,
  /aria-label=\{hasHeading \? undefined : ariaLabel\}/,
  "dialog falls back to ariaLabel only when there is no visible heading",
);
assert.match(src, /<h2 className="ui-modal-title" id=\{headingId\}>\{title\}<\/h2>/, "the standalone heading carries the referenced id");
assert.match(
  src,
  /aria-describedby=\{ariaDescribedBy\}/,
  "dialog can expose a useful body description",
);
assert.match(src, /const headingId = useId\(\)/, "modal mints a stable id via useId");
assert.match(
  src,
  /className="ui-modal-header-breadcrumb" id=\{headingId\}/,
  "the breadcrumb header carries the id referenced by aria-labelledby",
);

// Escape dismissal must be gateable (cave-0g9u): callers with an in-flight
// submit pass dismissOnEscape={!busy} so Esc can't close the dialog
// mid-mutation, mirroring the existing dismissOnBackdrop gate. The trap stays
// active either way — only its onEscape callback is withheld.
assert.match(src, /dismissOnEscape\?: boolean/, "Modal exposes a dismissOnEscape prop");
assert.match(src, /dismissOnEscape = true/, "dismissOnEscape defaults to true");
assert.match(src, /cycleTabFocus = false/, "existing Modal callers retain the ordinary native focus behavior unless explicitly opted in");
assert.match(
  src,
  /useFocusTrap\(open, dialogRef, \{\s*onEscape: dismissOnEscape \? onClose : undefined,\s*returnFocusTo,\s*portalLayers,\s*portalRootId: portalLayerRootId,\s*cycleTabFocus,\s*initialFocusRef,\s*\}\)/,
  "the trap stays active while busy; only the Esc dismissal callback is gated",
);
assert.match(
  src,
  /<FocusTrapPortalLayersContext\.Provider value=\{portalLayers\}>/,
  "body-portaled descendants can join the Modal's focus boundary",
);
assert.match(
  src,
  /<PortalLayerRootContext\.Provider value=\{portalLayerRootId\}>[\s\S]{0,120}<PortalLayerDepthContext\.Provider value=\{ownerLayerDepth \+ 1\}>/,
  "nested traps share a root while increasing their portal depth",
);

// Optional escape hatch (cave-fzr4p): Modal itself stays Popover-agnostic, but
// exposes its complete backdrop layer via a callback ref so a caller like
// AvatarLightbox can register it as an "inside" layer of an ancestor Popover.
// Registering only the inner dialog leaves backdrop presses outside that layer,
// so the Popover dismisses before the Modal can close itself.
assert.match(
  src,
  /onLayerElement\?: \(el: HTMLDivElement \| null\) => void;/,
  "Modal accepts an optional onLayerElement callback",
);
assert.match(
  src,
  /const setLayerElement = useCallback\(\s*\(el: HTMLDivElement \| null\) => \{\s*onLayerElement\?\.\(el\);\s*\},\s*\[onLayerElement\],\s*\);/,
  "the complete modal layer uses a memoized callback ref",
);
assert.match(
  src,
  /ref=\{setLayerElement\}[\s\S]{0,120}className="ui-modal-backdrop"/,
  "the stable callback ref exposes the backdrop rather than only the inner dialog",
);
assert.doesNotMatch(
  src,
  /abovePopovers|ui-modal-backdrop--above-popovers/,
  "Modal keeps the shared layer order; its owning Popover is covered instead",
);

console.log("modal.test.ts: ok");
