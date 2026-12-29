// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Source-text contract test for the in-chat archive nudge: the banner that
// surfaces inside a chat tied to a task once that task's execution lifecycle
// reaches `completed`. We assert the component's API, the chat-view's
// import/state/handler/render wiring, and the lifecycle->session->nudge chain
// the user actually sees — so a future refactor that quietly drops the inline
// surface fails CI instead of just disappearing the feature.

const componentSrc = readFileSync(
  new URL("./chat-archive-nudge.tsx", import.meta.url),
  "utf8",
);
const chatViewSrc = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-overlays.tsx", import.meta.url), "utf8"),
].join("\n");
const libSrc = readFileSync(
  new URL("../lib/chat-archive-nudge.ts", import.meta.url),
  "utf8",
);

// ── Component surface ─────────────────────────────────────────────────────
assert.match(
  componentSrc,
  /export function ChatArchiveNudge\(/,
  "ChatArchiveNudge is exported from chat-archive-nudge.tsx",
);
assert.match(
  componentSrc,
  /taskTitle: string;[\s\S]*onArchive: \(\) => void;[\s\S]*onDismiss: \(\) => void;[\s\S]*archiving\?: boolean;/,
  "ChatArchiveNudgeProps exposes taskTitle / onArchive / onDismiss / archiving",
);
assert.match(
  componentSrc,
  /role="status"/,
  "renders as a live-status region so screen readers announce it",
);
assert.match(
  componentSrc,
  /aria-label=\{`Ready to archive: \$\{title\}`\}/,
  "labels itself with the linked task title so the announcement is specific",
);
assert.match(
  componentSrc,
  /Archive chat/,
  "primary CTA reads 'Archive chat'",
);
assert.match(
  componentSrc,
  /onClick=\{onDismiss\}[\s\S]*Keep chat open/,
  "secondary action clearly keeps the chat open",
);
assert.match(
  componentSrc,
  /Task complete\. Ready to archive\?/,
  "the heading explains why archiving is being suggested without claiming the chat is finished",
);
assert.match(
  componentSrc,
  /finished with this topic[\s\S]*history[\s\S]*Show archived/,
  "guidance explains when to archive, preserved history and where to find it",
);
assert.match(
  componentSrc,
  /<Button\s+variant="primary"[\s\S]*onClick=\{onArchive\}[\s\S]*loading=\{archiving\}/,
  "archive uses the prominent shared primary button with loading semantics",
);
// Disabled state during the archive request.
assert.match(
  componentSrc,
  /\{archiving \? "Archiving…" : "Archive chat"\}/,
  "primary CTA label flips while archiving",
);
// Icon must come from the icon whitelist — ph:archive-box is NOT registered.
assert.doesNotMatch(
  componentSrc,
  /ph:archive-box/,
  "does NOT use ph:archive-box (not in ICON_NAMES); use ph:archive instead",
);
assert.match(componentSrc, /ph:archive/, "uses the whitelisted ph:archive icon");

// ── Lib helper surface ────────────────────────────────────────────────────
for (const symbol of [
  "shouldShowChatArchiveNudge",
  "isChatArchiveNudgeDismissed",
  "markChatArchiveNudgeDismissed",
  "chatArchiveNudgeDismissKey",
]) {
  assert.match(
    libSrc,
    new RegExp(`export (function|const) ${symbol}\\b`),
    `chat-archive-nudge.ts exports ${symbol}`,
  );
}

// ── chat-view wiring ─────────────────────────────────────────────────────
assert.match(
  chatViewSrc,
  /import \{ ChatArchiveNudge \} from "@\/components\/chat-archive-nudge"/,
  "chat-view imports the ChatArchiveNudge component",
);
assert.match(
  chatViewSrc,
  /import \{[^}]*\bisChatArchiveNudgeDismissed\b[^}]*\} from "@\/lib\/chat-archive-nudge"/,
  "chat-view imports isChatArchiveNudgeDismissed from the lib",
);
assert.match(
  chatViewSrc,
  /import \{[^}]*\bmarkChatArchiveNudgeDismissed\b[^}]*\} from "@\/lib\/chat-archive-nudge"/,
  "chat-view imports markChatArchiveNudgeDismissed from the lib",
);
assert.match(
  chatViewSrc,
  /import \{[^}]*\bshouldShowChatArchiveNudge\b[^}]*\} from "@\/lib\/chat-archive-nudge"/,
  "chat-view imports shouldShowChatArchiveNudge from the lib",
);
assert.match(
  chatViewSrc,
  /\[archiveNudgeDismissed, setArchiveNudgeDismissed\] = useState<boolean>/,
  "chat-view holds the per-session dismiss flag in state",
);
assert.match(
  chatViewSrc,
  /\[archiving, setArchiving\] = useState\(false\)/,
  "chat-view tracks one shared in-flight archive request",
);
// Re-sync the dismiss flag when the active sessionId changes.
assert.match(
  chatViewSrc,
  /setArchiveNudgeDismissed\(isChatArchiveNudgeDismissed\(sessionId \?\? "", window\.localStorage\)\)/,
  "chat-view re-reads the per-session dismiss flag whenever sessionId changes",
);
// The shared reversible handler PATCHes /api/sessions/[id] and leaves after
// archive while keeping an unarchived chat open.
assert.match(
  chatViewSrc,
  /const setChatArchived = useCallback\(async \(archived: boolean\) => \{[\s\S]*\/api\/sessions\/\$\{encodeURIComponent\(sessionId\)\}[\s\S]*JSON\.stringify\(\{ archived \}\)[\s\S]*onSessionsChanged\?\.\(\)[\s\S]*if \(archived\)[\s\S]*onBack\?\.\(sessionId\)/,
  "the shared archive handler PATCHes the requested state and leaves only after archive",
);
assert.match(
  chatViewSrc,
  /const dismissArchiveNudge = useCallback\([\s\S]*markChatArchiveNudgeDismissed\(sessionId, window\.localStorage\)/,
  "dismissArchiveNudge persists the per-session flag to localStorage",
);
// The prompt stays outside the transcript scroller, directly above the composer.
assert.ok(
  chatViewSrc.indexOf("<ChatArchiveNudge") > chatViewSrc.indexOf("</ToolProjectRootContext.Provider>"),
  "the archive prompt is not buried inside the scrollable transcript",
);
assert.match(
  chatViewSrc,
  /<ChatArchiveNudge[\s\S]*?\/>\s*\) : null\}\s*\{(?:dockedComposer|inlineComposer \? null : showDockedComposer \? composerNode : null)\}/,
  "archive guidance is adjacent to the composer",
);
assert.match(
  chatViewSrc,
  /shouldShowChatArchiveNudge\(\{\s*taskLifecycle: linkedContext\?\.task\?\.lifecycle \?\? null,\s*sessionArchived: Boolean\(session\?\.archived_at\),\s*dismissed: archiveNudgeDismissed,\s*sessionBusy: busy \|\| autoMissionActive \|\| voiceCallOpen \|\| session\?\.status === "running",\s*\}\) \? \(\s*<ChatArchiveNudge[\s\S]*taskTitle=\{linkedContext\?\.task\?\.title \?\? ""\}[\s\S]*onArchive=\{\(\) => void setChatArchived\(true\)\}[\s\S]*onDismiss=\{dismissArchiveNudge\}[\s\S]*archiving=\{archiving\}/,
  "the nudge and header button share the same archive mutation and busy state",
);

console.log("chat-archive-nudge.test.ts ok");
