// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./quick-chat-controls.tsx", import.meta.url), "utf8");
const primitives = readFileSync(new URL("./quick-chat-primitives.tsx", import.meta.url), "utf8");
const thread = readFileSync(new URL("./quick-chat-thread.tsx", import.meta.url), "utf8");
const messageFormat = readFileSync(new URL("../lib/quick-chat-message-format.ts", import.meta.url), "utf8");
const tray = readFileSync(new URL("./tray-quick-chat.tsx", import.meta.url), "utf8");
const quickHook = readFileSync(new URL("../lib/use-quick-chat.ts", import.meta.url), "utf8");
const streamingResponse = readFileSync(new URL("./streaming-turn-response.tsx", import.meta.url), "utf8");

assert.match(primitives, /StandardSelect/, "quick-chat select helper should delegate to StandardSelect");
assert.doesNotMatch(primitives, /PopoverBody|PopoverItem|anchorRef/, "quick-chat select helper should not maintain its own popover implementation");
assert.match(primitives, /renderValue=/, "quick-chat select helper should keep its compact trigger rendering through StandardSelect");

// Shared conversation thread — used by both the in-app dropdown and the tray.
assert.match(source, /export \{ QuickChatThread \} from "\.\/quick-chat-thread"/, "controls preserve the shared thread export");
assert.match(
  thread,
  /formatQuickChatAssistantMessage[\s\S]*createStreamingTurnViewModel[\s\S]*<StreamingTurnResponse/,
  "Quick Chat feeds its marker-safe projection into the shared model and renderer",
);
assert.match(
  thread,
  /<StreamingTurnResponse[\s\S]*density="compact"/,
  "Quick Chat renders the shared compact response composition",
);
assert.doesNotMatch(
  thread,
  /streaming \? <p className="whitespace-pre-wrap/,
  "quick chat must not fork pending replies into an unformatted plain-text branch",
);
assert.match(
  thread,
  /const formatted = formatQuickChatAssistantMessage\([\s\S]*message\.text[\s\S]*streaming/,
  "quick chat uses the shared marker-safe formatter for human-readable reply details",
);
assert.match(thread, /<SkillRunSummary/, "quick chat renders selectable run-wide skill details");
assert.match(thread, /<GitHubCard/, "quick chat renders settled GitHub details as preview cards");
assert.match(thread, /<GitHubActionCard/, "quick chat renders GitHub write proposals as explicit action cards");
assert.match(
  thread,
  /!streaming && pieces\.some\(\(piece\) => piece\.kind !== "text"\)[\s\S]*pieces\.map[\s\S]*piece\.kind === "text"[\s\S]*<ProgressiveMarkdownBlock[\s\S]*piece\.kind === "action"[\s\S]*<GitHubActionCard[\s\S]*<GitHubCard/,
  "settled Quick Chat renders text, cards, and actions once in their original order",
);
assert.match(
  thread,
  /proseContent=\{orderedProseContent\}[\s\S]*supplementaryContent=\{quickChatSupplementaryContent\}/,
  "ordered rich pieces use the shared prose slot while independent metadata stays supplementary",
);
const quickSupplementary = /const quickChatSupplementaryContent = \(([\s\S]*?)\n  \);\n  return/.exec(thread)?.[1] ?? "";
assert.ok(quickSupplementary, "Quick Chat supplementary content exists");
assert.doesNotMatch(
  quickSupplementary,
  /GitHubCard|GitHubActionCard/,
  "ordered GitHub pieces are not duplicated in supplementary content",
);
assert.match(
  thread,
  /onCopyCompleted=\{[\s\S]*streamingModel\.committedText[\s\S]*\(\) => copyText\(streamingModel\.committedText\)/,
  "the unified status copies only the marker-safe committed projection, never the raw next-paths trailer",
);
assert.match(
  thread,
  /formatQuickChatAssistantMessage\([\s\S]*useStreamingPresentationSource\([\s\S]*formatted\.visibleProse/,
  "Quick Chat buffers the formatter's prose-only visible projection",
);
assert.doesNotMatch(
  thread,
  /sourceMode:\s*"(?:append-only|appendOnly)"/,
  "Quick Chat keeps the safe replaceable presentation-buffer mode",
);
assert.doesNotMatch(thread, /aria-live=/, "the thread does not nest a second live region");
assert.match(
  thread,
  /messages\.findLast\([\s\S]*message\.role === "assistant" && message\.local !== true[\s\S]*announceLifecycle=\{message\.id === latestAssistantId\}/,
  "only Quick Chat's latest non-local assistant turn can announce lifecycle changes",
);
// #6034: Quick Chat renders the shared Run details disclosure, so the
// response metadata uses the shared button and visible summary.
const responseMetadataComponent = readFileSync(new URL("./response-run-details.tsx", import.meta.url), "utf8");
assert.match(
  responseMetadataComponent,
  /<DisclosurePanel[\s\S]*?data-turn-run-details=\{true\}[\s\S]*?summary="Run details" preview=\{details\.facts/,
  "response metadata is a native disclosure with a focusable summary",
);
assert.doesNotMatch(
  responseMetadataComponent,
  /role="status"|aria-live=/,
  "response metadata never creates another live region",
);
assert.match(
  streamingResponse,
  /announceLifecycle\?: boolean[\s\S]*announceLifecycle = true/,
  "the focused shared response announcement prop preserves existing callers by default",
);
assert.match(
  streamingResponse,
  /role=\{announceLifecycle && \(live \|\| model\.status === "interrupted"\) \? "status" : undefined\}/,
  "only the current live or interrupted response announces replace-in-place status",
);
assert.match(
  streamingResponse,
  /announceLifecycle && model\.status === "complete"[\s\S]*role="status"[\s\S]*aria-live="polite"/,
  "the latest response announces completion without making historical status rows live",
);
assert.match(
  quickHook,
  /lifecycle\?: ChatTurnLifecycle/,
  "Quick Chat records the same explicit lifecycle vocabulary",
);
assert.match(
  quickHook,
  /role: "assistant",[\s\S]*pending: true,[\s\S]*lifecycle: "streaming",[\s\S]*error: null/,
  "a new assistant turn starts in the explicit streaming lifecycle",
);
assert.match(
  quickHook,
  /pending: false,[\s\S]*lifecycle: aborted \? "cancelled" : "failed",[\s\S]*error: aborted \? null : \(err as Error\)\?\.message \?\? "Generation failed\."/,
  "catch settlement distinguishes abort from a specific failure",
);
assert.match(
  quickHook,
  /text: result\.text,[\s\S]*error: result\.error,[\s\S]*pending: false,[\s\S]*lifecycle: result\.error \? "failed" : "complete"/,
  "natural settlement records success or failure explicitly",
);
assert.match(
  quickHook,
  /return result\.error \? "stopped" : "done";/,
  "a normally returned transport error parks the queue instead of looking complete",
);
assert.match(
  quickHook,
  /message\.id === activeSend\.assistantId && message\.pending[\s\S]*lifecycle: "cancelled"/,
  "Stop marks only the active Quick Chat turn cancelled",
);
assert.match(
  quickHook,
  /body: JSON\.stringify\(\{ runId: active\.runId \}\)/,
  "Quick Chat Stop is scoped only to the captured run id",
);
assert.doesNotMatch(
  /async function requestQuickChatStop[\s\S]*?\n\}/.exec(quickHook)?.[0] ?? "",
  /sessionId/,
  "Quick Chat never adds a reusable session id to Stop requests",
);
assert.match(
  quickHook,
  /return \{\s*stopped: payload\.stopped === true,\s*queued: payload\.queued === true,\s*\}/,
  "Quick Chat parses the server's stopped and queued acceptance outcome",
);
assert.match(
  quickHook,
  /normalStopOutcomePromise\?: Promise<QuickChatStopOutcome>[\s\S]*cleanupStopOutcomePromise\?: Promise<QuickChatStopOutcome>[\s\S]*function beginQuickChatStop[\s\S]*options\.keepalive[\s\S]*"cleanupStopOutcomePromise"[\s\S]*"normalStopOutcomePromise"[\s\S]*const existingPromise = active\[promiseField\];[\s\S]*if \(existingPromise\) return existingPromise;[\s\S]*active\[promiseField\] = stopOutcomePromise/,
  "normal and cleanup Stop requests have independently deduplicated outcome promises",
);
assert.match(
  quickHook,
  /const awaitedStopOutcomePromises = new Set<Promise<QuickChatStopOutcome>>\(\);[\s\S]*while \(activeSendRef\.current === activeSend\)[\s\S]*activeSend\.normalStopOutcomePromise,[\s\S]*activeSend\.cleanupStopOutcomePromise,[\s\S]*!awaitedStopOutcomePromises\.has\(promise\)[\s\S]*if \(stopOutcomePromises\.length === 0\) break;[\s\S]*await Promise\.all\(stopOutcomePromises\)[\s\S]*outcome\.status === "stopped" \|\| outcome\.status === "queued"[\s\S]*settleAcceptedStop\(activeSend\);[\s\S]*const ownsActiveSend = activeSendRef\.current === activeSend;/,
  "definitive done loops across independently owned Stop outcomes before normal settlement",
);
assert.match(
  quickHook,
  /const settleAcceptedStop = useCallback[\s\S]*if \(activeSendRef\.current !== activeSend\) return false;[\s\S]*activeSendRef\.current = null;[\s\S]*activeSend\.controller\.abort\(\);[\s\S]*lifecycle: "cancelled"/,
  "only the continuation that still owns the active send can settle an accepted Stop",
);
assert.match(
  quickHook,
  /const reconcileStopOutcome = useCallback[\s\S]*promiseField: "normalStopOutcomePromise" \| "cleanupStopOutcomePromise"[\s\S]*outcome\.status === "stopped" \|\| outcome\.status === "queued"[\s\S]*settleAcceptedStop\(activeSend\);[\s\S]*activeSend\[promiseField\] === stopOutcomePromise[\s\S]*activeSend\[promiseField\] = undefined;[\s\S]*activeSend\.cleanupStopSent = false;[\s\S]*outcome\.status !== "failure"[\s\S]*!ownsActiveSend[\s\S]*setError\(/,
  "reconciliation clears only its exact failed request owner and accepted outcomes cancel atomically",
);
assert.match(
  quickHook,
  /const terminateActiveSend = useCallback[\s\S]*beginQuickChatStop\(activeSend, \{ keepalive: true \}\)[\s\S]*activeSendRef\.current = null;[\s\S]*"cleanupStopOutcomePromise"[\s\S]*activeSend\.controller\.abort\(\)/,
  "cleanup reuses its independently owned keepalive Stop before atomically taking and aborting",
);
assert.match(
  quickHook,
  /const newThread = useCallback[\s\S]*terminateActiveSend\(\{[\s\S]*keepalive: true,[\s\S]*suppressSettlementUi: true/,
  "thread resets explicitly stop their captured server run",
);
assert.match(
  quickHook,
  /const stopForPageHide = \(event: PageTransitionEvent\)[\s\S]*if \(event\.persisted\)[\s\S]*beginQuickChatStop\(activeSend, \{[\s\S]*keepalive: true[\s\S]*reconcileStopOutcome\([\s\S]*activeSend,[\s\S]*"cleanupStopOutcomePromise",[\s\S]*stopOutcomePromise,[\s\S]*outcome[\s\S]*suppressSettlementUi: true[\s\S]*window\.addEventListener\("pagehide", stopForPageHide\)[\s\S]*suppressSettlementUi: true/,
  "BFCache waits for its keepalive Stop outcome while discarded pages and unmount abort immediately",
);
assert.match(
  quickHook,
  /const ownsActiveSend = activeSendRef\.current === activeSend;[\s\S]*if \(ownsActiveSend\) activeSendRef\.current = null;[\s\S]*if \(ownsActiveSend\) setSendState\("idle"\);/,
  "a cancelled turn settling late cannot reset a newer send to idle",
);
assert.match(
  tray,
  /<QuickChatThread[\s\S]*onStop=\{cancelQuickChat\}/,
  "Quick Chat places Stop beside live response activity",
);
assert.doesNotMatch(
  source,
  /sending \? \(\s*<Button variant="secondary" size="sm" onClick=\{onCancel\}>/,
  "the composer no longer duplicates the live response Stop control",
);

// ── Shared building blocks: one source of truth for both surfaces ────────────
// The overlay and the tray render the same header identity, controls row, and
// composer — drift between the two (e.g. hint copy, focus behavior) was a bug.
for (const name of [
  "QuickChatControlsRow",
  "QuickChatComposer",
  "useSuggestionPicker",
]) {
  assert.match(
    source,
    new RegExp(`export function ${name}`),
    `controls export the shared ${name} used by both quick-chat surfaces`,
  );
}
assert.match(
  primitives,
  /export const QUICK_CHAT_SUGGESTIONS/,
  "the one-tap starter suggestions are defined once and shared",
);
assert.match(
  primitives,
  /loading \? "Loading familiars…" : familiar \? `@\$\{familiar\.id\}` : "No familiar selected"/,
  "the shared header identity shows a loading state while the roster loads",
);
assert.match(primitives, /export function QuickChatIdentity/, "controls preserve the shared header identity export");
assert.match(
  source,
  /loading && familiars\.length === 0\s*\?\s*\[\{ value: "", label: "Loading…", disabled: true \}\]/,
  "the shared familiar select shows a disabled Loading placeholder while the roster is empty",
);
assert.match(
  source,
  /showFamiliarPicker \? \(\s*<QuickChatSelect[\s\S]*label="Familiar"/,
  "agent selection is conditional — shown only when the host asks for it (new-chat + flow)",
);
assert.match(
  source,
  /<QuickChatSelect[\s\S]*label="Project"[\s\S]*onChange=\{\(next\) => \{[\s\S]*onPickProjectRoot\(next\)/,
  "the shared controls row includes project selection for quick chat",
);
// Once a project is picked the thread is locked to it — the menu collapses
// into a read-only badge that names the selection (dropdown only when unset).
assert.match(
  source,
  /projectLocked \? \(\s*<span[\s\S]*?aria-label=\{selectedProjectName \? `Project: \$\{selectedProjectName\}, \$\{selectedProjectAccess\} access \(locked for this chat\)`[\s\S]*?\}[\s\S]*?\) : \(\s*<QuickChatSelect[\s\S]*?label="Project"/,
  "a selected project renders as a locked read-only badge instead of the picker menu",
);
assert.match(
  source,
  /title=\{selectedProject\?\.root\}/,
  "the locked project badge reveals the full root path on hover",
);
assert.match(
  source,
  /ph:lock-simple/,
  "the locked project badge carries a lock glyph so the fixed context is legible",
);
assert.match(
  source,
  /projectsLoading \|\| projectsError[\s\S]*?"Loading projects…"/,
  "project select shows a loading placeholder while scoped projects are fetching",
);
assert.doesNotMatch(
  source,
  /label: "Familiar workspace"/,
  "quick chat offers registered projects",
);
assert.match(
  source,
  /projectAccessLabel\(project\.access\)/,
  "quick-chat project choices show the familiar's effective access level",
);
assert.match(
  tray,
  /launchReady=\{projectLaunchReady\}/,
  "the tray composer disables message launches until a scoped project is ready",
);
assert.match(
  source,
  /const canDispatch =\s*canSend &&[\s\S]*launchReady/,
  "local slash commands stay available while ordinary sends require a launchable project",
);
assert.match(
  source,
  /case "\/model":\s*\{[\s\S]{0,700}isRuntimeDefaultModelArg\(args\)[\s\S]{0,400}onModelOverrideChange\?\.\(""\)/,
  "quick chat can clear a prior explicit model through the shared Runtime-default sentinel",
);
// #6772: local Codex backends have no harness default, matching the composer
// chip. `/model default` explains that a model must be chosen and clears nothing.
assert.match(
  source,
  /isRuntimeDefaultModelArg\(args\)\) \{\s*const noDefault = runtimeDefaultModelUnavailableNote\(modelHarness\);\s*if \(noDefault\) \{\s*onLocalNote\?\.\(noDefault\);\s*return;\s*\}\s*onModelOverrideChange\?\.\(""\);/,
  "quick chat refuses `/model default` on a local Codex backend before clearing the model",
);
assert.match(
  source,
  /<QuickChatSelect[\s\S]*label="Project"/,
  "the remaining project selector uses the shared QuickChatSelect primitive",
);
assert.doesNotMatch(source, /rounded-md/, "controls avoid hard-coded md radius");
assert.ok(source.includes('import { Button } from "@/components/ui/button"'), "controls use the shared Button primitive");
assert.ok(source.includes('import { IconButton } from "@/components/ui/icon-button"'), "controls use the shared IconButton primitive");
assert.doesNotMatch(source, /<button\b/, "controls do not hand-roll button controls");

// ── Composer: Enter sends, Shift+Enter newline, IME left alone ────────────────
assert.match(
  source,
  /\(event\.metaKey \|\| event\.ctrlKey\) && event\.key === "Enter"/,
  "the shared composer sends on Cmd/Ctrl+Enter",
);
assert.match(
  source,
  /event\.key === "Enter" && !event\.shiftKey && !event\.nativeEvent\.isComposing/,
  "plain Enter sends, Shift+Enter inserts a newline, IME composition is left alone",
);
assert.match(
  source,
  /requestAnimationFrame\(\(\) => composerRef\.current\?\.focus\(\)\)/,
  "picking a suggestion moves the caret into the composer (both surfaces, via useSuggestionPicker)",
);

// ── Reply recommendation: Tab-to-autofill a suggested next reply ──────────────
// After a familiar turn settles, the shared hook proposes the user's next
// message and offers it above the composer; Tab (empty composer) or the Use
// button autofills it.
assert.match(
  source,
  /export function ReplyRecommendationStrip/,
  "controls export the shared recommended-reply strip",
);
assert.ok(
  source.includes("import { useReplyRecommendation"),
  "the composer mounts the shared reply-recommendation hook for zero-wiring parity with Enhance",
);
assert.match(
  source,
  /event\.key === "Tab"[\s\S]*recommendation\.suggestion[\s\S]*!draft\.trim\(\)/,
  "Tab accepts a ready recommendation only into the empty composer (else it falls through to focus traversal)",
);
assert.match(
  source,
  /<ReplyRecommendationStrip/,
  "the composer renders the recommendation strip above the input",
);

// ── Thread auto-scroll must not fight the user ────────────────────────────────
// (cave-o8si) Follow-along uses the shared intent-release hook: scrolling up
// detaches, only returning to the true bottom re-attaches, and pins are
// rAF-coalesced. The old `< 48px` position re-stick — which yanked a reader
// pausing near the bottom — stays gone.
assert.match(
  thread,
  /const \[stuck, setStuck\] = useState\(true\);[\s\S]*const \[newResponseContent, setNewResponseContent\] = useState\(false\);[\s\S]*const \{ schedulePin, stick \} = useStickToBottom\(scrollRef, \{\s*onStickChange: setStuck,\s*\}\)/,
  "the thread observes the shared intent-release hook and owns one unseen-content boolean",
);
assert.doesNotMatch(
  source,
  /clientHeight < 48/,
  "the position-threshold re-stick stays gone",
);
assert.match(
  thread,
  /schedulePin\(\);\s*\}, \[messages\.length, latestAssistantSource, schedulePin\]\)/,
  "streamed tokens pin through the coalesced scheduler",
);
assert.match(
  thread,
  /lastUserMessageId[\s\S]*observedUserMessageIdRef[\s\S]*setNewResponseContent\(false\);[\s\S]*stick\(\);/,
  "a new user message or thread reset clears unseen content and re-engages following",
);
assert.match(
  thread,
  /message\.role === "assistant" && message\.local !== true[\s\S]*formatQuickChatAssistantMessage[\s\S]*latestAssistantSource[\s\S]*if \(stuck\) \{[\s\S]*setNewResponseContent\(false\);[\s\S]*if \(latestAssistantId !== null && \(turnChanged \|\| sourceChanged\)\) \{[\s\S]*setNewResponseContent\(true\);/,
  "only the latest non-local assistant projection creates unseen response content while released",
);
assert.match(
  thread,
  /className="quick-chat-new-response-content focus-ring"[\s\S]*setNewResponseContent\(false\);\s*stick\(\);[\s\S]*\{newResponseContent \? "New response content" : "Latest"\}/,
  "the released Quick Chat reader gets the shared focused response control",
);
{
  const hook = readFileSync(new URL("../lib/use-stick-to-bottom.ts", import.meta.url), "utf8");
  assert.match(hook, /observeScrollRelease\(el, stuckRef, \(\) => setStuck\(false\),/, "Quick Chat connects to the shared scroll observer");
  assert.match(hook, /e\.deltaY < 0 && followingRef\.current && scrollable\(\)\) release\(\)/, "wheel-up releases the pin while following");
  assert.match(hook, /clientHeight <= 4\) setStuck\(true\)/, "only the true bottom re-sticks");
  assert.match(hook, /cancelAnimationFrame\(pinFrameRef\.current\);[\s\S]{0,400}pinFrameRef\.current = null;/, "the rAF guard nulls on cancel (StrictMode wedge)");
}

// ── Copy affordance resets ────────────────────────────────────────────────────
assert.match(
  streamingResponse,
  /setTimeout\(\(\) => setCopied\(false\), 1_500\)/,
  "the copied ✓ hands the button back to copy after a beat (it used to stick forever)",
);

// ── Next-path suggestions — the agent trailer as tap-to-fill chips ────────────
// Familiar replies carry a parseable <coven:next-paths> trailer (see
// lib/next-paths.ts). The quick chat strips it from EVERY turn (streaming-safe:
// the half-open block hides too) and renders the suggestions as chips on the
// LATEST settled reply only — a compact tray can't afford stale chip rows.
assert.match(
  messageFormat,
  /import \{ extractNextPaths \} from "\.\/next-paths\.ts"/,
  "the quick-chat formatter parses the shared next-paths trailer format — no bespoke parser",
);
assert.match(
  messageFormat,
  /extractChatResultMarkers\(skillSplit\.visible,[\s\S]*extractNextPaths\(resultSplit\.visible\)/,
  "the formatter strips result and next-path trailers from familiar turns after protocol markers",
);
assert.match(
  thread,
  /isLastAssistant && !streaming && onSuggestion && suggestions\.length > 0/,
  "chips render only on the latest settled reply, and only when a composer can accept them",
);
assert.match(
  thread,
  /const suggestions = typedSuggestions[\s\S]*?\.filter\(\(path\) => path\.kind === "reply"\)[\s\S]*?\.map\(\(path\) => path\.prompt\);/,
  "quick chat filters typed task/action paths before it renders reply chips",
);
assert.doesNotMatch(
  thread,
  /typedSuggestions\.map\(/,
  "raw typed task/action paths never reach quick-chat rendering or the suggestion callback",
);
assert.match(
  thread,
  /className="quick-chat-next-path"[\s\S]*?onClick=\{\(\) => onSuggestion\(suggestion\)\}/,
  "clicking a reply-only chip fills the composer through the shared suggestion path (fill, not send)",
);
assert.match(
  thread,
  /aria-label="Suggested next steps"/,
  "the chip row is a labelled group",
);

// ── Enhance control matches the Send button's height language ────────────────
assert.match(
  source,
  /<EnhanceControl[\s\S]*?size="sm"/,
  "quick chat mounts the compact enhance control — same 26px height as its Send button",
);

// ── Attachments: drag-and-drop + paste, shared staging hook ──────────────────
// Same capture behavior as the home/chat composers (useAttachmentStaging): the
// composer footer is the drop target, the textarea takes paste-to-attach, and
// the send strips the chip-row-local id before handing files to the hook.
assert.ok(
  source.includes('import { useAttachmentStaging } from "@/lib/use-attachment-staging"'),
  "quick chat stages files through the shared hook — no bespoke drag state",
);
assert.match(
  source,
  /<footer[\s\S]*?\{\.\.\.dropHandlers\}/,
  "the composer footer is the drop target (counted enter/leave handlers)",
);
assert.match(source, /onPaste=\{handlePaste\}/, "the textarea accepts paste-to-attach (screenshots)");
assert.match(
  source,
  /dropActive \?[\s\S]*?quick-chat-dropzone/,
  "an active file drag shows the drop veil",
);
assert.match(
  source,
  /onSend\(attachments\.map\(\(\{ id: _id, \.\.\.attachment \}\) => attachment\), \(\) => \{\s*for \(const attachment of attachments\) removeAttachment\(attachment\.id\)/,
  "send strips local chip IDs and removes only accepted attachments after context validation",
);
assert.match(
  source,
  /const canSend = !attachmentsReading && Boolean\(draft\.trim\(\) \|\| attachments\.length > 0\)/,
  "attachment-only sends are allowed — files with no text still go",
);
assert.match(
  source,
  /aria-label="Attached files"[\s\S]*?attachmentIcon\(attachment\)/,
  "staged files render as a labelled chip group with type icons",
);
assert.match(
  source,
  /aria-label=\{`Remove \$\{attachment\.name\}`\}/,
  "each staged file is individually removable",
);
assert.match(
  thread,
  /message\.attachments\?\.length \?[\s\S]*?quick-chat-bubble__files/,
  "a sent user turn keeps its paperclip line in the bubble",
);

// ── Message queueing: sends during a stream park, then auto-send ─────────────
assert.match(
  source,
  /if \(!disabled && canDispatch\) send\(\);/,
  "Enter only dispatches launch-ready messages and still queues while a reply streams",
);
assert.match(
  source,
  /\{sending \? "Queue" : "Send"\}/,
  "the Send button relabels to Queue while a reply streams (and stays enabled)",
);
assert.doesNotMatch(
  source,
  /disabled=\{sending \|\| disabled \|\| !draft\.trim\(\)\}/,
  "the old sending-disables-Send guard stays gone — sending now queues",
);
assert.match(
  source,
  /aria-label="Queued messages"[\s\S]*?onRemoveQueued\(item\.id\)/,
  "queued messages render as a labelled chip list with per-item remove",
);
assert.match(
  source,
  /aria-label="Queued messages"[\s\S]*?onSteerQueued\?\.\(item\.id\)/,
  "queued messages can be steered with keyboard/select (Enter on the steer button)",
);

// ── The hook side of queueing + attachments (use-quick-chat) ─────────────────
{
  const hook = quickHook;
  assert.match(
    hook,
    /if \(activeSendRef\.current\) \{[\s\S]*?queuedRef\.current = \[\.\.\.queuedRef\.current, item\]/,
    "a send during an in-flight turn queues instead of silently dropping",
  );
  assert.match(
    hook,
    /if \(status === "done"\) \{[\s\S]*?sendTextRef\.current\(next\.text, next\.attachments \?\? \[\], \{/,
    "the queue drains only on NATURAL completion — Stop and failures park it",
  );
  assert.match(
    hook,
    /target\.error && !\(target\.familiarId && attachments\.length > 0\)/,
    "only the empty-prompt error is forgiven for attachment-only sends",
  );
  assert.match(
    hook,
    /stripPreviewOnlyAttachmentFieldsKeepingImages\(attachments\)/,
    "outgoing files are stripped to send shape — image payloads kept, previews dropped",
  );
  assert.match(
    hook,
    /loading: projectsLoading,[\s\S]*error: projectsError,[\s\S]*loadedSuccessfully: projectsLoadedSuccessfully,[\s\S]*enabled: Boolean\(selectedFamiliarId\),[\s\S]*familiarId: selectedFamiliarId/,
    "quick chat consumes successful, familiar-scoped project state and never falls back to an unscoped list",
  );
  assert.match(
    hook,
    /const projectLaunchReady =[\s\S]*projectsLoadedSuccessfully[\s\S]*!projectsLoading[\s\S]*!projectsError[\s\S]*selectedProject\?\.access/,
    "quick chat only becomes launch-ready for a fresh accessible project",
  );
  const sendTextIndex = hook.indexOf("const sendText = useCallback");
  const targetResolutionIndex = hook.indexOf(
    "const target = resolveQuickChatTarget(raw, familiars, selectedFamiliarId)",
    sendTextIndex,
  );
  const familiarSwitchIndex = hook.indexOf(
    "if (target.familiarId !== selectedFamiliarId && !activeSendRef.current)",
    sendTextIndex,
  );
  const launchGateIndex = hook.indexOf("if (!projectLaunchReady)", sendTextIndex);
  const queueIndex = hook.indexOf("if (activeSendRef.current)", sendTextIndex);
  assert.ok(launchGateIndex > sendTextIndex, "quick-chat send has a client launch guard");
  assert.ok(
    targetResolutionIndex < launchGateIndex && familiarSwitchIndex < launchGateIndex,
    "a leading @mention switches to the target familiar's project scope before launch readiness is checked",
  );
  assert.ok(launchGateIndex < queueIndex, "an invalid quick-chat send is rejected before queue or draft mutation");
  assert.match(
    hook,
    /target\.familiarId !== selectedFamiliarId && !activeSendRef\.current[\s\S]*setSelectedProjectRoot\(undefined\)[\s\S]*setDraft\(raw\)[\s\S]*Review the project/,
    "an @mention familiar switch clears the old project and preserves the draft before any launch",
  );
  assert.match(
    hook,
    /projectRoot: selectedProjectRoot,/,
    "quick chat forwards the selected project root to the chat bridge",
  );
  assert.match(
    hook,
    /queuedRef\.current = \[\];\s*\n\s*setQueued\(\[\]\);/,
    "newThread clears the parked queue with the rest of the thread",
  );
  assert.match(
    hook,
    /const steerQueued = useCallback\(\(id: string\) => \{[\s\S]*?void sendTextRef\.current\(next\.text, next\.attachments \?\? \[\], \{[\s\S]*?modelOverride: next\.modelOverride/,
    "steering a queued message reorders it (or immediately resumes it) through the normal send pipeline",
  );
  assert.match(
    hook,
    /void deliver\(target, resume, lastUserAttachmentsRef\.current, \{[\s\S]*?lastUserIntentRef\.current/,
    "regenerate re-sends the last user turn's files and model/control intent",
  );
  assert.match(
    hook,
    /void sendTextRef\.current\(next\.text, next\.attachments \?\? \[\], \{[\s\S]*?modelOverride: next\.modelOverride/,
    "steering a queued turn preserves its model/control intent",
  );
  assert.match(
    hook,
    /api\/chat\/model-state\?\$\{params\.toString\(\)\}/,
    "quick chat negotiates controls through the shared model-state endpoint",
  );
  assert.match(
    hook,
    /modelControlsRef\.current = \{\};[\s\S]*?setModelOverrideState\(id\)/,
    "a model mutation clears controls synchronously so a stale capability cannot reach the first send",
  );
  const stream = readFileSync(new URL("../lib/familiar-stream.ts", import.meta.url), "utf8");
  assert.match(
    stream,
    /\.\.\.\(opts\.attachments\?\.length \? \{ attachments: opts\.attachments \} : \{\}\)/,
    "streamFamiliarText forwards attachments to the chat bridge (native support)",
  );
  const runDetails = readFileSync(new URL("../lib/chat-run-details.ts", import.meta.url), "utf8");
  assert.match(runDetails, /"Requested model"[\s\S]*?"Forwarded model"[\s\S]*?"Applied"[\s\S]*?"Forwarded — not confirmed"/,
    "the shared builder carries requested, forwarded, and applied model/control outcomes");
  assert.match(
    thread,
    /<ResponseRunDetails metadata=\{message\.responseMetadata\} \/>/,
    "quick chat renders those outcomes through the shared Run details disclosure (#6034)",
  );
  assert.doesNotMatch(
    /hasRichBlocks:[\s\S]*?resultCount:/.exec(thread)?.[0] ?? "",
    /responseMetadataLines/,
    "routine response metadata cannot hide the empty-success fallback",
  );
}

// ── #6421: a held send explains itself ──────────────────────────────────────
{
  const quickChatCss = readFileSync(new URL("../styles/quick-chat.css", import.meta.url), "utf8");
  assert.match(
    quickHook,
    /projectLaunchMessage: string;[\s\S]*return \{[\s\S]*projectLaunchReady,\s*\n\s*projectLaunchMessage,/,
    "the hook exposes the launch reason it already writes to error on a refused send",
  );
  assert.match(
    source,
    /const sendBlockedReason =\s*canSend && !launchReady && !slashDraft && !disabled \? launchBlockedReason \|\| null : null;/,
    "the reason shows only when there is something to send, the gate holds it and it is not a local /command",
  );
  assert.match(
    source,
    /\{sendBlockedReason \? \(\s*\n\s*<p id=\{sendHintId\} className="quick-chat-send-hint">/,
    "the reason renders as visible text with a stable id",
  );
  assert.match(
    source,
    /aria-describedby=\{sendBlockedReason \? sendHintId : undefined\}\s*\n\s*placeholder=/,
    "the message field is described by the reason",
  );
  assert.match(
    source,
    /disabled=\{disabled \|\| !canDispatch\}\s*\n\s*aria-describedby=\{sendBlockedReason \? sendHintId : undefined\}/,
    "the disabled Send is described by the same reason",
  );
  assert.match(
    source,
    /if \(!disabled && canDispatch\) send\(\);\s*\n\s*else if \(sendBlockedReason\) announce\(sendBlockedReason\);/,
    "Enter on a held message announces the reason instead of doing nothing",
  );
  assert.match(
    source,
    /if \(sendBlockedReason && announcedBlockRef\.current !== sendBlockedReason\) \{\s*\n\s*announce\(sendBlockedReason\);/,
    "the reason is announced once when it appears, not on every keystroke",
  );
  assert.match(
    source,
    /const sendBlocked = sendBlockedReason !== null;\s*\n\s*useEffect\(\(\) => \{\s*\n\s*onSendBlockedChange\?\.\(sendBlocked\);\s*\n\s*\}, \[onSendBlockedChange, sendBlocked\]\);/,
    "the composer reports exactly the held state that renders the hint, so the project picker can follow it",
  );
  assert.match(
    source,
    /className=\{projectAttention \? "flex-1 quick-chat-select--attention" : "flex-1"\}\s*\n\s*ariaDescribedBy=\{projectAttention \? projectHintId : undefined\}/,
    "the project picker is marked and described while a draft waits on it",
  );
  assert.match(
    source,
    /ariaDescribedBy=\{projectAttention \? projectHintId : undefined\}\s*\n\s*triggerIcon="ph:folder"/,
    "the closed project trigger carries the folder glyph so it reads as the project field",
  );
  assert.doesNotMatch(
    source,
    /\{ value: "__none__", label: "Familiar workspace" \}/,
    "the picker has no synthetic workspace choice",
  );
  assert.match(
    primitives,
    /const glyph = selected\?\.icon \?\? triggerIcon;[\s\S]{0,200}selected\?\.leading \?\? \(glyph \?/,
    "an option's own glyph wins; the trigger glyph only fills a placeholder",
  );
  assert.match(
    primitives,
    /aria-describedby=\{ariaDescribedBy\}/,
    "QuickChatSelect forwards its description to the shared StandardSelect trigger",
  );
  assert.match(
    source,
    /import "@\/styles\/cave-composer\.css";[\s\S]{0,800}import "@\/styles\/quick-chat\.css";/,
    "Quick Chat's sheet is component-imported after the composer sheets it overrides",
  );
  assert.match(
    quickChatCss,
    /@media \(pointer: fine\) \{\s*\n\s*\.quick-chat-overlay__actions \.composer-enhance-control__segment \{\s*\n\s*height: revert-layer;\s*\n\s*min-width: revert-layer;/,
    "on a fine pointer the narrow tray keeps Enhance at Send's height instead of the phone touch target",
  );
  assert.match(
    quickChatCss,
    /\.quick-chat-meta-chip__value \{\s*\n\s*color: var\(--text-primary\);/,
    "a footer chip's value outranks its key in every palette",
  );
  assert.doesNotMatch(
    quickChatCss,
    /\.quick-chat-meta-chip__key \{[^}]*--text-muted/,
    "--text-muted is brighter than the chip's --text-secondary in Coven dark, so it would make the key outshine the value",
  );
}

// ── #6421: empty-state keyboard hints ───────────────────────────────────────
assert.doesNotMatch(
  thread,
  /Replies stream right here · @name to switch familiar · Enter to send/,
  "the run-on hint sentence that orphaned \"send\" is gone",
);
assert.match(
  thread,
  /\{ key: "@", action: "switch familiar" \},\s*\n\s*\{ key: "\/", action: "commands" \},\s*\n\s*\{ key: "Enter", action: "send" \},/,
  "the empty state names @, / and Enter as keycap hints",
);
assert.match(
  thread,
  /<kbd className="quick-chat-reco__kbd">\{key\}<\/kbd>/,
  "the keycaps reuse Quick Chat's existing kbd treatment",
);

console.log("quick-chat-controls.test.ts OK");
