// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  attachmentsLib,
  attachStagingHook,
  chatDebugStoreSource,
  emptyStateSource,
  globalsSrc,
  menusHookSource,
  sessionHeader,
  source,
  splitReasoning,
  styles,
  turnRow,
} from "./chat-view-polish-fixtures.ts";

assert.doesNotMatch(
  globalsSrc,
  /\.cave-code-page[\s\S]*?cave-composer|data-code-inline-toolbar|code-mode-toggle/,
  "Retired Code page and inline toolbar styling should stay removed",
);
assert.match(
  source,
  /<header className="cave-chat-linear-header reveal-scope"/,
  "Chat header uses the linear session header and is the reveal scope for its hover-quiet provenance (cave-xsq.3)",
);
// Slim header (cave-xsq.3): the settled provenance quiets to a reveal-on-hover
// cluster so a resting header reads as just the conversation title.
assert.match(
  source,
  /cave-chat-meta-line__provenance\$\{state === "complete" \? " reveal-on-hover" : ""\}/,
  "the static meta provenance reveals on hover once the turn has settled (visible inline while streaming)",
);

assert.match(
  turnRow,
  /cave-linear-turn[\s\S]*cave-linear-turn-content/,
  "Chat turns should use the dense linear transcript anatomy",
);

assert.match(
  source,
  /import \{ formatChatRecency, formatTimestamp, useDateTimePrefs \} from "@\/lib\/datetime-format"/,
  "Chat turn headers should use the shared chat recency formatter",
);

