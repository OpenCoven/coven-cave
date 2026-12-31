import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const metaLine = readFileSync(new URL("./chat-view/chat-view-meta-line.tsx", import.meta.url), "utf8");
const chatView = [
  readChatViewSource(),
  metaLine,
].join("\n");
const metaLineSource = ts.createSourceFile(
  "chat-view-meta-line.tsx",
  metaLine,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const historyNoticeDeclaration = metaLineSource.statements.find(
  (statement) =>
    ts.isFunctionDeclaration(statement)
    && statement.name?.text === "ChatHistoryNotice",
);
const historyNotice = historyNoticeDeclaration
  ? metaLine.slice(
      historyNoticeDeclaration.getStart(metaLineSource),
      historyNoticeDeclaration.getEnd(),
    )
  : "";
assert.ok(historyNotice, "ChatHistoryNotice source block is extractable");

test("chat history empty and failure states use semantic UI primitives", () => {
  assert.match(
    chatView,
    /import \{ EmptyState \} from "@\/components\/ui\/empty-state"/,
    "missing history uses the shared EmptyState",
  );
  assert.match(
    chatView,
    /import \{ ErrorState \} from "@\/components\/ui\/error-state"/,
    "history request failure uses the shared ErrorState",
  );
  assert.match(
    chatView,
    /variant === "error" \? \([\s\S]*?<ErrorState[\s\S]*?className="mx-auto w-full max-w-sm"[\s\S]*?headline=\{title\}[\s\S]*?subtitle=\{body\}[\s\S]*?actions=\{actions\}/,
    "the failure path keeps alert semantics through ErrorState",
  );
  assert.match(
    chatView,
    /<EmptyState[\s\S]*?className="mx-auto w-full max-w-sm"[\s\S]*?icon="ph:chats"[\s\S]*?headline=\{title\}[\s\S]*?subtitle=\{body\}[\s\S]*?actions=\{actions\}/,
    "the unavailable-history path keeps status semantics through EmptyState",
  );
});

test("chat history recovery uses direct verbs and shared buttons", () => {
  assert.match(
    chatView,
    /import \{ Button \} from "@\/components\/ui\/button"/,
    "history actions use the shared Button primitive",
  );
  assert.match(chatView, />\s*Back to chats\s*<\/Button>/, "back action names the user-facing destination");
  assert.match(chatView, />\s*Retry\s*<\/Button>/, "retry action keeps the recovery verb");
  assert.match(chatView, /title="Couldn't load chat history"/, "failure copy follows the state grammar");
  assert.match(
    chatView,
    /This chat exists, but Coven Cave couldn't find a saved transcript yet\./,
    "missing history uses the canonical brand and chat-first vocabulary",
  );
  assert.match(
    chatView,
    /You can still continue this chat\./,
    "failure recovery keeps the user-facing chat noun",
  );
  assert.doesNotMatch(
    historyNotice,
    /cave-btn/,
    "history states no longer carry a parallel button vocabulary",
  );
});

// #5583: a 404 for a chat that is no longer listed is a deleted chat. Cleanup
// runs once per chat: drop the cached transcript and its encrypted offline
// copy, and refresh the list so the row goes.
{
  const view = readChatViewSource();
  const cleanup = view.match(/const chatListed = [\s\S]*?\}, \[chatGone, sessionId, onSessionsChanged\]\);/)?.[0] ?? "";
  if (!/historyState === "missing" && Boolean\(sessionId\) && !chatListed && !flowBackedSession/.test(cleanup)) throw new Error("chatGone must require a 404 for an unlisted, non-flow chat");
  if (!/goneChatHandledRef\.current === sessionId\) return;/.test(cleanup)) throw new Error("gone-chat cleanup must run once per chat");
  for (const call of ["invalidateConversation(sessionId)", "deleteOfflineCacheEntry(\"conversation\", sessionId)", "onSessionsChanged?.()"]) {
    if (!cleanup.includes(call)) throw new Error(`gone-chat cleanup must call ${call}`);
  }
}

test("the transcript is current before a saved chat starts loading", () => {
  // The loader remembers the array it starts from. When the copy ran after it,
  // the first render's empty array looked like newer work, and a chat opened
  // from a link or a reload stayed empty.
  const coordinator = readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8");
  const copy = coordinator.indexOf("turnsRef.current = turns;");
  const load = coordinator.indexOf("= useChatHistory({");
  assert.ok(copy > 0 && load > 0, "both steps are in the coordinator");
  assert.ok(copy < load, "the copy runs before the history load");
});
