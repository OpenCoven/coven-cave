// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = [
  readFileSync(new URL("./chat-view/chat-view-helpers.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-slash-commands.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-recovery-actions.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-overlays.tsx", import.meta.url), "utf8"),
].join("\n");
const styles = ["cave-md", "cave-composer", "chat-list", "calendar", "cave-chat"]
  .map((sheet) => readFileSync(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"))
  .join("\n");
// attachmentIcon (and fileToAttachment/isTextLike) moved to the shared lib so
// the home composer can reuse the exact same capture + glyph logic.
const attachmentsLib = readFileSync(new URL("../lib/chat-attachments.ts", import.meta.url), "utf8");
// The auto-grow routine moved to the shared hook (use-autogrow-textarea) so the
// chat and home composers can't drift; the growth-behavior pins live against
// the hook source, with call-site pins keeping both composers on it.
const autogrowHook = readFileSync(new URL("../lib/use-autogrow-textarea.ts", import.meta.url), "utf8");

assert.match(
  autogrowHook,
  /Math\.min\(el\.scrollHeight,\s*maxHeight\)/,
  "Composer textareas should auto-grow up to a bounded height",
);

assert.match(
  source,
  /const COMPOSER_MAX_HEIGHT = 332;/,
  "Chat composer should keep its scroll threshold aligned with the 13-row desktop height",
);

assert.match(
  autogrowHook,
  /const computedMaxHeight = Number\.parseFloat\(window\.getComputedStyle\(el\)\.maxHeight\);[\s\S]*const maxHeight = Number\.isFinite\(computedMaxHeight\) \? computedMaxHeight : fallbackMaxHeight;/,
  "Composer auto-grow should honor the responsive CSS max-height while resizing",
);

assert.match(
  autogrowHook,
  /const isOverflowing = el\.scrollHeight > maxHeight;[\s\S]*el\.style\.overflowY = isOverflowing \? "auto" : "hidden";/,
  "Composer auto-grow should only enable internal scrolling after it reaches the height cap",
);

assert.match(
  source,
  /useAutogrowTextarea\(inputRef, input, \{ fallbackMaxHeight: COMPOSER_MAX_HEIGHT \}\)/,
  "Chat composer should resize through the shared auto-grow hook whenever input changes",
);


assert.match(
  source,
  /const \[lastFailedSend,\s*setLastFailedSend\]/,
  "ChatView should remember the last failed send for retry",
);

assert.match(
  source,
  /function retryFailedSend\(optionOverrides\?: Partial<ChatSendOptions>, controlOverrides\?: Partial<ChatSendControls>\)[\s\S]*sendRaw\(\s*lastFailedSend\.text,\s*lastFailedSend\.attachments\b[\s\S]*?function retryLastSend\(\) \{\s*forgetRuledOutModes\(\);\s*retryFailedSend\(\);/,
  "ChatView should expose a retry action that resends the failed prompt and attachments",
);

assert.match(
  source,
  /role="alert"[\s\S]*Retry/,
  "Chat errors should be announced and offer a visible retry action",
);

assert.match(
  source,
  /const CHAT_ATTACHMENT_ACCEPT = \[[\s\S]*"image\/\*"[\s\S]*"video\/\*"[\s\S]*"audio\/\*"[\s\S]*"application\/pdf"[\s\S]*"application\/zip"[\s\S]*"\.md"[\s\S]*"\.json"[\s\S]*"\.zip"[\s\S]*\]\.join\(","\)/,
  "Chat attachments should explicitly accept images, videos, audio, documents, archives, and common text/code files",
);

assert.match(
  source,
  /accept=\{CHAT_ATTACHMENT_ACCEPT\}/,
  "The hidden file input behind the direct attachment button should use the shared attachment accept list",
);

assert.match(
  source,
  /attach=\{\{\s*\n\s*onSelect: \(\) => fileInputRef\.current\?\.click\(\)/,
  "The attachment action should ride the grouped Chat options menu (Add files or photos)",
);

const addMenuSource = readFileSync(
  new URL("./composer-add-menu.tsx", import.meta.url),
  "utf8",
);
assert.match(
  addMenuSource,
  /ariaLabel="Attach images, videos, or files"/,
  "The shared add-menu attach row should keep an explicit accessible label",
);

assert.match(
  source,
  /aria-label=\{`Remove \$\{attachment\.name\}`\}/,
  "Attachment removal should expose the filename in its accessible label",
);

assert.match(
  source,
  /aria-label="Cancel response"\s+aria-keyshortcuts="Escape"\s*>\s*esc · stop/,
  "Stop exposes its accessible name and keyboard shortcut",
);

assert.match(
  source,
  /<ComposerSubmitButton[\s\S]*?aria-label=\{planSelected \? "Draft plan" : "Send message"\}/,
  "Send should be a named icon button, not a raw arrow glyph",
);

assert.match(
  attachmentsLib,
  /function attachmentIcon[\s\S]*startsWith\("image\/"\)[\s\S]*"ph:camera"[\s\S]*startsWith\("video\/"\)[\s\S]*"ph:video"[\s\S]*"ph:paperclip"/,
  "Attachment chips should distinguish images and videos from generic files",
);

assert.match(
  source,
  /const composerActionsMenu = \(\s*<ComposerActionsMenu[\s\S]*triggerVariant="tools"[\s\S]*className="cave-composer-edge-actions"[\s\S]*className="cave-composer-control-row"[\s\S]*<ComposerContextMeter[\s\S]*className="cave-composer-submit-row"[\s\S]*<EnhanceControl[\s\S]*aria-label="Voice call"[\s\S]*aria-label=\{planSelected \? "Draft plan" : "Send message"\}/,
  "Composer should keep Tools at its edge plus context, enhance, voice, and send actions in the command rail",
);
assert.doesNotMatch(source, /className="cave-composer-mode-switch"/, "Access should live inside Response options instead of a large direct switch");
assert.match(
  addMenuSource,
  /ariaLabel="Attach images, videos, or files"[\s\S]{0,400}?icon="ph:paperclip"|icon="ph:paperclip"[\s\S]{0,400}?ariaLabel="Attach images, videos, or files"/,
  "the menu's Attach row keeps the paperclip affordance",
);

assert.match(
  source,
  /const composerActionsMenu = \(\s*<ComposerActionsMenu[\s\S]*response=\{\{[\s\S]*hostValue:\s*composerHostValue[\s\S]*className="cave-composer-edge-actions">\s*\{composerOnEdge \? composerActionsMenu : null\}/,
  "Composer builds the grouped Tools menu once: on the edge for narrow layouts, in the action cluster on desktop (#5954)",
);

assert.match(
  source,
  /const composerResponseSections:[\s\S]*label:\s*`Model · \$\{inventoryProvenanceLabel\([\s\S]*\.\.\.modelCapabilities\.map\([\s\S]*capability\.delivery === "prompt-only" \? "Prompt guidance" : "Native"[\s\S]*<ComposerActionsMenu[\s\S]*sections:\s*composerResponseSections/,
  "The grouped Response section exposes access, model, and capability-aware controls",
);
assert.match(
  source,
  /const pendingFamiliarModel =[\s\S]*?applicationState === "pending"[\s\S]*?const modelOverrideForRequest =[\s\S]*?currentModelState\?\.source === "session" \|\| pendingFamiliarModel[\s\S]*?pendingFamiliarModel[\s\S]*?"next-message" as const/,
  "a model selected before the first session exists is sent once while its familiar-default PATCH is pending, without pinning the chat",
);
assert.match(
  source,
  /(?:pendingModelOverrideRef\.current = stagedModel|setPendingModelOverride\(stagedModel\))[\s\S]*?const optimistic: ChatModelState[\s\S]*?modelStateRef\.current = optimistic/,
  "a model selected before the initial model-state read is staged synchronously for the first send",
);
assert.match(
  source,
  /hasPendingModelOverride[\s\S]*?modelOverrideForRequest =[\s\S]*?hasPendingModelOverride[\s\S]*?pendingModelOverride/,
  "the staged model wins over a still-null or stale rendered model state",
);
assert.match(
  source,
  /currentModelState\?\.source === "runtime-default"[\s\S]*?pendingRuntimeDefault && sessionId[\s\S]*?"runtime-default" as const[\s\S]*?: "next-message" as const/,
  "an inherited or no-session runtime default is a one-turn sentinel, while only an explicit Reset on an existing chat persists a clear",
);
assert.match(
  source,
  /retryFailedSend\(\{ modelOverride: null, modelOverrideScope: undefined \}\)/,
  "a harness-switch retry drops the failed runtime's saved model intent",
);
assert.match(
  source,
  /const handleSelectRuntime = useCallback\([\s\S]*?setModelCapabilities\(\[\]\);[\s\S]*?setModelControls\(\{\}\);/,
  "runtime switches clear the previous runtime's controls before async capability refresh",
);
assert.match(
  source,
  /const runtimeMutation = runtimeMutationRef\.current;[\s\S]*?await runtimeMutation[\s\S]*?Your runtime choice wasn’t saved, so nothing was sent\./,
  "a send waits for the runtime binding write instead of launching the previous harness",
);
assert.doesNotMatch(source, /<ComposerPlusMenu/, "legacy plus-menu composition should be gone");
// Context controls are constructed once as chatContextControls and placed
// adaptively — footer for new chats (inlineComposer), header for active chats.
// This avoids duplicated picker state while the control row stays context-free.
assert.equal(
  source.match(/<ComposerContextChips/g)?.length,
  1,
  "ComposerContextChips is constructed exactly once (as chatContextControls)",
);
assert.match(
  source,
  /const chatContextControls = \([\s\S]{0,50}\n\s*<ComposerContextChips/,
  "chatContextControls wraps the single ComposerContextChips construction",
);
// cave-zfmqm: the footer band is the ONE home for the context controls, for
// new and active chats alike. The old `inlineComposer` gate paired with a copy
// in the session header; that copy is gone, so the gate would now strand an
// active chat with no picker at all.
assert.match(
  source,
  /cave-composer-footer-band__cluster[\s\S]{0,200}\{chatContextControls\}/,
  "the footer band cluster carries chatContextControls for every composable chat",
)
// The session header carries NO context controls (cave-zfmqm) — neither the
// inline title-row copy nor the `.cave-chat-header-context` strip beneath it.
// Both are asserted absent so a half-removal, or a quiet reintroduction of the
// picker toolbar onto the title row, fails here.
assert.doesNotMatch(
  source,
  /contextControls=/,
  "the session header takes no context controls",
);
assert.doesNotMatch(
  source,
  /cave-chat-header-context">/,
  "and no below-title context strip survives",
)
assert.doesNotMatch(source, /<ComposerOptionsMenu/, "legacy options-menu composition should be gone");

// Model selection moved out of the composer UI into the /model slash command.
assert.doesNotMatch(source, /ChatModelControl/, "the model picker is gone from the chat composer");
assert.match(source, /command === "\/model"/, "the chat composer handles the /model command");
assert.match(
  source,
  /command === "\/model"[\s\S]{0,900}isRuntimeDefaultModelArg\(args\)[\s\S]{0,400}handleSelectModel\(null\)/,
  "the chat composer treats /model default as a runtime-default clear instead of a custom id",
);
// #6772: local Codex backends have no harness default, matching the composer
// chip. `/model default` explains that a model must be chosen and clears nothing.
assert.match(
  source,
  /isRuntimeDefaultModelArg\(args\)\) \{\s*const noDefault = runtimeDefaultModelUnavailableNote\(modelHarness\);\s*if \(noDefault\) \{\s*appendSystem\(noDefault\);\s*setInput\(""\);\s*return true;\s*\}\s*handleSelectModel\(null\);\s*appendSystem\("Model reset to the Harness default\."\);/,
  "the chat composer refuses `/model default` on a local Codex backend before clearing the model",
);

// Options render as inline radio pills — no nested StandardSelect popover in the panel.
const optionsSource = readFileSync(new URL("./composer-options-menu.tsx", import.meta.url), "utf8");
assert.match(optionsSource, /<SegmentedRadioGroup/, "Response options use the shared single-select control");
assert.doesNotMatch(source, /StandardSelect/, "the composer no longer wraps controls in StandardSelect pills");

assert.match(
  source,
  /thinkingEffort: controlsOverride\?\.thinkingEffort \?\? thinkingEffort,[\s\S]*responseSpeed: controlsOverride\?\.responseSpeed \?\? responseSpeed,[\s\S]*modelControls: outgoingModelControls,/,
  "Send payload should preserve legacy command controls and the selected model-control snapshot",
);
assert.match(
  styles,
  /\.cave-composer-input\s*\{[\s\S]*min-height:\s*44px[\s\S]*max-height:\s*332px[\s\S]*overflow-x:\s*hidden[\s\S]*overflow-y:\s*hidden/,
  "Composer textarea should start compact (single line) and grow to a 13-line cap without showing scroll overflow",
);

assert.match(
  styles,
  /\.cave-composer-panel\s*\{[\s\S]*backdrop-filter:\s*blur\(18px\) saturate\(1\.18\)/,
  "Composer panel should use the minimal glass treatment",
);


console.log("chat-view-first-class.test.ts: ok");
