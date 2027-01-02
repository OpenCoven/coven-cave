import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxItem } from "./cave-inbox.ts";
import { publishLiveInbox, readLiveInbox } from "./live-inbox.ts";
import { chatBrowseEmptyMessage } from "./chat-browse-scope.ts";
import { isEmptyChatRequest } from "./agents-new-chat.ts";

test("the inbox starts unowned, and gives back exactly what was published", () => {
  assert.equal(readLiveInbox(), null, "a window that keeps no inbox reads its own");
  publishLiveInbox("loading");
  assert.equal(readLiveInbox(), "loading");
  const items: InboxItem[] = [];
  publishLiveInbox(items);
  assert.equal(readLiveInbox(), items);
  publishLiveInbox(null);
  assert.equal(readLiveInbox(), null);
});

test("only an empty chat with a named familiar skips the launch checks", () => {
  assert.equal(isEmptyChatRequest({ familiarId: "sage" }), true);
  assert.equal(isEmptyChatRequest({ familiarId: "sage", origin: "chat" }), true);
  assert.equal(isEmptyChatRequest({}), false, "no familiar yet, so one has to be chosen");
  for (const extra of [
    { projectRoot: "/work" }, { sourceSessionId: "s1" }, { initialPrompt: "Go" }, { initialDraft: "Hi" }, { requestId: "r1" },
  ]) assert.equal(isEmptyChatRequest({ familiarId: "sage", ...extra }), false, JSON.stringify(extra));
});

test("an unread chat list is loading, and one familiar without chats is named", () => {
  const sage = { selection: "all" as const, ready: true, familiarIds: ["sage"] };
  assert.equal(chatBrowseEmptyMessage(sage, false, { chatsLoaded: false, familiarName: "Sage" }), "Loading chats…");
  assert.equal(chatBrowseEmptyMessage(sage, false, { familiarName: "Sage" }), "No chats with Sage. Choose All familiars to see the rest.");
  assert.match(chatBrowseEmptyMessage({ ...sage, familiarIds: ["sage", "nova"] }), /^No chats match these filters/);
});
