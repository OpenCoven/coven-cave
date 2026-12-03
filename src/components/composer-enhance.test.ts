// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Source pins for the shared Enhance UI (cave-b6c2) and its wiring into the
// three composers (home, chat, quick-chat). The hook's lifecycle is pinned in
// use-prompt-enhance.test.ts; this file holds the control's a11y contract,
// the strip's four phases, and the every-surface-mounts-it guarantee.

const source = await readFile(new URL("./composer-enhance.tsx", import.meta.url), "utf8");
const actionsMenu = await readFile(new URL("./composer-actions-menu.tsx", import.meta.url), "utf8");
const home = await readFile(new URL("./home-composer.tsx", import.meta.url), "utf8");
const chat = await readFile(new URL("./chat-view.tsx", import.meta.url), "utf8");
const quick = await readFile(new URL("./quick-chat-controls.tsx", import.meta.url), "utf8");

// ── EnhanceControl: split-button a11y ────────────────────────────────────────
assert.match(
  source,
  /aria-label=\{loading \? "Cancel enhancement" : "Enhance prompt"\}/,
  "the main button describes enhancement or cancellation truthfully",
);
assert.match(
  source,
  /aria-haspopup="menu"[\s\S]*?aria-expanded=\{menuOpen\}/,
  "the chevron advertises the intent menu (haspopup + expanded)",
);
assert.match(
  source,
  /if \(e\.key === "ArrowDown"\) \{[\s\S]*?openFromKeyboard\(mainRef\.current\)/,
  "ArrowDown on the main button opens the intent menu (keyboard path to variants)",
);
assert.match(
  source,
  /pressTimer\.current = setTimeout\(\(\) => \{[\s\S]*?consumedPress\.current = true;[\s\S]*?setMenuOpen\(true\)/,
  "long-pressing the main button opens the intent menu (board-kanban timer idiom)",
);
assert.match(
  source,
  /onPointerUp=\{\(event\) => \{[\s\S]*?clearPress\(\);[\s\S]*?onPointerCancel=[\s\S]*?abandonPress\(\);[\s\S]*?onLostPointerCapture=[\s\S]*?abandonPress\(\);/,
  "release, cancellation and unexpected capture loss end the gesture",
);
assert.match(
  source,
  /if \(loading\) onCancel\(\);\s*\n\s*else onEnhance\("auto"\)/,
  "click = smart enhance; clicking again while loading cancels",
);
assert.match(
  source,
  /ENHANCE_INTENTS\.map\([\s\S]*?onEnhance\(intent\.id\)/,
  "the menu lists every intent and fires the picked one",
);
assert.match(
  source,
  /PopoverBody role="menu"/,
  "the intent list is a real menu (shared Popover primitives)",
);
assert.match(
  source,
  /name="ph:stop-fill"/,
  "loading has a static cancel icon, including under reduced motion",
);

// ── EnhanceControl: one combined rectangle, not two floating rounds ──────────
// The sparkle + caret live inside a single hairline control-radius rectangle
// split by a hairline divider — minimal, and height-matched to the hosting
// composer's Send button via the size prop.
assert.match(
  source,
  /inline-flex items-stretch overflow-hidden rounded-\[var\(--radius-control\)\] border border-\[var\(--border-hairline\)\]/,
  "the control is one bordered control-radius rectangle wrapping both segments",
);
assert.match(
  source,
  /border-l border-\[var\(--border-hairline\)\]/,
  "the caret segment joins through a hairline divider, not its own outline",
);
{
  const controlSrc = source.slice(
    source.indexOf("export function EnhanceControl"),
    source.indexOf("export function EnhanceStrip"),
  );
  assert.doesNotMatch(
    controlSrc,
    /rounded-full/,
    "no rounded-full inside the control — the pill geometry belongs to the strip only",
  );
}
assert.match(
  source,
  /size = "md",/,
  "the height prop defaults to the 30px composer rows; quick chat opts into sm",
);
assert.match(
  source,
  /size === "sm" \? "h-\[26px\]" : "h-\[30px\]"/,
  'sm matches the 26px Button size="sm" Send; md the 30px icon-button rows',
);

// ── EnhanceStrip: one status row, four phases ────────────────────────────────
assert.match(source, /if \(state\.phase === "idle"\) return null/, "the strip renders nothing at rest");
assert.match(source, /role="status"/, "the strip is a status live region");
{
  const stripSrc = source.slice(source.indexOf("export function EnhanceStrip"));
  const suggestedStart = stripSrc.indexOf('state.phase === "suggested"');
  const apply = stripSrc.indexOf('aria-label="Apply enhanced prompt"', suggestedStart);
  const dismiss = stripSrc.indexOf('aria-label="Dismiss enhanced prompt"', suggestedStart);
  const why = stripSrc.indexOf("Why this?", suggestedStart);
  assert.ok(
    suggestedStart >= 0 && apply > suggestedStart && dismiss > apply && why > dismiss,
    "suggestion keyboard order remains Apply → Dismiss → Why this?",
  );
  assert.match(
    stripSrc,
    /state\.phase === "error"[\s\S]*?role="alert"/,
    "a terminal enhancement error is an assertive alert, not a polite loading update",
  );
  assert.doesNotMatch(
    stripSrc,
    /\.focus\(/,
    "enhancement state changes never steal focus from the composer or invoking control",
  );
  assert.match(
    stripSrc,
    /onFocusComposer\?: \(\) => void/,
    "strip actions receive an explicit composer-focus callback instead of querying the DOM",
  );
  assert.match(
    stripSrc,
    /requestAnimationFrame\(\(\) => onFocusComposer\?\.\(\)\)/,
    "only an action completion schedules focus after the strip's control unmounts",
  );
  for (const action of ["onApply", "onDismiss", "onRevert", "onCancel"]) {
    assert.match(
      stripSrc,
      new RegExp(`${action}\\(\\);\\s*focusComposerAfterAction\\(\\)`),
      `${action} returns focus to the composer after a user action`,
    );
  }
}
assert.match(
  source,
  /state\.phase === "loading" \?[\s\S]*?Enhancing…[\s\S]*?Cancel/,
  "loading has stable status text and a Cancel action",
);
assert.match(
  source,
  /state\.phase === "suggested" \?[\s\S]*?Apply[\s\S]*?Dismiss/,
  "a suggestion (draft changed mid-flight) offers Apply and Dismiss — never a silent overwrite",
);
assert.match(
  source,
  /state\.phase === "applied" \?[\s\S]*?Revert/,
  "an in-place apply offers one-tap Revert",
);
assert.match(
  source,
  /aria-label="Dismiss enhance error"/,
  "errors are dismissible",
);
assert.match(
  source,
  /composer-enhance-strip__action focus-ring/,
  "strip actions use the shared quiet action style and visible focus",
);
assert.match(
  source,
  /Why this\?/,
  "enhanced prompt proposals expose their rationale without adding another Enhance control",
);
assert.match(
  source,
  /Evidence/,
  "enhanced prompt proposals expose the bounded evidence that informed them",
);

// ── All three composers mount the shared enhance ─────────────────────────────
// Home keeps enhance under the "+" menu, chat reaches it through Chat options →
// Improve, and quick-chat keeps the inline split control.
for (const [name, src] of [["home-composer", home], ["chat-view", chat], ["quick-chat-controls", quick]]) {
  assert.match(
    src,
    /usePromptEnhance\(\{/,
    `${name} mounts the shared enhance hook`,
  );
  assert.match(
    src,
    name === "home-composer"
      ? /<ComposerPlusMenu[\s\S]*?enhance=\{\{\s*\n\s*onEnhance: promptEnhance\.enhance/
      : name === "chat-view"
        ? /<ComposerActionsMenu[\s\S]*?improve=\{\{[\s\S]*?enhance:\s*\{[\s\S]*?onEnhance: promptEnhance\.enhance/
        : /<EnhanceControl[\s\S]*?state=\{promptEnhance\.state\}[\s\S]*?onEnhance=\{promptEnhance\.enhance\}/
    ,
    `${name} wires the shared enhance action`,
  );
  assert.match(
    src,
    name === "quick-chat-controls"
      ? /<EnhanceControl[\s\S]*?state=\{promptEnhance\.state\}[\s\S]*?onEnhance=\{promptEnhance\.enhance\}/
      : /<EnhanceStrip[\s\S]*?onApply=\{promptEnhance\.apply\}[\s\S]*?onRevert=\{promptEnhance\.revert\}/,
    `${name} renders the shared status strip`,
  );
  assert.match(
    src,
    name === "home-composer"
      ? /<EnhanceStrip[\s\S]*?onFocusComposer=\{\(\) => textareaRef\.current\?\.focus\(\)\}/
      : name === "chat-view"
        ? /<EnhanceStrip[\s\S]*?onFocusComposer=\{\(\) => inputRef\.current\?\.focus\(\)\}/
        : /<EnhanceStrip[\s\S]*?onFocusComposer=\{\(\) => composerRef\?\.current\?\.focus\(\)\}/,
    `${name} supplies its existing composer ref for user-action focus return`,
  );
  assert.doesNotMatch(
    src,
    /setEnhanceStatus|setEnhanceOriginal|buildPromptEnhancement/,
    `${name} carries no bespoke enhance state — the hook owns the lifecycle`,
  );
  assert.match(
    src,
    /<EnhanceStrip[\s\S]*?onRetry=\{promptEnhance\.retry\}/,
    `${name} offers Retry on a failed enhancement`,
  );
  // #5920: with no familiar, each Enhance entry point is disabled and says why.
  for (const entry of name === "home-composer"
    ? [/enhance=\{\{[\s\S]*?unavailableReason: promptEnhance\.unavailableReason,/]
    : name === "chat-view"
      ? [
        /enhance:\s*\{[\s\S]*?unavailableReason: promptEnhance\.unavailableReason,/,
        /<EnhanceControl[\s\S]*?unavailableReason=\{promptEnhance\.unavailableReason\}/,
      ]
      : [/<EnhanceControl[\s\S]*?unavailableReason=\{promptEnhance\.unavailableReason\}/]) {
    assert.match(src, entry, `${name} passes the no-familiar reason to its Enhance control`);
  }
}
assert.match(
  source,
  /const disabled = disabledByComposer \|\| Boolean\(unavailableReason\);/,
  "an unavailable reason disables both control segments",
);
assert.match(
  source,
  /\{state\.retryable && onRetry \? \([\s\S]*?aria-label="Retry enhance"/,
  "Retry appears only when retrying can help",
);
assert.doesNotMatch(source, /offline/, "the shared strip never labels a rewrite as offline");
// Chat options routes enhance through the shared cascade menu's utility group.
const addMenuShared = await readFile(new URL("./composer-add-menu.tsx", import.meta.url), "utf8");
assert.match(
  actionsMenu,
  /legacy=\{\{[\s\S]*?enhance: improve\.enhance,/,
  "Chat options forwards enhance into the shared cascade's utility group",
);
assert.match(
  addMenuShared,
  /onClose\(\);\s*\n\s*legacy\.enhance!\.onEnhance\("auto"\)/,
  "Enhance prompt still fires the one-click smart enhance intent",
);
assert.match(
  addMenuShared,
  /<PopoverSubmenu[\s\S]{0,200}?label="Enhance options"/,
  "Enhance options is a cascade flyout carrying the intent list",
);
assert.match(
  addMenuShared,
  /ENHANCE_INTENTS\.map\(\(intent\) => \([\s\S]*?legacy\.enhance!\.onEnhance\(intent\.id\)/,
  "Enhance options lists every shared enhance intent",
);
assert.match(
  addMenuShared,
  /description=\{enhanceUnavailable\}/,
  "the menu shows why Enhance is unavailable instead of hiding it",
);

assert.match(
  addMenuShared,
  /\{description && <small className="composer-plus__description">\{description\}<\/small>\}/,
  "the unavailable reason appears alongside the Enhance action label",
);

// Surface-specific mode + context wiring.
assert.match(
  home,
  /mode: destination === "board" \? "task" : "chat"/,
  "home optimizes for the active Chat/Task destination",
);
assert.match(
  chat,
  /mode: preparedPromptEnhancement\.mode/,
  "chat uses the command-aware mode; ordinary project chat retains code behavior",
);
assert.match(
  chat,
  /selectedFiles: \[\.\.\.mentionedFiles, \.\.\.attachments\.map\(\(attachment\) => attachment\.name\)\]/,
  "chat feeds @-mentioned files and attachments as context",
);
assert.match(
  quick,
  /familiarId: familiar\?\.id \?\? null/,
  "quick-chat enhances through the picked familiar (disabled with a reason when none)",
);

console.log("composer-enhance.test.ts: ok");