assert.match(
  turnRow,
  /formatChatRecency\(turn\.createdAt, dtPrefs\)[\s\S]*cave-linear-turn-content--with-avatar[\s\S]*<UserChatAvatar className="cave-linear-turn-avatar cave-linear-turn-avatar--human" \/>[\s\S]*cave-linear-turn-name[\s\S]*operatorDisplayName[\s\S]*cave-linear-turn-recency/,
  "User turns should render an avatar/name/recency header",
);
// #5954: Main Chat is one-to-one, so an "OP" badge on every user turn named
// nobody new. Group chat runs on its own surface.
assert.doesNotMatch(turnRow, /cave-linear-turn-badge--op/, "no OP badge in a one-to-one chat");
assert.doesNotMatch(styles, /cave-linear-turn-badge--op/, "its styling goes with it");
// The assistant's author line is the response's status row (#5954): name,
// "Completed in 3m 01s", time and the hover extras on one line, Copy on hover.
assert.match(
  turnRow,
  /<StreamingTurnResponse[\s\S]*?author=\{\{ name: authorName, meta: authorMeta \}\}[\s\S]*?copyReveal="hover"/,
  "Main Chat hands the author line to the response row",
);
assert.match(
  turnRow,
  /\{showEmptySuccessfulFallback \? \(\s*<div className=\{`cave-linear-turn-meta/,
  "the separate author row remains only for the empty-success fallback, which has no response row",
);
assert.match(
  styles,
  /\.cave-linear-turn--user \.cave-linear-turn-meta \{[\s\S]*justify-content: flex-start;/,
  "User turn author rows should align beside the avatar, not at the old right-aligned bubble edge",
);

assert.match(
  turnRow,
  /formatChatRecency\(turn\.createdAt, dtPrefs\)[\s\S]*const authorName = <span className="cave-linear-turn-name">\{familiar\.display_name\}<\/span>[\s\S]*cave-linear-turn-recency[\s\S]*cave-linear-turn-meta-extra[\s\S]*cave-linear-turn-crest[\s\S]*cave-linear-turn-avatar-btn[\s\S]*<FamiliarIcon familiar=\{familiar\} size=\{expanded \? "xl" : "md"\} \/>[\s\S]*author=\{\{ name: authorName, meta: authorMeta \}\}/,
  "Assistant turns render a compact circular avatar (chat-revamp 1b; grows when the inline card opens) + name + recency, with the crest/role/usage extras in a trailing reveal-on-hover cluster (cave-xsq.2), all on the response's one author line (#5954)",
);
// Lean meta (cave-xsq.2): the static extras collapse into a reveal-on-hover
// cluster so the default row is just name + time; the turn content is the
// reveal scope so hovering the message brings them back.
assert.match(
  turnRow,
  /cave-linear-turn-content[^"]*reveal-scope/,
  "the assistant turn content is the reveal scope for its meta extras",
);
assert.match(
  turnRow,
  /className="cave-linear-turn-meta-extra reveal-on-hover"/,
  "crest/role/usage/peek live in a trailing reveal-on-hover cluster (name + time stay visible)",
);

assert.match(
  source,
  /<div className="cave-composer-shell">/,
  "Composer should use the CSS-controlled shell so linear chat can run full width",
);

assert.doesNotMatch(
  source,
  /FamiliarSwitcher/,
  "Chat header should not duplicate the avatar rail's familiar switcher",
);

assert.doesNotMatch(
  source,
  /cave-linear-turn-index/,
  "Dead turn-index className should be deleted from TurnRow (CSS rule is already display:none)",
);

assert.match(
  turnRow,
  /\{turn\.role === "user" \? operatorDisplayName : "System"\}/,
  "User and system turns should identify the speaker in the avatar row header, using the operator profile name",
);

assert.doesNotMatch(
  source,
  /\{familiar\.model \?\? "—"\}/,
  "Composer dock model pill should be removed — header meta line carries the model",
);

// The composer keeps the prompt-oriented ghost fill but leaves submission to
// its high-contrast send button — no keyboard legend is rendered in the input.
assert.match(
  source,
  /: `Message \$\{familiar\.display_name\}…`/,
  "Composer placeholder should remain a concise familiar prompt in steady state",
);
assert.doesNotMatch(
  source,
  /↵ to send|⇥ to fill/,
  "Composer should rely on its send button, without inline keyboard legends",
);
assert.match(
  source,
  /busy\s*\? `Message \$\{familiar\.display_name\}, sent after this reply…`/,
  "Streaming explains that the composer now queues follow-ups ahead of the recommendation branch",
);

assert.match(
  source,
  /Worked for/,
  "settled reasoning shows a 'Worked for Xs' summary",
);
assert.doesNotMatch(
  source,
  /Ask for follow-up changes/,
  "retired Code surface composer copy should be removed",
);

assert.match(
  source,
  /PERMISSION_MODES|permissionMode/,
  "composer exposes the permission-mode (Access) control",
);
// Context, linked work, prompt-improvement, and response controls collapse into
// one grouped Tools surface while voice stays one click away and functional
// access control moves into Response options.
assert.match(
  source,
  /const composerActionsMenu = \(\s*<ComposerActionsMenu[\s\S]*attach=\{\{[\s\S]*triggerVariant="tools"[\s\S]*<div className="cave-composer-edge-actions">[\s\S]*className="cave-composer-control-row"[\s\S]*<ComposerContextMeter[\s\S]*className="cave-composer-submit-row"[\s\S]*aria-label="Voice call"/,
  "composer exposes grouped Tools at its edge and keeps only context plus direct send actions in the command rail",
);
assert.doesNotMatch(source, /className="cave-composer-mode-switch"/, "access mode is demoted into Response options");
const composerActionsMenuMatch = source.match(/<ComposerActionsMenu\b[\s\S]*?(?:\/>|<\/ComposerActionsMenu>)/);
assert.ok(composerActionsMenuMatch, "expected the ComposerActionsMenu JSX block in ChatView");
const composerActionsMenuBlock = composerActionsMenuMatch[0];
assert.match(
  composerActionsMenuBlock,
  /context=\{\{[\s\S]*linkedWork=\{\{[\s\S]*improve=\{\{[\s\S]*response=\{\{/,
  "the grouped menu receives Context, Linked Work, Improve, and Response contracts in visual order",
);
// Context controls are constructed once and rendered in exactly ONE place:
// the composer footer band, for new and active chats alike (cave-zfmqm). The
// session header is a title and its verbs now, so the adaptive header/footer
// split is gone — gating the footer on inlineComposer again would strand an
// active chat with no way to change project or model.
assert.match(
  source,
  /const chatContextControls = \([\s\S]{0,50}\n\s*<ComposerContextChips/,
  "chatContextControls is the single ComposerContextChips construction",
);
assert.match(
  source,
  /cave-composer-footer-band__cluster[\s\S]{0,200}\{chatContextControls\}/,
  "the composer footer band carries chatContextControls for new and active chats alike (cave-zfmqm)",
);
assert.doesNotMatch(
  source,
  /inlineComposer[\s\S]{0,200}cave-composer-footer-band__cluster[\s\S]{0,200}\{chatContextControls\}/,
  "footer placement is no longer gated on inlineComposer — the header strip moved the controls home",
);
assert.doesNotMatch(
  source,
  /aria-label="Prompt snippets"/,
  "the standalone Prompt-snippets utility button is gone (folded into Chat options)",
);
assert.match(
  composerActionsMenuBlock,
  /improve=\{\{[\s\S]*promptSnippets:\s*\{[\s\S]*onSelect:\s*\(\) => setPromptSnippetsOpen\(true\)[\s\S]*enhance:\s*\{[\s\S]*onEnhance:\s*promptEnhance\.enhance/,
  "Chat options keeps Prompt snippets and prompt enhancement reachable through Improve",
);
assert.match(
  source,
  /const composerResponseSections:[\s\S]*label:\s*`Model · \$\{inventoryProvenanceLabel\([\s\S]*\.\.\.modelCapabilities\.map\(\(capability\) => \(\{[\s\S]*Prompt guidance[\s\S]*<ComposerActionsMenu[\s\S]*response=\{\{[\s\S]*hostValue:\s*composerHostValue[\s\S]*sections:\s*composerResponseSections/,
  "the grouped Response section carries Model and selected-model capability controls while Access remains direct",
);
assert.doesNotMatch(source, /<ComposerPlusMenu/, "legacy plus-menu composition should be gone");
// "Both" reconciliation updated: context chips still construct exactly once.
assert.equal(
  source.match(/<ComposerContextChips/g)?.length,
  1,
  "the context chips construct exactly once — as chatContextControls",
);
assert.doesNotMatch(source, /<ComposerOptionsMenu/, "legacy options-menu composition should be gone");
assert.doesNotMatch(
  source,
  /cave-composer-settings-row/,
  "the inline settings-row of control pills is gone (collapsed into Chat options)",
);
assert.match(
  source,
  /<div className="cave-composer-submit-row">[\s\S]*aria-label=\{planSelected \? "Draft plan" : "Send message"\}/,
  "the mode-aware Send owns the submit row (enhance moved into Chat options)",
);
assert.match(
  composerActionsMenuBlock,
  /enhance:\s*\{[\s\S]*onEnhance:\s*promptEnhance\.enhance/,
  "enhance rides the grouped menu's Improve section",
);
assert.doesNotMatch(
  source,
  /<span className="hidden sm:inline">Enhance<\/span>/,
  "Enhance prompt action should not render visible text in the chat composer",
);
assert.match(
  styles,
  /\.cave-composer-control-row\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;/,
  "composer footer lays out live context and submit controls in one compact command rail",
);
// The extracted response section renders each control inline (no nested
// popover) and keeps the connect-host dialog available to the grouped surface.
const optionsMenu = readFileSync(new URL("./composer-options-menu.tsx", import.meta.url), "utf8");
assert.match(optionsMenu, /<SegmentedRadioGroup\s+aria-label=\{label\}\s+value=\{value\}\s+options=\{visibleOptions\}\s+onValueChange=\{onChange\}/, "each control is an inline radiogroup");
assert.match(optionsMenu, /ComposerHostChoices/, "host renders inline via the shared choices (no nested popover)");
const actionsMenu = readFileSync(new URL("./composer-actions-menu.tsx", import.meta.url), "utf8");
assert.match(actionsMenu, /<\/Popover>[\s\S]*?<ConnectHostDialog/, "connect-host dialog is rendered as a popover sibling");
// The chip internals moved to the shared module — pin them there.
const hostChip = readFileSync(new URL("./composer-host-chip.tsx", import.meta.url), "utf8");
assert.match(
  hostChip,
  /cave-host-status--\$\{optionStatus\}/,
  "host rows carry live status dots (popover, not a native select)",
);
assert.match(
  hostChip,
  /Connect new host/,
  "the host chip offers the connect-new-host flow",
);
assert.match(
  source,
  /\(controlsOverride\?\.runtimeHost \?\? runtimeHost\)/,
  "an explicit host pick (or the home composer's initial pick) rides the send body; auto stays absent",
);
assert.match(
  source,
  /ph:phone/,
  "desktop composer has a voice-call button",
);
// Voice new-chat (spec: docs/superpowers/specs/2026-07-18-voice-new-chat-design.md):
// the call button now renders unconditionally, even pre-session — clicking
// it before a session exists mints the conversation first
// (startVoiceConversation) instead of the button being hidden until the
// first send creates one. Full wiring (openVoiceCall, the pre-session mint,
// the target-session-scoped nonce re-entry) is pinned in voice-new-chat.test.ts.
assert.doesNotMatch(
  source,
  /\{sessionId \? \([\s\S]{0,400}aria-label="Voice call"/,
  "the voice call button is no longer gated behind a sessionId check",
);
assert.doesNotMatch(
  source,
  /aria-label="Voice call"[\s\S]{0,200}disabled=\{!sessionId\}/,
  "the voice call button must not be a permanently disabled affordance on the zero-turn landing",
);

assert.match(
  source,
  /const activeSlashOptionRef = useRef<HTMLButtonElement \| null>\(null\)/,
  "Slash menu should keep a ref to the active option so keyboard navigation can keep it visible",
);
assert.match(
  source,
  /activeSlashOptionRef\.current\?\.scrollIntoView\(\{ block: "nearest" \}\)/,
  "Arrow-key slash navigation should scroll the active option into the visible menu viewport",
);
assert.match(
  source,
  /function (?:renderPickerOption|ChatPickerOption)[\s\S]*?role="option"[\s\S]*?aria-selected=\{active\}[\s\S]*?ref=\{active \? (?:activeRef|optionRef) : null\}/,
  "Only the active slash command row should receive the scroll target ref",
);

const splitFn = splitReasoning;
assert.match(
  splitFn,
  /DEBUG_PREFIX_RE/,
  "splitReasoning should reference the debug-prefix filter regex",
);

const DEBUG_PREFIX_RE = /^\[[a-z][\w-]*(?:\/[\w-]+)+\][^\n]*\n?/gim;
assert.equal(
  "[model-fallback/decision] model fallback decision: decision=candidate_succeeded\nreal content".replace(DEBUG_PREFIX_RE, ""),
  "real content",
  "Debug-prefix filter should strip [model-fallback/decision] lines but keep real content",
);
assert.equal(
  "see [link] for details".replace(DEBUG_PREFIX_RE, ""),
  "see [link] for details",
  "Debug-prefix filter should leave inline brackets alone (only line-anchored matches strip)",
);
assert.equal(
  "[docs](https://example.com) is the place".replace(DEBUG_PREFIX_RE, ""),
  "[docs](https://example.com) is the place",
  "Debug-prefix filter should not eat line-leading markdown links (requires a /segment)",
);

assert.doesNotMatch(
  source,
  /cave-chat-linear-header-identity/,
  "Daemon ready/offline chip should be removed — sidebar presence covers it; mobile keeps its own pill",
);
assert.doesNotMatch(
  source,
  /<ChatLifecycleStatus\b/,
  "ChatLifecycleStatus bar should be folded into the header meta line",
);

assert.doesNotMatch(
  source,
  /cave-chat-back-button/,
  "the in-chat back-to-chats control is removed",
);

// cave-7gr08: find is a band under the title row now, so the cluster carries
// only its trigger — still ahead of the overflow menu, same reading order.
assert.match(
  source,
  /<div className="cave-chat-session-actions">[\s\S]*aria-label="Find in conversation"[\s\S]*<SessionOverflowMenu/,
  "Open chat header actions keep the find trigger ahead of the overflow menu",
);
// cave-zolo: the header cluster carries direct Voice/Archive buttons; the
// kebab holds secondary tools (phone handoff, project, thinking, reflect,
// debug) and, since #5953, Delete in its own danger section — all sourced from
// the pure menu model.
assert.match(
  source,
  /<VoiceCallButton[\s\S]*<ArchiveChatButton[\s\S]*aria-label="Find in conversation"[\s\S]*<SessionOverflowMenu/,
  "Direct session actions (voice, archive) render beside the find trigger and the kebab",
);
// #5953: one title row. The run stats and the run summary ride between
// the identity and the actions instead of stacking as two bands under it.
assert.match(
  source,
  /<div className="cave-chat-header-row">\s*<MetaLine[\s\S]*?<div className="cave-chat-header-status">[\s\S]*?<ChatSessionContextRow[\s\S]*?<RunActivityStrip[\s\S]*?<\/div>\s*<\/MetaLine>\s*<div className="cave-chat-session-actions">/,
  "the title row reads identity · run status · actions",
);
assert.equal(source.match(/<ChatSessionContextRow\b/g)?.length, 1, "the stats render once, on the title row");
// #6201 follow-up: metadata and activity share the second identity row.
assert.match(
  styles,
  /\.cave-chat-header-row\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns: auto minmax\(0, 1fr\) auto;/,
  "the title and action cluster share a grid instead of independently wrapping",
);
assert.match(
  styles,
  /\.cave-chat-header-status \{[^}]*flex: 0 1 auto;[^}]*max-width: 60%;[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/,
  "activity shares the metadata row while every metric remains reachable",
);
assert.match(
  styles,
  /\.cave-chat-header-row \.cave-chat-meta-line__meta \{[^}]*white-space: nowrap;[^}]*overflow-x: auto;/,
  "long runtime details scroll within their single metadata row",
);
assert.match(
  source,
  /className="cave-chat-meta-line__meta focus-ring-inset"[^>]*tabIndex=\{0\}/,
  "the metadata scroll region is keyboard reachable with a visible focus ring",
);
assert.match(
  styles,
  /\.cave-chat-header-avatar \{[^}]*height: calc\(var\(--space-6\) \+ var\(--space-5\)\);[^}]*border-radius: var\(--radius-control\);/,
  "the familiar fills two rows with control-radius corners",
);
// The runtime's unreported identity reads as ONE muted marker (#5953) that
// names what is missing instead of a bare "unverified" (#7104).
const metaLine = source.slice(source.indexOf("function MetaLine("), source.indexOf("\n}\n", source.indexOf("function MetaLine(")));
assert.doesNotMatch(metaLine, /not reported|>unverified</, "the marker's words come from one helper, never spelled out here");
// #5954: the branch has one home, the status bar; the header identity no
// longer repeats it.
assert.doesNotMatch(metaLine, /cave-chat-meta-line__branch|useChangesSummary/, "the header identity carries no branch");
assert.match(
  metaLine,
  /className="cave-chat-meta-line__unverified" title=\{identityGapSentence\(identityGaps\)\}>\{identityGapLabel\(identityGaps\)\}</,
  "missing identity collapses into one marker that says which, with the full sentence on hover",
);
assert.doesNotMatch(
  source.slice(source.indexOf("function metaLineSegments("), source.indexOf("\n}\n", source.indexOf("function metaLineSegments("))),
  /not reported/,
  "the streaming meta segments use the same marker",
);
assert.match(
  sessionHeader,
  /import \{ archiveAction, sessionMenuSections, voiceAction[\s\S]*?\} from "@\/lib\/chat-session-menu-model"/,
  "Header actions derive their items/states from the pure chat-session-menu-model",
);

assert.match(
  styles,
  /\.cave-chat-linear-header\s*\{[\s\S]*min-height:\s*52px;[\s\S]*padding-block:\s*var\(--space-1\);[\s\S]*padding-inline:\s*max\(var\(--space-4\), calc\(\(100% - var\(--cave-chat-measure\)\) \/ 2\)\);/,
  "Open chat header is the 52px identity band (chat-revamp 1b), inset to the reading column with a 16px floor (#5950)",
);
// Chat-revamp 1b: the header closes with a fade-ended divider (transparent →
// hairline 48px from each end), not a full-width hard border.
assert.match(
  styles,
  /\.cave-chat-linear-header::after\s*\{[\s\S]*var\(--border-hairline\) 48px,[\s\S]*var\(--border-hairline\) calc\(100% - 48px\),[\s\S]*transparent\s*\)/,
  "Chat header bottom edge is the fade-ended divider",
);
assert.doesNotMatch(
  styles.match(/\.cave-chat-linear-header\s*\{[^}]*\}/)?.[0] ?? "",
  /border-bottom/,
  "Chat header no longer draws a full-width hard bottom border",
);

// The standalone header icon buttons (thinking/debug/reflect/delete) are gone —
// their chrome went with them; the kebab and find affordance are the only
// always-visible session actions.
assert.doesNotMatch(
  styles,
  /\.cave-chat-icon-button/,
  "Dead standalone icon-button chrome is removed with the buttons",
);

// Session actions remain discoverable without hover; delete still confirms.
assert.match(
  sessionHeader,
  /className="focus-ring cave-chat-actions-kebab"/,
  "The overflow kebab stays visible",
);
assert.doesNotMatch(
  sessionHeader,
  /cave-chat-delete-btn/,
  "Delete moved into the overflow menu; no direct trash button remains (#5953)",
);
assert.match(
  sessionHeader,
  /className="focus-ring voice-call-button"/,
  "The direct voice button stays visible without hover",
);
assert.doesNotMatch(
  styles,
  /\.focus-ring:not\(\.cave-chat-actions-kebab\)/,
  "The bespoke cluster hide rule is gone — its :not() chain outranked every reveal rule",
);
assert.doesNotMatch(sessionHeader, /reveal-on-hover/, "session controls never depend on pointer hover");
// "No plan limits" is never a chip. Without limits the chip states the
// month's real usage, and with nothing used there is no chip (#6734 C1).
{
  const plan = readFileSync(new URL("../lib/chat-usage-plan.ts", import.meta.url), "utf8");
  const chip = readFileSync(new URL("./chat-usage-chip.tsx", import.meta.url), "utf8");
  const label = plan.match(/export function usagePlanChipLabel[\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(
    label,
    /availability === "unconfigured"\) \{[\s\S]*?tok this month[\s\S]*?return null;\s*\}/,
    "Without limits the chip shows only real usage, never 'No plan limits'",
  );
  assert.match(chip, /const label = usagePlanChipLabel\(usagePlan\);\s*if \(!usagePlan \|\| !label\) return null;/, "UsagePlanChip renders nothing when there is no label");
}
assert.match(
  source,
  /function responseModelLabel\(model: string\): string \{\s*return model;/,
  "Header keeps the exact model id, including provider and release",
);
assert.match(
  source,
  /<MetaLine\b/,
  "ChatView header should render the new MetaLine component",
);
assert.match(
  source,
  /shouldKeepLiveNewChatState\(\{[\s\S]*sessionId[\s\S]*currentSessionId: currentSessionRef\.current[\s\S]*turnCount: turnsRef\.current\.length[\s\S]*\}\)/,
  "Promoting a live new chat to its daemon session id should not reload missing history over the fresh transcript",
);
assert.match(
  source,
  /const liveSessionIdRef = useRef<string \| null>\(null\)/,
  "ChatView should synchronously track the session id that owns the live in-flight transcript",
);
assert.match(
  source,
  /function shouldKeepLiveNewChatState\(\{[\s\S]*liveSessionId[\s\S]*turnCount[\s\S]*liveSessionId === sessionId/,
  "Live new-chat preservation should not depend only on committed turn state",
);
// Saved-history races execute in chat/history-load.test.ts. This surface's
// adoption and live-ref binding execute in chat-transcript-load.test.ts.
assert.match(
  source,
  /case "session":[\s\S]*liveSessionIdRef\.current = ev\.sessionId[\s\S]*currentSessionRef\.current = ev\.sessionId/,
  "Session promotion events should bind the live transcript to the daemon session before parent rerender",
);
assert.match(
  source,
  /(?:consumeChatSse\(res\.body, applyStreamEvent\)[\s\S]*\/api\/chat\/stream\?runId=\$\{encodeURIComponent\(runId\)\}&cursor=\$\{cursor\}|consumeSseCatchingNonAbort\(\s*res\.body,\s*applyStreamEvent[\s\S]*fetchRecoverySseCatchingNonAbort\()/,
  "A chat stream that ends without done reattaches through the buffered stream endpoint",
);
assert.match(
  source,
  /\/api\/chat\/stream\?runId=\$\{encodeURIComponent\(runId\)\}&cursor=\$\{cursor\}/,
  "Recovery reattach helper targets the buffered stream endpoint with runId and cursor",
);

const initialStreamSection =
  source.match(/let initialStreamError = "Initial stream ended before completion";[\s\S]*?let recoveryError: string \| null = null;/)?.[0] ?? "";
const consumeHelperSection =
  source.match(/async function consumeSseCatchingNonAbort[\s\S]*?\n\}/)?.[0] ?? "";
assert.match(
  `${consumeHelperSection}\n${initialStreamSection}`,
  /if \((?:controller\.)?signal\.aborted\) (?:throw error;|return \{ ok: false, aborted: true, error \};)/,
  "An aborted initial consumeChatSse read must propagate the original error",
);
assert.match(
  `${consumeHelperSection}\n${initialStreamSection}`,
  /conciseStreamError\(error, (?:"Initial stream failed"|fallbackError)\)[\s\S]*?initialStreamError = (?:conciseStreamError\(error, "Initial stream failed"\)|initialOutcome\.message);/,
  "A non-aborted initial consumeChatSse failure should store the concise initialStreamError",
);

const recoverySection =
  source.match(/let recoveryError: string \| null = null;[\s\S]*?if \(sawDone\) \{/)?.[0] ?? "";
const recoveryHelperSection =
  source.match(/async function fetchRecoverySseCatchingNonAbort[\s\S]*?\n\}/)?.[0] ?? "";
assert.equal(
  (recoverySection.match(/publishStreamHealth\(\{\s*type: "resume"/g) ?? []).length,
  1,
  "Resume health should publish exactly once",
);
const resumeDispatchIndex = recoverySection.indexOf('type: "resume"');
const recoveryFetchIndex =
  recoverySection.indexOf("/api/chat/stream?runId=") !== -1
    ? recoverySection.indexOf("/api/chat/stream?runId=")
    : recoverySection.indexOf("fetchRecoverySseCatchingNonAbort(");
assert.ok(
  resumeDispatchIndex !== -1 && recoveryFetchIndex !== -1 && resumeDispatchIndex < recoveryFetchIndex,
  "Resume dispatch must appear before the recovery fetch",
);
assert.match(
  `${recoveryHelperSection}\n${recoverySection}`,
  /recoveryError(?:\s*=|:)\s*recovery\.ok\s*\?\s*"Recovery stream unavailable \(missing response body\)"\s*:\s*`Recovery stream unavailable \(HTTP \$\{recovery\.status\}\)`,?/,
  "Recovery errors should preserve the exact concise wording for missing bodies and non-OK responses",
);

assert.match(
  source,
  /useReducer\(\s*chatStreamHealthReducer,\s*EMPTY_CHAT_STREAM_CLIENT_HEALTH,\s*\)/,
  "Each ChatView owns its stream-health state instead of reading a global last-writer snapshot",
);
assert.match(
  source,
  /const streamHealthRef = useRef\(EMPTY_CHAT_STREAM_CLIENT_HEALTH\);[\s\S]*?streamHealthRef\.current = next;[\s\S]*?dispatchStreamHealth\(action\)/,
  "A mutable stream-health ref should advance synchronously with every reducer action",
);
assert.match(
  source,
  /const runId = crypto\.randomUUID\(\);[\s\S]*?currentStreamHealthRunIdRef\.current = runId;[\s\S]*?applyStreamHealthAction\(\{\s*type: "connect",\s*runId,\s*at: new Date\(\)\.toISOString\(\),?\s*\}\)/,
  "A send claims stream-health ownership before starting its client-health record",
);

const streamHealthPublisher =
  source.match(/const publishStreamHealth = \([\s\S]*?\n    \};/)?.[0] ?? "";
assert.match(
  streamHealthPublisher,
  /currentStreamHealthRunIdRef\.current !== runId/,
  "Only the currently displayed run may publish stream health",
);
assert.match(
  streamHealthPublisher,
  /const displayedSessionId = currentSessionRef\.current;[\s\S]*?displayedSessionId === liveGeneration\.sessionId[\s\S]*?liveGeneration\.sessionId == null[\s\S]*?displayedSessionId === liveGeneration\.originSessionId/,
  "Health publishing verifies that the generation still owns the displayed thread",
);
assert.match(
  streamHealthPublisher,
  /applyStreamHealthAction\(\{\s*type: "hydrate",\s*health: generationStreamHealth/,
  "Owned stream-health actions reach the per-pane reducer",
);

const sendStreamHealthSection =
  source.match(/const runId = crypto\.randomUUID\(\);[\s\S]*?(?:\n    \} finally \{|\n    \}\),\s*\n\s*\(\) => \{)/)?.[0] ?? "";
assert.equal(
  (sendStreamHealthSection.match(/applyStreamHealthAction\(\{\s*type: "connect"/g) ?? []).length,
  1,
  "Only connect dispatches directly; later run actions must pass ownership checks",
);

const pendingHealthSection =
  source.match(/let pendingStreamHealthEvent:[\s\S]*?const chunkCoalescer = createChunkCoalescer\(\{[\s\S]*?\n    \}\);/)?.[0] ?? "";
assert.match(
  pendingHealthSection,
  /const flushPendingStreamHealthEvent = \(\) => \{[\s\S]*?publishStreamHealth\(\{\s*type: "event",[\s\S]*?cursor: latest\.cursor,[\s\S]*?at: latest\.at/,
  "The latest valid event cursor is published by a coalesced flush helper",
);
assert.match(
  pendingHealthSection,
  /apply: \(text\) => \{\s*if \(accessGuard\.revoked\(\)\) return;\s*flushPendingStreamHealthEvent\(\);\s*applyAssistantChunk\(text, assistantId, liveGeneration\);\s*\}/,
  "Revocation fences the shared health cursor and assistant chunk coalescer cadence",
);

const applyStreamEventSection =
  source.match(/const applyStreamEvent = \(ev: StreamEvent, eventCursor: number \| null\) => \{[\s\S]*?\n      \};/)?.[0] ?? "";
assert.match(
  applyStreamEventSection,
  /if \(eventCursor != null\) \{[\s\S]*?cursor = Math\.max\(cursor, eventCursor\);[\s\S]*?pendingStreamHealthEvent = \{ cursor, at: new Date\(\)\.toISOString\(\) \};/,
  "Valid SSE cursors are recorded locally instead of dispatching React state per token",
);
assert.doesNotMatch(
  applyStreamEventSection,
  /dispatchStreamHealth|type: "event"/,
  "The per-event hot path must not dispatch stream-health React state",
);
assert.match(
  applyStreamEventSection,
  /if \(ev\.kind === "done"\) \{[\s\S]*?sawDone = true;[\s\S]*?streamFailed = Boolean\(ev\.isError\);[\s\S]*?if \(ev\.kind === "assistant_chunk"\)/,
  "A parsed done event is observed immediately before any later reader failure",
);
assert.match(
  applyStreamEventSection,
  /else \{[\s\S]{0,300}?chunkCoalescer\.flush\(\);\s*flushPendingStreamHealthEvent\(\);[\s\S]*?handleEvent\(ev, assistantId, request, liveGeneration\);/,
  "Non-chunk events publish the latest health cursor before lifecycle handling",
);
assert.match(
  source,
  /sawDone = sawDone \|\| initial(?:Outcome)?\.sawDone;[\s\S]*?sawDone = sawDone \|\| (?:resumed|recoveryOutcome)\.sawDone;/,
  "Reader results cannot downgrade a done event already observed by the callback",
);
assert.match(
  recoverySection,
  /flushStreamUpdates\(\);[\s\S]*?publishStreamHealth\(\{\s*type: "resume",[\s\S]{0,180}?error: initialStreamError/,
  "A recovery attempt records the initial transport error in stream health",
);
assert.match(
  source,
  /ev\.kind === "progress" && ev\.id === "resume-gap"\) \{[\s\S]{0,180}?needsTranscriptResync = true;[\s\S]{0,180}?publishStreamHealth\(\{\s*type: "gap"/,
  "An evicted replay gap must record health degradation and rehydrate the persisted transcript",
);
assert.match(
  source,
  /flushStreamUpdates\(\);\s*if \(sawDone\) \{[\s\S]{0,180}?publishStreamHealth\(\{\s*type: "settle"[\s\S]{0,240}?else if \(!controller\.signal\.aborted\) \{[\s\S]{0,700}?needsTranscriptResync = true;[\s\S]{0,240}?publishStreamHealth\(\{\s*type: "degrade"/,
  "A completed stream settles health while an incomplete non-aborted stream degrades and resyncs",
);
assert.match(
  source,
  /flushStreamUpdates\(\);\s*if \(\(err as Error\)\?\.name === "AbortError" && sawDone\) \{[\s\S]*?\} else if \(\(err as Error\)\?\.name === "AbortError"\) \{[\s\S]{0,180}?publishStreamHealth\(\{\s*type: "stop"/,
  "An intentional AbortError records a stopped stream",
);
assert.match(
  source,
  /let sawDone = false;[\s\S]*?(?:\n    try \{[\s\S]*?\} catch \(err\) \{|\n    await runWithFinally\([\s\S]*?\}, \(err\) => \{)[\s\S]*?if \(\(err as Error\)\?\.name === "AbortError" && sawDone\) \{[\s\S]*?type: "settle"[\s\S]*?\} else if \(\(err as Error\)\?\.name === "AbortError"\) \{[\s\S]*?type: "stop"[\s\S]*?\? settleStoppedTurn\(t\)/,
  "A parsed done event must settle instead of being overwritten by a later AbortError, while a pre-done abort remains cancelled",
);
assert.match(source, /function settleStoppedTurn\(turn: Turn\): Turn \{\s*return \{[^}]*?lifecycle: "cancelled"/, "a stopped turn is cancelled, not failed");

const earlyHttpFailureSection =
  source.match(/const message = await chatBridgeFailureMessage\(res\);[\s\S]*?\n        return;\n      \}/)?.[0] ?? "";
assert.match(
  earlyHttpFailureSection,
  /error: conciseStreamError\(surfacedMessage, "Chat bridge request failed"\)/,
  "Dynamic HTTP response text is bounded before stream health stores it",
);
const outerSendCatch =
  source.match(/(?:\} catch \(err\) \{|\}, \(err\) => \{)\n      if \(accessGuard\.revoked\(\)\) return;\n      \/\/ Apply any buffered streamed text FIRST[\s\S]*?(?:\n    \} finally \{|\n    \}\),\s*\n\s*\(\) => \{)/)?.[0] ?? "";
assert.match(
  outerSendCatch,
  /const message = conciseStreamError\(err, "send failed"\);[\s\S]*?error: message/,
  "The outer send failure is bounded before stream health stores it",
);

const navigationHealthSection =
  source.match(/const streamHealthSessionRef = useRef\(sessionId\);[\s\S]*?\}, \[sessionId\]\);/)?.[0] ?? "";
assert.match(
  navigationHealthSection,
  /previousSessionId == null[\s\S]*?sessionId != null[\s\S]*?liveSessionIdRef\.current === sessionId[\s\S]*?currentSessionRef\.current === sessionId/,
  "Null-to-assigned health preservation requires the exact promoted live session identity",
);
assert.doesNotMatch(
  navigationHealthSection,
  /streamHealth\.phase/,
  "Session promotion identity must not be inferred from a generic active phase",
);
assert.match(
  navigationHealthSection,
  /currentStreamHealthRunIdRef\.current = null;[\s\S]*?applyStreamHealthAction\(\{ type: "reset" \}\)/,
  "Actual navigation retires the current health run before resetting its state",
);
assert.match(
  source,
  /function adoptLiveGenerationMetadata\([\s\S]*?currentStreamHealthRunIdRef\.current = live\.runId \?\? live\.streamHealth\?\.runId \?\? null;[\s\S]*?applyStreamHealthAction\(\{ type: "hydrate", health: restoredHealth \}\);[\s\S]*?stopKeysRef\.current = \{[\s\S]*?runId: currentStreamHealthRunIdRef\.current,[\s\S]*?sessionId: targetSessionId/,
  "Adoption should restore run ownership, reducer health, and run-keyed stop/debug lookup state",
);
assert.match(
  source,
  /subscribeLiveChatGeneration\(sessionId, \(live\) => \{[\s\S]*?const latest = readLiveChatGeneration\(sessionId\);[\s\S]*?if \(!live && latest\) return;[\s\S]*?if \(live && latest && latest !== live\) return;[\s\S]*?currentStreamHealthRunIdRef\.current !== notificationRunId[\s\S]*?return;/,
  "Queued older snapshots and stale settle notifications must not steal ownership from a newer run",
);
assert.match(
  source,
  /recordLiveChatGeneration\(\{\s*sessionId: liveGeneration\.sessionId,[\s\S]*?runId,[\s\S]*?streamHealth: generationStreamHealth/,
  "Existing-session sends should persist run ID and current health in their initial live snapshot",
);
assert.match(
  source,
  /case "session":[\s\S]*?persistLiveTurns\([\s\S]*?runId: liveGeneration\.runId,[\s\S]*?streamHealth: liveGeneration\.streamHealth\(\)/,
  "Brand-new chats should persist run-keyed health when the session event creates the registry snapshot",
);
assert.match(
  source,
  /clearLiveChatGenerationAliases\(liveGeneration\.sessionAliases, runId\)/,
  "A settling older run clears all of its aliases without clearing a newer run's registry snapshot",
);

assert.match(
  source,
  /(?:import \{ DebugPane \} from "@\/components\/debug-pane"|import\("@\/components\/debug-pane"\)\.then\(\(m\) => m\.DebugPane\))/,
  "ChatView imports the real DebugPane once its props accept stream health",
);
assert.doesNotMatch(
  source,
  /DebugPaneBase|function DebugPane\(/,
  "The temporary local forwarding wrapper must be removed",
);
assert.doesNotMatch(
  source,
  /type ChatDebugSnapshot/,
  "The wrapper-only debug snapshot prop type should leave ChatView after direct DebugPane integration",
);
assert.match(
  source,
  /<DebugPane[\s\S]{0,300}?streamHealth=\{streamHealth\}/,
  "The owning ChatView passes its own stream health directly to DebugPane",
);
const debugPublishCall = source.match(/publishChatDebugState\(debugToken, \{[\s\S]*?\}\);/)?.[0] ?? "";
assert.match(
  debugPublishCall,
  /publishChatDebugState\(debugToken, \{\s*sessionId,\s*session: session \?\? null,\s*familiar,\s*turns\s*\}\);/,
  "The shared debug snapshot should stay limited to session, familiar, and turns",
);
assert.doesNotMatch(
  debugPublishCall,
  /streamHealth/,
  "The shared debug snapshot must not carry streamHealth",
);
const chatDebugSnapshotType = chatDebugStoreSource.match(/export type ChatDebugSnapshot = \{[\s\S]*?\n\};/)?.[0] ?? "";
assert.doesNotMatch(
  chatDebugSnapshotType,
  /streamHealth/,
  "ChatDebugSnapshot should not define streamHealth",
);
assert.match(
  composerActionsMenuBlock,
  /linkedWork=\{\{[\s\S]*linkedContext,[\s\S]*onOpenTask,[\s\S]*sessionId,[\s\S]*onLinkedContextChange:\s*setLinkedContext/,
  "ChatView should route task and GitHub linked context through the grouped menu",
);
assert.match(
  composerActionsMenuBlock,
  /handoff:\s*\{ turns: activePath, familiarId: familiar\.id \?\? null, projectId: projectIdDraft \},[\s\S]*sessionSettled:/,
  "Linked Work keeps the active-path handoff and settled-session gate",
);
// "Both" reconciliation (2026-07-21): the linked-context chip strip returned
// with the footer band (shared controller with the menu's Linked Work group)
// — it mounts exactly once, in the band, never in the header.
assert.equal(
  source.match(/<LinkedContextRow\b/g)?.length,
  1,
  "the linked-context strip mounts exactly once — in the footer band",
);
assert.match(
  source,
  /className="cave-composer-footer-band">[\s\S]*?\{linkedContextRow\}/,
  "the footer band carries the linked-context strip beside the context pill",
);
assert.doesNotMatch(
  source,
  /hasLinkedChips/,
  "The header no longer hosts the linked-context row (no chip-count gating)",
);

assert.doesNotMatch(
  turnRow,
  /\{toolCount\} tool\{toolCount === 1 \? "" : "s"\}/,
  "Turn meta should drop the tool count — the Tool activity disclosure summary carries running/error/done counts",
);
assert.doesNotMatch(
  turnRow,
  /const duration = fmtDuration\(turn\.durationMs\)/,
  "Turn meta should drop per-turn duration — the header MetaLine carries the session duration",
);

// Per-turn provenance peek: model/cwd/duration aren't shown inline (above), but
// a quiet ⓘ in the meta row reveals them on hover so older turns are
// inspectable without opening the debug pane.
assert.match(
  source,
  /function turnMetaPeekTitle\(turn: Turn\): string \| null/,
  "A turnMetaPeekTitle helper assembles a turn's model · cwd · duration · usage line",
);
assert.match(
  turnRow,
  /const metaPeek = turn\.pending \? null : turnMetaPeekTitle\(turn\)/,
  "Settled assistant turns compute a meta peek (skipped while streaming)",
);
assert.match(
  turnRow,
  /className="cave-turn-peek focus-ring"[\s\S]{0,120}title=\{metaPeek\}/,
  "The peek renders as a focusable cave-turn-peek affordance with the meta as its title tooltip",
);
assert.match(
  styles,
  /\.cave-turn-peek\s*\{[\s\S]*?opacity:\s*0\.45/,
  "The peek is faint by default so the turn meta row stays clean",
);

assert.doesNotMatch(
  emptyStateSource,
  /\{modKey\}↵ to send/,
  "Empty-state hint must not advertise a modifier — plain Enter sends (onComposerKey)",
);
assert.match(
  emptyStateSource,
  /Ready for the next thread — \/ for commands, @ for files\./,
  "Empty-state hint uses the redesigned launch-screen ready copy",
);
// Discoverability, dosed: one terse fragment for the composer's hidden powers.
// ⌘K already lives in the hub footer and "↵ to send" in the placeholder —
// repeating either here would exceed the dose.
assert.match(
  emptyStateSource,
  /\/ for commands/,
  "Empty-state hint surfaces the slash-command entry point (skills, prompts, /model)",
);

// cave-zolo: rename is deduped out of the kebab — the title's pencil is the
// affordance, and the dead cave:chat-rename bridge is gone with the item.
assert.doesNotMatch(
  sessionHeader,
  /cave:chat-rename/,
  "the rename window-event bridge is removed",
);
{
  const overflowMenu = sessionHeader.slice(
    sessionHeader.indexOf("function SessionOverflowMenu"),
    sessionHeader.indexOf("\n}\n", sessionHeader.indexOf("function SessionOverflowMenu")),
  );
  assert.ok(
    !overflowMenu.includes("Rename chat"),
    "the overflow menu carries no Rename item (the title pencil owns rename)",
  );
}
assert.match(
  sessionHeader,
  /aria-label="Rename chat"[\s\S]{0,200}setEditing\(true\)/,
  "Chat title carries an explicit, labeled rename button — click-to-rename alone is not discoverable",
);
assert.match(
  sessionHeader,
  /aria-label="Rename chat"[\s\S]{0,400}ph:pencil-simple/,
  "The title's rename button keeps the pencil icon",
);

// — CHAT-D2-01: slash menu keyboard contract ("↵ run · Tab complete · esc cancel") —
// The menu branches live in the shared use-inline-slash-menus hook; chat's
// onComposerKey delegates to its dispatcher. Semantics pin the hook, ordering
// pins chat's handler.
const composerKey = source.match(/const onComposerKey = \(e: React\.KeyboardEvent<HTMLTextAreaElement>\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";
const slashBranch = menusHookSource.match(/if \(slashSuggestions\.length > 0 \|\| skillCommandRows\.length > 0\) \{[\s\S]*?\n      \}/)?.[0] ?? "";

assert.match(
  slashBranch,
  /if \(e\.key === "Enter" && !e\.shiftKey\) \{[\s\S]*slashSuggestions\[slashIdx\][\s\S]*onRunCommand\(cmd\)/,
  "Slash-menu Enter must run the highlighted suggestion, not send the partially typed text",
);
assert.match(
  source,
  /onRunCommand: \(cmd\) => \{\s*\n\s*intentFromSlash\(cmd\.name\);\s*\n\s*\}/,
  "chat routes a run command through intentFromSlash (home submits the typed text instead)",
);
assert.match(
  slashBranch,
  /cmd\.argPlaceholder &&[\s\S]*canonicalize\(activeInvocation\?\.commandToken \?\? ""\) !== cmd\.name[\s\S]*completeCommand\(cmd\.name, Boolean\(cmd\.argPlaceholder\)\)/,
  "Slash-menu Enter autocompletes argument-taking commands (like Tab) instead of running them bare",
);
// cave-y7rg0: and a slash typed after prose completes too, whatever the
// command — running an intent there discards the draft, and /clear wipes the
// transcript with it. Behavior is covered in
// src/lib/use-inline-slash-menus-behavior.test.tsx.
assert.match(
  slashBranch,
  /const commandOwnsDraft = \(activeInvocation\?\.start \?\? 0\) === 0;[\s\S]*\(!commandOwnsDraft \|\|/,
  "Slash-menu Enter only runs a command that owns the draft; mid-draft it completes",
);
assert.match(
  menusHookSource,
  /if \(e\.key === "Escape" && menuOpen\) \{[\s\S]{0,400}setSlashDismissed\(true\);[\s\S]{0,40}return true;/,
  "Esc with any inline menu open must dismiss the menu",
);
assert.ok(
  composerKey.includes("handleMenuKey(e)") &&
    composerKey.indexOf("handleMenuKey(e)") < composerKey.indexOf("cancelSend()"),
  "Esc precedence: the menu dispatcher (which consumes Esc while open) runs before the busy-cancel branch can kill the stream",
);
assert.match(
  menusHookSource,
  /setSlashIdx\(0\);\s*\n\s*setSlashDismissed\(false\);\s*\n\s*\}, \[text\]\);/,
  "Editing the input must re-arm dismissed slash suggestions",
);
assert.match(
  source,
  /\{keys\.up\}\{keys\.down\} navigate · \{keys\.enter\} run · Tab complete · esc cancel/,
  "Slash menu footer promises run/complete/cancel — keep it in sync with onComposerKey",
);

// — CHAT-D10-01 + CHAT-D13-03: instant scroll pin, intent-based release —
const scrollRelease = readFileSync(new URL("../lib/use-stick-to-bottom.ts", import.meta.url), "utf8");
assert.match(
  scrollRelease,
  /requestAnimationFrame\(\(\) => \{[\s\S]*el\.scrollTop = el\.scrollHeight/,
  "Streaming pin must set scrollTop instantly inside a rAF (coalesced per frame)",
);
assert.doesNotMatch(
  scrollRelease,
  /scrollIntoView|behavior:/,
  "The turns-change pin path must never queue a smooth scrollIntoView per SSE chunk",
);
assert.match(
  scrollRelease,
  /if \(!followingRef\.current \|\| pinFrameRef\.current !== null\) return/,
  "Pin must coalesce multiple turns updates into one frame, not stack rAF callbacks",
);
assert.doesNotMatch(
  source,
  /scrollIntoView\(\{ behavior: "smooth"/,
  "No explicit smooth scrollIntoView anywhere — the reduced-motion CSS kill switch cannot override explicit options",
);
assert.match(
  scrollRelease,
  /addEventListener\("wheel", onWheel, \{ passive: true \}\)/,
  "Release must hook wheel input (passive) for intent detection",
);
assert.match(
  scrollRelease,
  /if \(e\.deltaY < 0 && followingRef\.current && scrollable\(\)\) release\(\)/,
  "Wheel-up (negative deltaY) on a scrollable transcript is the user intent that detaches following",
);
assert.match(
  scrollRelease,
  /addEventListener\("touchmove", onTouchMove, \{ passive: true \}\)/,
  "Release must hook touchmove (passive) for touch intent detection",
);
assert.match(
  source,
  /<div\b(?=[^>]*\bref=\{scrollRef\})(?=[^>]*\btabIndex=\{0\})(?=[^>]*\bclassName="cave-chat-transcript)[^>]*>/,
  "Transcript scroller must be focusable so PageUp/Home/ArrowUp keydown releases following",
);
assert.match(
  scrollRelease,
  /y > lastTouchY && followingRef\.current && scrollable\(\)\) \{\s*release\(\)/,
  "Touch drag toward earlier content (finger moving down) detaches following",
);
assert.match(
  source,
  // Reaching the bottom of a partially mounted window is not the true bottom,
  // so re-pinning now also requires the mounted window to reach the last group.
  /if \(followingRef\.current\) return;[\s\S]{0,600}if \(gap <= 4 && mountedWindow\.end === transcriptGroupCountRef\.current\) updateFollowing\(true\)/,
  "Re-pin only on user scrolls reaching the true bottom of the full transcript; pin's own scroll events are no-ops while following",
);
// — CHAT-D10-03: released-reader response control stays boolean, not a badge —
assert.match(
  source,
  /const \[newResponseContent, setNewResponseContent\] = useState\(false\);/,
  "Released-reader response control must track a boolean unseen-content flag, not a counter",
);
assert.match(
  source,
  /if \(following\) \{\s*setNewResponseContent\(false\);\s*return;\s*\}\s*if \(activeAssistantTurnId !== null && \(turnChanged \|\| sourceChanged\)\) \{\s*setNewResponseContent\(true\);/,
  "Released-reader unseen-content state flips true only on a new assistant turn or source update while released",
);
assert.match(
  source,
  /className="cave-new-response-content focus-ring"[\s\S]{0,200}onClick=\{\(\) => \{\s*updateFollowing\(true\);\s*schedulePin\(\);\s*\}\}[\s\S]{0,120}\{newResponseContent \? "New response content" : "Latest"\}/,
  "The released-reader control re-engages following, schedules the instant pin, and labels readers without any numeric badge",
);
assert.doesNotMatch(
  source,
  /newTurnsCount|setNewTurnsCount|new message count|Scroll to bottom/,
  "The released-reader control must stay boolean; do not restore numeric message-count labelling",
);
assert.match(
  source,
  /\{!following && \(/,
  "Scroll FAB visibility is driven by the following state",
);
assert.match(
  source,
  /\{inlineComposer \? null : showDockedComposer \? composerNode : null\}/,
  "The active-chat composer uses the measured threshold and staged-input visibility policy",
);
assert.match(
  source,
  /useEffect\(\(\) => \{\s*updateFollowing\(true\);[\s\S]*?\}, \[sessionId, updateFollowing\]\)/,
  "A freshly opened chat / session switch must re-engage following by default",
);

const workspaceSource = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const slashHelper = workspaceSource.match(/const handleSlashIntent = [\s\S]*?\n  \};/)?.[0] ?? "";
assert.match(
  slashHelper,
  /\n    return false;\n  \};$/,
  "Workspace slash helper must return false for unknown commands so chat-view's Unknown-command feedback is reachable",
);
for (const surface of ["ChatSurface", "BoardView", "WorkflowBuilderStudio"]) {
  const props = workspaceSource.match(new RegExp(`<${surface}\\b[\\s\\S]*?\\n +\\/>`))?.[0] ?? "";
  assert.match(props, /onSlashFromChat=\{handleSlashIntent\}/, `${surface} forwards unhandled slash commands to the shared intent handler`);
}

// — CHAT-D1-02: paste-to-attach (clipboard files route through attachFiles) —
// Paste-to-attach moved into the shared use-attachment-staging hook; the
// composer pin holds the wiring, the hook pins hold the files-win semantics.
assert.match(
  source,
  /onPaste=\{handlePaste\}/,
  "Composer paste routes through the shared attachment-staging handler",
);
const pasteHandler = attachStagingHook.match(/const handlePaste = useCallback\([\s\S]*?\[addFiles\],\s*\);/)?.[0] ?? "";
assert.match(
  pasteHandler,
  /e\.clipboardData\.items[\s\S]*item\.kind === "file"[\s\S]*item\.getAsFile\(\)/,
  "Composer paste must inspect clipboardData.items for files (screenshots, copied images), not just text/plain",
);
assert.match(
  pasteHandler,
  /if \(pastedFiles\.length > 0\) \{\s*\n\s*e\.preventDefault\(\);\s*\n\s*void addFiles\(pastedFiles\);/,
  "Pasted files win over any clipboard text and route through the existing attach pipeline; preventDefault only fires when files were consumed",
);
assert.doesNotMatch(
  source,
  /CsvImportModal|looksLikeCsv|setCsvRaw/,
  "ChatView stays decoupled from the feature/library CSV import flow",
);

// — CHAT-D1-03: drag-and-drop attach on the chat surface —
assert.match(
  attachmentsLib,
  /function hasDraggedFiles\(types: DataTransfer\["types"\]\): boolean \{[\s\S]*Array\.from\(types\)\.includes\("Files"\)/,
  "Drag file detection must normalize DataTransfer.types before calling includes for WebKit/WebView DOMStringList compatibility",
);
assert.doesNotMatch(
  source + attachStagingHook,
  /dataTransfer\.types\.includes\("Files"\)/,
  "Drag handlers must not call DataTransfer.types.includes directly; WebKit DOMStringList may not implement includes",
);
// The drag state machine lives in the shared use-attachment-staging hook; the
// chat section spreads its handler bundle (whole-surface drop target).
assert.match(
  source,
  /onKeyDown=\{onChatSectionKeyDown\}\s*\{\.\.\.\(offlineReadOnly \? \{\} : dropHandlers\)\}/,
  "the whole live chat section is the drop target while offline copies reject attachment mutation",
);
assert.match(
  attachStagingHook,
  /onDragEnter: \(e: DragEvent\) => \{\s*\n\s*if \(!hasDraggedFiles\(e\.dataTransfer\.types\)\) return;[\s\S]*?dragDepthRef\.current \+= 1;\s*\n\s*setDropActive\(true\);/,
  "dragenter must guard on a Files-type drag (text selections must not hijack) and use counter-based depth tracking",
);
assert.match(
  attachStagingHook,
  /onDragOver: \(e: DragEvent\) => \{\s*\n\s*if \(!hasDraggedFiles\(e\.dataTransfer\.types\)\) return;\s*\n\s*e\.preventDefault\(\);/,
  "dragover must preventDefault (only for file drags) so the browser allows the drop",
);
assert.match(
  attachStagingHook,
  /onDragLeave: \(e: DragEvent\) => \{[\s\S]*?dragDepthRef\.current = Math\.max\(0, dragDepthRef\.current - 1\);\s*\n\s*if \(dragDepthRef\.current === 0\) setDropActive\(false\);/,
  "dragleave must decrement the depth counter and only hide the overlay at depth 0 — child-element transitions must not flicker it",
);
assert.match(
  attachStagingHook,
  /onDrop: \(e: DragEvent\) => \{\s*\n\s*dragDepthRef\.current = 0;\s*\n\s*setDropActive\(false\);[\s\S]*?if \(!hasDraggedFiles\(e\.dataTransfer\.types\)\) return;[\s\S]*?void addFiles\(e\.dataTransfer\.files\);/,
  "drop must reset the overlay state and route dataTransfer.files through the existing attach pipeline",
);
assert.match(
  source,
  /\{dropActive \? \(\s*\n\s*<div className="cave-drop-overlay" aria-hidden="true">[\s\S]*?Drop files to attach/,
  "A visible drop overlay must render while a file drag is over the chat surface",
);
const caveChatCss = styles;
assert.match(
  caveChatCss,
  /\.cave-drop-overlay \{[\s\S]*?pointer-events: none;[\s\S]*?\n\}/,
  "The drop overlay must be pointer-events: none so it never intercepts clicks or the drop itself",
);
assert.match(
  caveChatCss,
  /\.cave-chat-linear \{\s*\n\s*position: relative;/,
  "The chat section must anchor the absolutely-positioned drop overlay",
);

// — CHAT-D1-04: @-mention repo files in the composer —

// #6018: a reply's author line (name · status · time, hover meta, badge, ⓘ
// peek) wraps its meta onto a second line instead of running past a narrow
// pane — a split pane or the right Chat panel at its default 320px.
const chatOverlaysCss = readFileSync(new URL("../styles/cave-chat/auxiliary-surfaces.css", import.meta.url), "utf8");
assert.match(
  chatOverlaysCss,
  /\.streaming-turn-current__row--author \{\s*flex-wrap: wrap;\s*row-gap: 0;\s*\}/,
  "the author line wraps instead of overflowing a narrow pane",
);
assert.match(
  chatOverlaysCss,
  /\.streaming-turn-current__author-meta \{[^}]*flex-wrap: wrap;[^}]*\}/,
  "the author meta cluster wraps its parts too",
);
